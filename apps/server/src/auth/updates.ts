import { HOMECARD_GITHUB_URL, type UpdateCheckDto } from '@homecard/shared';
import { safeGet } from '../stock/net';
import { HttpError, httpError } from '../util/fsx';

const LATEST_RELEASE_API = 'https://api.github.com/repos/AftermathLK/HomeCard/releases/latest';
const RELEASES_PREFIX = `${HOMECARD_GITHUB_URL}/releases/`;
const RELEASES_FALLBACK = `${HOMECARD_GITHUB_URL}/releases`;
const CACHE_TTL_MS = 10 * 60 * 1000;

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

const SEMVER_RE = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

export function parseSemver(raw: string): ParsedSemver | null {
  const m = SEMVER_RE.exec(String(raw ?? '').trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ?? null,
  };
}

/** Returns >0 if a > b, <0 if a < b, 0 if equal or unparseable. */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1; // stable > prerelease
  if (pb.prerelease === null) return -1;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

export function normalizeVersion(raw: string): string {
  const p = parseSemver(raw);
  if (!p) return String(raw ?? '').trim().replace(/^v/i, '');
  return `${p.major}.${p.minor}.${p.patch}${p.prerelease ? `-${p.prerelease}` : ''}`;
}

export function parseLatestReleasePayload(payload: unknown, currentVersion: string, checkedAt: string): Omit<UpdateCheckDto, 'cached'> {
  if (!payload || typeof payload !== 'object') {
    throw httpError(502, 'GitHub returned an unreadable release response.');
  }
  const obj = payload as Record<string, unknown>;
  const rawTag = typeof obj.tag_name === 'string' ? obj.tag_name.trim() : '';
  if (!parseSemver(rawTag)) {
    throw httpError(502, 'GitHub returned an unexpected version format.');
  }
  const latest = normalizeVersion(rawTag);
  const current = normalizeVersion(currentVersion);
  const rawUrl = typeof obj.html_url === 'string' ? obj.html_url.trim() : '';
  const releaseUrl = rawUrl.startsWith(RELEASES_PREFIX) ? rawUrl : RELEASES_FALLBACK;
  const rawPub = typeof obj.published_at === 'string' ? obj.published_at.trim() : '';
  const publishedAt = rawPub && !Number.isNaN(Date.parse(rawPub)) ? rawPub : null;
  return {
    current,
    latest,
    updateAvailable: compareSemver(latest, current) > 0,
    releaseUrl,
    publishedAt,
    checkedAt,
  };
}

let cache: { at: number; current: string; result: Omit<UpdateCheckDto, 'cached'> } | null = null;

export function clearUpdateCheckCache() {
  cache = null;
}

/**
 * Checks GitHub's latest release on demand (never automatically).
 * Uses HomeCard's SSRF-hardened safeGet against api.github.com only,
 * with a generic User-Agent and no instance-identifying data.
 */
export async function checkForUpdate(currentVersion: string): Promise<UpdateCheckDto> {
  const current = normalizeVersion(currentVersion);
  if (cache && cache.current === current && Date.now() - cache.at < CACHE_TTL_MS) {
    return { ...cache.result, cached: true };
  }

  let res;
  try {
    res = await safeGet(LATEST_RELEASE_API, {
      hosts: ['api.github.com'],
      maxBytes: 128 * 1024,
      timeoutMs: 8_000,
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'HomeCard (self-hosted greeting card maker)',
      },
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw httpError(502, 'Could not reach GitHub. Check that this server has internet access, or open the Releases page directly.');
  }

  if (res.status === 403 || res.status === 429) {
    throw httpError(429, 'GitHub rate limit reached. Try again later or open the Releases page directly.');
  }
  if (res.status === 404) {
    throw httpError(502, 'No published releases were found on GitHub.');
  }
  if (res.status < 200 || res.status >= 300) {
    throw httpError(502, `GitHub returned an error (HTTP ${res.status}). Try again later.`);
  }

  let json: unknown;
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {
    throw httpError(502, 'GitHub returned an unreadable release response.');
  }

  const result = parseLatestReleasePayload(json, currentVersion, new Date().toISOString());
  cache = { at: Date.now(), current, result };
  return { ...result, cached: false };
}

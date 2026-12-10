import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSemver, normalizeVersion, parseLatestReleasePayload, parseSemver } from '../src/auth/updates';

test('parseSemver and compareSemver handle standard and prerelease versions', () => {
  assert.deepEqual(parseSemver('v0.14.0'), { major: 0, minor: 14, patch: 0, prerelease: null });
  assert.deepEqual(parseSemver('1.2.3-beta.1'), { major: 1, minor: 2, patch: 3, prerelease: 'beta.1' });
  assert.equal(parseSemver('not-a-version'), null);

  assert.equal(compareSemver('0.14.1', '0.14.0'), 1);
  assert.equal(compareSemver('v0.15.0', '0.14.0'), 1);
  assert.equal(compareSemver('1.0.0', '0.14.0'), 1);
  assert.equal(compareSemver('0.14.0', '0.14.0'), 0);
  assert.equal(compareSemver('0.13.4', '0.14.0'), -1);
  assert.equal(compareSemver('0.14.0', '0.14.0-rc.1'), 1);
  assert.equal(compareSemver('0.14.0-rc.1', '0.14.0'), -1);
  assert.equal(normalizeVersion('v0.14.0'), '0.14.0');
});

test('parseLatestReleasePayload flags updates and validates release URLs', () => {
  const checkedAt = '2026-12-09T20:00:00.000Z';

  const newer = parseLatestReleasePayload(
    {
      tag_name: 'v0.15.0',
      html_url: 'https://github.com/AftermathLK/HomeCard/releases/tag/v0.15.0',
      published_at: '2026-12-09T18:00:00Z',
    },
    '0.14.0',
    checkedAt,
  );
  assert.equal(newer.current, '0.14.0');
  assert.equal(newer.latest, '0.15.0');
  assert.equal(newer.updateAvailable, true);
  assert.equal(newer.releaseUrl, 'https://github.com/AftermathLK/HomeCard/releases/tag/v0.15.0');
  assert.equal(newer.publishedAt, '2026-12-09T18:00:00Z');

  const same = parseLatestReleasePayload(
    {
      tag_name: 'v0.14.0',
      html_url: 'https://github.com/AftermathLK/HomeCard/releases/tag/v0.14.0',
      published_at: '2026-11-30T00:27:12Z',
    },
    '0.14.0',
    checkedAt,
  );
  assert.equal(same.updateAvailable, false);

  const untrustedUrl = parseLatestReleasePayload(
    {
      tag_name: 'v0.15.0',
      html_url: 'https://evil.example/HomeCard/releases/tag/v0.15.0',
      published_at: 'not-a-date',
    },
    '0.14.0',
    checkedAt,
  );
  assert.equal(untrustedUrl.releaseUrl, 'https://github.com/AftermathLK/HomeCard/releases');
  assert.equal(untrustedUrl.publishedAt, null);

  assert.throws(() => parseLatestReleasePayload({ tag_name: 'latest' }, '0.14.0', checkedAt), /unexpected version format/);
  assert.throws(() => parseLatestReleasePayload(null, '0.14.0', checkedAt), /unreadable release response/);
});

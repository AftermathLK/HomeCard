import type { HomePrinterPrefs, SavedSignature, UserPrefs } from './api';
import { CARD_SIZES, clampSize, MAX_SAVED_SIZES, SAVED_SIZE_ID_RE, SAVED_SIZE_PREFIX, VENDOR_PRESETS, type SavedCardSize } from './formats';
import { SHEET_SIZES_IN } from './render';
import { isSafeSvgPath, MAX_SAVED_SIGNATURES, MAX_SIGNATURE_NAME, MAX_SIGNATURE_PATHS, SAVED_SIGNATURE_ID_RE } from './signature';
import type { SheetSize } from './types';

const BUILTIN_SIZES = new Set(CARD_SIZES.filter((s) => s.id !== 'custom').map((s) => s.id));
const MAX_FAVORITE_SIZES = 40;
const MAX_SIZE_NAME = 40;

/**
 * Account preferences from a client: only valid fields come back, and fields that are missing or
 * invalid are left out, so the server can merge the result over what it already has.
 */
export function sanitizeUserPrefs(input: unknown): UserPrefs {
  const out: UserPrefs = {};
  if (!input || typeof input !== 'object') return out;
  const p = input as Record<string, unknown>;
  if (typeof p.defaultVendorId === 'string' && VENDOR_PRESETS.some((v) => v.id === p.defaultVendorId)) out.defaultVendorId = p.defaultVendorId;
  if (p.units === 'in' || p.units === 'mm') out.units = p.units;
  if (Array.isArray(p.savedSizes)) {
    const seen = new Set<string>();
    const list: SavedCardSize[] = [];
    for (const raw of p.savedSizes) {
      const s = savedSize(raw);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      list.push(s);
      if (list.length >= MAX_SAVED_SIZES) break;
    }
    out.savedSizes = list;
  }
  if (Array.isArray(p.favoriteSizes)) {
    const ok = (id: unknown): id is string =>
      typeof id === 'string' && (BUILTIN_SIZES.has(id) || (id.startsWith(SAVED_SIZE_PREFIX) && SAVED_SIZE_ID_RE.test(id.slice(SAVED_SIZE_PREFIX.length))));
    out.favoriteSizes = [...new Set(p.favoriteSizes.filter(ok))].slice(0, MAX_FAVORITE_SIZES);
  }
  if (p.homePrinter && typeof p.homePrinter === 'object') {
    const hp = p.homePrinter as Record<string, unknown>;
    const clean: HomePrinterPrefs = {};
    if (typeof hp.sheetSize === 'string' && hp.sheetSize in SHEET_SIZES_IN) clean.sheetSize = hp.sheetSize as SheetSize;
    if (hp.duplexFlip === 'long' || hp.duplexFlip === 'short') clean.duplexFlip = hp.duplexFlip;
    if (typeof hp.gutterIn === 'number' && Number.isFinite(hp.gutterIn)) clean.gutterIn = Math.round(Math.max(0, Math.min(0.5, hp.gutterIn)) * 1000) / 1000;
    if (typeof hp.backNudgeXMm === 'number' && Number.isFinite(hp.backNudgeXMm)) clean.backNudgeXMm = Math.round(Math.max(-5, Math.min(5, hp.backNudgeXMm)) * 10) / 10;
    if (typeof hp.backNudgeYMm === 'number' && Number.isFinite(hp.backNudgeYMm)) clean.backNudgeYMm = Math.round(Math.max(-5, Math.min(5, hp.backNudgeYMm)) * 10) / 10;
    out.homePrinter = clean;
  }
  if (Array.isArray(p.savedSignatures)) {
    const seen = new Set<string>();
    const sigs: SavedSignature[] = [];
    for (const raw of p.savedSignatures) {
      const s = savedSignature(raw);
      if (!s || seen.has(s.id)) continue;
      seen.add(s.id);
      sigs.push(s);
      if (sigs.length >= MAX_SAVED_SIGNATURES) break;
    }
    out.savedSignatures = sigs;
  }
  return out;
}

function savedSignature(raw: unknown): SavedSignature | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== 'string' || !SAVED_SIGNATURE_ID_RE.test(r.id)) return null;
  const name = typeof r.name === 'string' ? r.name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_SIGNATURE_NAME).trim() : '';
  if (!name) return null;
  if (!Array.isArray(r.paths)) return null;
  const paths = r.paths.filter(isSafeSvgPath).slice(0, MAX_SIGNATURE_PATHS);
  if (!paths.length) return null;
  const ar = typeof r.aspectRatio === 'number' && Number.isFinite(r.aspectRatio) ? Math.round(Math.max(0.4, Math.min(8, r.aspectRatio)) * 1000) / 1000 : 2.5;
  const sw = typeof r.strokeWidthPt === 'number' && Number.isFinite(r.strokeWidthPt) ? Math.round(Math.max(0.4, Math.min(12, r.strokeWidthPt)) * 10) / 10 : 2;
  const createdAt = typeof r.createdAt === 'string' && !Number.isNaN(Date.parse(r.createdAt)) ? r.createdAt : new Date().toISOString();
  return { id: r.id, name, paths, aspectRatio: ar, strokeWidthPt: sw, createdAt };
}

function savedSize(raw: unknown): SavedCardSize | null {
  if (!raw || typeof raw !== 'object') return null;
  const { id, name, w, h } = raw as Record<string, unknown>;
  if (typeof id !== 'string' || !SAVED_SIZE_ID_RE.test(id)) return null;
  if (typeof w !== 'number' || typeof h !== 'number' || !Number.isFinite(w) || !Number.isFinite(h)) return null;
  const label = typeof name === 'string' ? name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_SIZE_NAME).trim() : '';
  if (!label) return null;
  const [a, b] = [clampSize(w), clampSize(h)];
  return { id, name: label, w: Math.min(a, b), h: Math.max(a, b) };
}

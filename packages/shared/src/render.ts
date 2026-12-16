/**
 * Render-job contract between the server (headless Chromium driver) and /render.html (the same
 * React CardSurface the editor uses). Page geometry is computed here so it is unit-testable and
 * identical for PNG/JPEG/PDF output.
 */
import { CROP_MARK_LENGTH_IN, CROP_MARK_OFFSET_IN, pageBox, SURFACE_INFO, type RectIn } from './formats';
import { MM_PER_IN } from './units';
import type { CardFormat, CardProject, ExportOptions, SheetImpositionOptions, SheetNup, SheetSize, SurfaceId } from './types';

export interface RenderPanel {
  surface: SurfaceId;
  /** Trim origin (top-left of the finished surface) in PAGE inches. */
  x: number;
  y: number;
  /** Rotation about the trim centre (top-fold spreads print the back upside-down). */
  rotate: 0 | 180;
  /** Visible window of this panel on the page (page inches) — trim + bleed on outer edges only. */
  window: RectIn;
}

export interface RenderMark {
  kind: 'crop' | 'fold';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RenderPageSpec {
  /** File-name stem: "front", "back", "spread-outside", ... */
  name: string;
  label: string;
  widthIn: number;
  heightIn: number;
  /** Finished-size box in page coordinates (becomes the PDF TrimBox). */
  trim: RectIn;
  /** Trim + bleed in page coordinates (becomes the PDF BleedBox). */
  bleed: RectIn;
  panels: RenderPanel[];
  marks: RenderMark[];
  surfaces: SurfaceId[];
}

export interface RenderJob {
  id: string;
  project: CardProject;
  pages: RenderPageSpec[];
  dpi: number;
  /** "print": full-resolution sources resized to the exact device pixels; "preview": cached previews (thumbnails). */
  images: 'print' | 'preview';
  createdAt: string;
}

export interface RenderPhotoReport {
  page: string;
  surface: SurfaceId;
  elementId: string;
  ref: string;
  name: string;
  /** Pixel width requested from /api/media/print (exact device pixels of the drawn image). */
  requestedPx: number;
  /** Pixel width actually delivered (smaller when the original is smaller — never upscaled). */
  deliveredPx: number;
  sourceWidth: number;
  /** Real pixels per printed inch of the drawn image. */
  effectiveDpi: number;
  via: string;
}

export interface RenderReport {
  photos: RenderPhotoReport[];
  fonts: { requested: string[]; missing: string[] };
  failedImages: string[];
  warnings: string[];
  durationMs: number;
}

/** Written by /render.html to window.__HC_RENDER__ — polled by the server. */
export interface RenderPageState {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  report?: RenderReport;
}

export interface BuildPagesOptions {
  surfaces: SurfaceId[];
  includeBleed: boolean;
  cropMarks: boolean;
  layout: ExportOptions['layout'];
}

const MARK_GAP_IN = CROP_MARK_OFFSET_IN;

function cropMarks(trim: RectIn, bleed: number, pageW: number, pageH: number): RenderMark[] {
  const off = bleed + MARK_GAP_IN;
  const len = CROP_MARK_LENGTH_IN;
  const xs = [trim.x, trim.x + trim.w];
  const ys = [trim.y, trim.y + trim.h];
  const marks: RenderMark[] = [];
  const cl = (v: number, max: number) => Math.max(0, Math.min(max, v));
  for (const x of xs) {
    marks.push({ kind: 'crop', x1: x, y1: cl(trim.y - off - len, pageH), x2: x, y2: cl(trim.y - off, pageH) });
    marks.push({ kind: 'crop', x1: x, y1: cl(trim.y + trim.h + off, pageH), x2: x, y2: cl(trim.y + trim.h + off + len, pageH) });
  }
  for (const y of ys) {
    marks.push({ kind: 'crop', x1: cl(trim.x - off - len, pageW), y1: y, x2: cl(trim.x - off, pageW), y2: y });
    marks.push({ kind: 'crop', x1: cl(trim.x + trim.w + off, pageW), y1: y, x2: cl(trim.x + trim.w + off + len, pageW), y2: y });
  }
  return marks;
}

function foldMarks(axis: 'x' | 'y', at: number, trim: RectIn, bleed: number, pageW: number, pageH: number): RenderMark[] {
  const off = bleed + MARK_GAP_IN;
  const len = CROP_MARK_LENGTH_IN;
  if (axis === 'x')
    return [
      { kind: 'fold', x1: at, y1: Math.max(0, trim.y - off - len), x2: at, y2: Math.max(0, trim.y - off) },
      { kind: 'fold', x1: at, y1: Math.min(pageH, trim.y + trim.h + off), x2: at, y2: Math.min(pageH, trim.y + trim.h + off + len) },
    ];
  return [
    { kind: 'fold', x1: Math.max(0, trim.x - off - len), y1: at, x2: Math.max(0, trim.x - off), y2: at },
    { kind: 'fold', x1: Math.min(pageW, trim.x + trim.w + off), y1: at, x2: Math.min(pageW, trim.x + trim.w + off + len), y2: at },
  ];
}

/** True when a folded card of this format folds along its left edge (portrait / square). */
export function isSideFold(f: Pick<CardFormat, 'widthIn' | 'heightIn'>) {
  return f.widthIn <= f.heightIn + 1e-6;
}

export function buildRenderPages(format: CardFormat, opts: BuildPagesOptions): RenderPageSpec[] {
  const { widthIn: w, heightIn: h } = format;
  const pb = pageBox(format, { includeBleed: opts.includeBleed, cropMarks: opts.cropMarks });
  const b = pb.bleed;
  const pad = pb.pad;
  const pages: RenderPageSpec[] = [];
  const want = new Set(opts.surfaces);

  if (opts.layout === 'spreads' && format.fold === 'folded') {
    const side = isSideFold(format);
    const spreadW = side ? 2 * w : w;
    const spreadH = side ? h : 2 * h;
    const pageW = spreadW + 2 * pad;
    const pageH = spreadH + 2 * pad;
    const trim = { x: pad, y: pad, w: spreadW, h: spreadH };
    const bleed = { x: pad - b, y: pad - b, w: spreadW + 2 * b, h: spreadH + 2 * b };
    const defs: Array<{ name: string; label: string; first: SurfaceId; second: SurfaceId }> = [
      { name: 'spread-outside', label: side ? 'Outside spread (back | front)' : 'Outside spread (back / front)', first: 'back', second: 'front' },
      { name: 'spread-inside', label: side ? 'Inside spread (left | right)' : 'Inside spread (top / bottom)', first: 'inside-left', second: 'inside-right' },
    ];
    for (const d of defs) {
      if (!want.has(d.first) && !want.has(d.second)) continue;
      const panels: RenderPanel[] = side
        ? [
            { surface: d.first, x: pad, y: pad, rotate: 0, window: { x: pad - b, y: pad - b, w: w + b, h: h + 2 * b } },
            { surface: d.second, x: pad + w, y: pad, rotate: 0, window: { x: pad + w, y: pad - b, w: w + b, h: h + 2 * b } },
          ]
        : [
            // Top-fold (tent) cards: the outside back prints upside-down above the front so it reads correctly when folded.
            { surface: d.first, x: pad, y: pad, rotate: d.name === 'spread-outside' ? 180 : 0, window: { x: pad - b, y: pad - b, w: w + 2 * b, h: h + b } },
            { surface: d.second, x: pad, y: pad + h, rotate: 0, window: { x: pad - b, y: pad + h, w: w + 2 * b, h: h + b } },
          ];
      pages.push({
        name: d.name,
        label: d.label,
        widthIn: pageW,
        heightIn: pageH,
        trim,
        bleed,
        panels,
        marks: opts.cropMarks
          ? [...cropMarks(trim, b, pageW, pageH), ...foldMarks(side ? 'x' : 'y', side ? pad + w : pad + h, trim, b, pageW, pageH)]
          : [],
        surfaces: [d.first, d.second],
      });
    }
    return pages;
  }

  for (const s of opts.surfaces) {
    const trim = { x: pad, y: pad, w, h };
    pages.push({
      name: s,
      label: SURFACE_INFO[s].label,
      widthIn: pb.widthIn,
      heightIn: pb.heightIn,
      trim,
      bleed: { x: pad - b, y: pad - b, w: w + 2 * b, h: h + 2 * b },
      panels: [{ surface: s, x: pad, y: pad, rotate: 0, window: { x: pad - b, y: pad - b, w: w + 2 * b, h: h + 2 * b } }],
      marks: opts.cropMarks ? cropMarks(trim, b, pb.widthIn, pb.heightIn) : [],
      surfaces: [s],
    });
  }
  return pages;
}

/** Exact output pixels for a page at a given DPI. */
export function pagePixels(page: Pick<RenderPageSpec, 'widthIn' | 'heightIn'>, dpi: number) {
  return { w: Math.round(page.widthIn * dpi), h: Math.round(page.heightIn * dpi) };
}

/** DPI that makes the short edge of the trim exactly `px` pixels (Digital Share Pack). */
export function shareDpi(format: Pick<CardFormat, 'widthIn' | 'heightIn'>, px = 1080) {
  return px / Math.min(format.widthIn, format.heightIn);
}

export const DEFAULT_EXPORT_OPTIONS: ExportOptions = {
  format: 'pdf',
  surfaces: ['front', 'back'],
  includeBleed: true,
  cropMarks: false,
  colorProfile: 'srgb',
  iccProfile: null,
  layout: 'panels',
  jpegQuality: 100,
  shareFormat: 'jpeg',
  dpi: 300,
};

/* ---------- Home-printer sheet imposition (N-up & duplex) ---------- */

export const SHEET_SIZES_IN: Record<SheetSize, { w: number; h: number; label: string; short: string }> = {
  letter: { w: 8.5, h: 11, label: 'US Letter (8.5 × 11")', short: 'Letter' },
  legal: { w: 8.5, h: 14, label: 'US Legal (8.5 × 14")', short: 'Legal' },
  tabloid: { w: 11, h: 17, label: 'Tabloid / Ledger (11 × 17")', short: 'Tabloid' },
  a4: { w: 210 / MM_PER_IN, h: 297 / MM_PER_IN, label: 'A4 (210 × 297 mm)', short: 'A4' },
  a3: { w: 297 / MM_PER_IN, h: 420 / MM_PER_IN, label: 'A3 (297 × 420 mm)', short: 'A3' },
};

export const ALL_SHEET_NUPS: readonly SheetNup[] = [1, 2, 4, 6, 8];

export const DEFAULT_IMPOSITION_OPTIONS: SheetImpositionOptions = {
  enabled: false,
  sheetSize: 'letter',
  nup: 2,
  cropMarks: true,
  foldMarks: true,
  duplexFlip: 'long',
  gutterIn: 0.125,
  backNudgeXMm: 0,
  backNudgeYMm: 0,
};

export interface ImpositionSlot {
  /** Top-left origin of the placed card page (including bleed) in sheet inches. */
  x: number;
  y: number;
  /** Placed width & height on the sheet (after any 90° rotation). */
  w: number;
  h: number;
  /** Clockwise rotation applied to the source card page (0, 90, 180, or 270). */
  rotateDeg: 0 | 90 | 180 | 270;
  /** Finished trim rectangle in sheet inches (for hairline cut marks). */
  trim: RectIn;
}

export interface ImpositionLayout {
  fits: boolean;
  sheetW: number;
  sheetH: number;
  cols: number;
  rows: number;
  rotateSlotDeg: 0 | 90;
  frontSlots: ImpositionSlot[];
  backSlots: ImpositionSlot[];
}

const MIN_SHEET_MARGIN_IN = 0.125;

/**
 * Computes N-up slot positions on US Letter or A4 for a given card page size, choosing the best
 * sheet orientation (portrait or landscape) and optional 90° card rotation to maximize printer
 * margins, and computes exact duplex-aligned back-side slots.
 */
export function computeImpositionLayout(
  card: Pick<RenderPageSpec, 'widthIn' | 'heightIn' | 'trim'>,
  opts: SheetImpositionOptions,
): ImpositionLayout {
  const base = SHEET_SIZES_IN[opts.sheetSize] ?? SHEET_SIZES_IN.letter;
  const gutter = Math.max(0, Math.min(1, Number(opts.gutterIn) || 0));
  const nup: SheetNup = ALL_SHEET_NUPS.includes(opts.nup) ? opts.nup : 1;
  const grids: Array<[number, number]> =
    nup === 1
      ? [[1, 1]]
      : nup === 2
        ? [[2, 1], [1, 2]]
        : nup === 4
          ? [[2, 2], [4, 1], [1, 4]]
          : nup === 6
            ? [[3, 2], [2, 3], [6, 1], [1, 6]]
            : [[4, 2], [2, 4]];
  const sheetOrients: Array<[number, number]> = [[base.w, base.h], [base.h, base.w]];
  const cardRots: Array<0 | 90> = [0, 90];

  let best: { sheetW: number; sheetH: number; cols: number; rows: number; rot: 0 | 90; slotW: number; slotH: number; minMargin: number } | null = null;

  for (const [sheetW, sheetH] of sheetOrients) {
    for (const rot of cardRots) {
      const slotW = rot === 90 ? card.heightIn : card.widthIn;
      const slotH = rot === 90 ? card.widthIn : card.heightIn;
      for (const [cols, rows] of grids) {
        const totalW = cols * slotW + (cols - 1) * gutter;
        const totalH = rows * slotH + (rows - 1) * gutter;
        const mx = (sheetW - totalW) / 2;
        const my = (sheetH - totalH) / 2;
        const minMargin = Math.min(mx, my);
        if (minMargin < MIN_SHEET_MARGIN_IN - 1e-4) continue;
        // Prefer larger minimum margin; tie-break by no card rotation, then portrait sheet.
        const score = minMargin * 1000 - (rot === 90 ? 1 : 0) - (sheetW > sheetH ? 0.5 : 0);
        const bestScore = best ? best.minMargin * 1000 - (best.rot === 90 ? 1 : 0) - (best.sheetW > best.sheetH ? 0.5 : 0) : -Infinity;
        if (score > bestScore) {
          best = { sheetW, sheetH, cols, rows, rot, slotW, slotH, minMargin };
        }
      }
    }
  }

  if (!best) {
    return { fits: false, sheetW: base.w, sheetH: base.h, cols: 0, rows: 0, rotateSlotDeg: 0, frontSlots: [], backSlots: [] };
  }

  const { sheetW, sheetH, cols, rows, rot, slotW, slotH } = best;
  const totalW = cols * slotW + (cols - 1) * gutter;
  const totalH = rows * slotH + (rows - 1) * gutter;
  const startX = (sheetW - totalW) / 2;
  const startY = (sheetH - totalH) / 2;

  // Trim inset inside the placed slot (accounting for 90° clockwise rotation if applied).
  const trimInSlot = (x: number, y: number, deg: 0 | 90 | 180 | 270): RectIn => {
    const t = card.trim;
    const cw = card.widthIn;
    const ch = card.heightIn;
    if (deg === 0) return { x: x + t.x, y: y + t.y, w: t.w, h: t.h };
    if (deg === 90) return { x: x + (ch - (t.y + t.h)), y: y + t.x, w: t.h, h: t.w };
    if (deg === 180) return { x: x + (cw - (t.x + t.w)), y: y + (ch - (t.y + t.h)), w: t.w, h: t.h };
    return { x: x + t.y, y: y + (cw - (t.x + t.w)), w: t.h, h: t.w };
  };

  const frontSlots: ImpositionSlot[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = startX + c * (slotW + gutter);
      const y = startY + r * (slotH + gutter);
      frontSlots.push({ x, y, w: slotW, h: slotH, rotateDeg: rot, trim: trimInSlot(x, y, rot) });
    }
  }

  // Duplex alignment:
  // - Flip around vertical axis (portrait + long-edge, or landscape + short-edge): mirror X, keep Y, +0° rotation.
  // - Flip around horizontal axis (portrait + short-edge, or landscape + long-edge): keep X, mirror Y, +180° rotation.
  const isPortraitSheet = sheetH >= sheetW;
  const verticalFlipAxis = isPortraitSheet ? opts.duplexFlip === 'long' : opts.duplexFlip === 'short';
  const nudgeX = Math.max(-5, Math.min(5, Number(opts.backNudgeXMm) || 0)) / MM_PER_IN;
  const nudgeY = Math.max(-5, Math.min(5, Number(opts.backNudgeYMm) || 0)) / MM_PER_IN;

  const backSlots: ImpositionSlot[] = frontSlots.map((s) => {
    const bx = (verticalFlipAxis ? sheetW - (s.x + s.w) : s.x) + nudgeX;
    const by = (verticalFlipAxis ? s.y : sheetH - (s.y + s.h)) + nudgeY;
    const deg = (verticalFlipAxis ? s.rotateDeg : ((s.rotateDeg + 180) % 360)) as 0 | 90 | 180 | 270;
    return { x: bx, y: by, w: s.w, h: s.h, rotateDeg: deg, trim: trimInSlot(bx, by, deg) };
  });

  return { fits: true, sheetW, sheetH, cols, rows, rotateSlotDeg: rot, frontSlots, backSlots };
}

/** Returns which N-up counts (1, 2, 4, 6, 8) physically fit on the chosen sheet for a card page. */
export function availableNups(
  card: Pick<RenderPageSpec, 'widthIn' | 'heightIn' | 'trim'>,
  sheetSize: SheetSize,
  gutterIn = 0.125,
): SheetNup[] {
  const out: SheetNup[] = [];
  for (const nup of ALL_SHEET_NUPS) {
    const layout = computeImpositionLayout(card, { ...DEFAULT_IMPOSITION_OPTIONS, enabled: true, sheetSize, nup, gutterIn });
    if (layout.fits) out.push(nup);
  }
  return out;
}

/** Returns the largest N-up count that fits on the chosen sheet (falls back to 1). */
export function maxFitNup(
  card: Pick<RenderPageSpec, 'widthIn' | 'heightIn' | 'trim'>,
  sheetSize: SheetSize,
  gutterIn = 0.125,
): SheetNup {
  const ok = availableNups(card, sheetSize, gutterIn);
  return ok[ok.length - 1] ?? 1;
}

/**
 * Removes an export from a history list and keeps an adjacent remaining export active
 * instead of clearing the selection while other exports still exist.
 */
export function removeExportFromHistory<T extends { id: string }>(
  list: readonly T[],
  activeId: string | null,
  deletedId: string,
): { list: T[]; activeId: string | null } {
  const idx = list.findIndex((x) => x.id === deletedId);
  const next = list.filter((x) => x.id !== deletedId);
  if (!next.length) return { list: next, activeId: null };
  if (activeId && activeId !== deletedId && next.some((x) => x.id === activeId)) {
    return { list: next, activeId };
  }
  const fallbackIdx = idx < 0 ? 0 : Math.min(idx, next.length - 1);
  return { list: next, activeId: next[fallbackIdx].id };
}

/* ------------------------------------------------------------------ */
/* Reusable card-page snapshots ("Past cards" timeline feature, #22)   */
/* ------------------------------------------------------------------ */

export const CARD_SNAPSHOT_MODES = ['full', 'no-decor', 'photos-only'] as const;
export type CardSnapshotMode = (typeof CARD_SNAPSHOT_MODES)[number];

/**
 * Axis-aligned bounding box (in card trim inches) covering every filled photo frame
 * on a surface, accounting for element rotation and clamped to the trimmed card area.
 */
export function surfacePhotosBounds(project: CardProject, surfaceId: SurfaceId): RectIn | null {
  const surf = project.surfaces.find((s) => s.id === surfaceId);
  if (!surf) return null;
  const filled = surf.elements.filter((e) => e.type === 'photo' && !!e.fill);
  if (!filled.length) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of filled) {
    const rad = ((el.rotation ?? 0) * Math.PI) / 180;
    const cx = el.x + el.w / 2;
    const cy = el.y + el.h / 2;
    const hw = el.w / 2;
    const hh = el.h / 2;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const corners: Array<[number, number]> = [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh],
    ];
    for (const [dx, dy] of corners) {
      const px = cx + dx * cos - dy * sin;
      const py = cy + dx * sin + dy * cos;
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
  }

  const cw = project.format.widthIn;
  const ch = project.format.heightIn;
  const x1 = Math.max(0, Math.min(cw, minX));
  const y1 = Math.max(0, Math.min(ch, minY));
  const x2 = Math.max(0, Math.min(cw, maxX));
  const y2 = Math.max(0, Math.min(ch, maxY));
  const w = x2 - x1;
  const h = y2 - y1;
  if (w <= 0.01 || h <= 0.01) return null;
  return { x: x1, y: y1, w, h };
}

/**
 * Prepares a card project for rendering one surface as a reusable image:
 *  - 'full': full card page design (photos, text, artwork, background).
 *  - 'no-decor': card page & background with text, ornaments, stickers, shapes, scrims, QR, and empty slots hidden.
 *  - 'photos-only': same as 'no-decor', plus a tight crop box around the filled photo frame(s).
 */
export function prepareCardSurfaceSnapshot(
  project: CardProject,
  surfaceId: SurfaceId,
  mode: CardSnapshotMode,
): { project: CardProject; crop: RectIn | null } {
  if (mode === 'full') return { project, crop: null };
  const stripped: CardProject = {
    ...project,
    surfaces: project.surfaces.map((s) =>
      s.id !== surfaceId
        ? s
        : {
            ...s,
            elements: s.elements.filter((e) => e.type === 'photo' && !!e.fill),
          },
    ),
  };
  const crop = mode === 'photos-only' ? surfacePhotosBounds(project, surfaceId) : null;
  return { project: stripped, crop };
}

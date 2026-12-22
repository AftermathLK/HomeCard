/**
 * Freehand vector ink / handwritten signature helpers (#20).
 * Strokes are smoothed with quadratic Beziers and stored as normalized SVG paths in a
 * 0..1000 × 0..(1000 / aspectRatio) viewBox so signatures print vector-crisp at 300 DPI.
 */

export interface StrokePoint {
  x: number;
  y: number;
}

export const SIGNATURE_VIEWBOX_W = 1000;
export const MAX_SAVED_SIGNATURES = 24;
export const MAX_SIGNATURE_PATHS = 80;
export const MAX_SIGNATURE_PATH_LEN = 12_000;
export const MAX_SIGNATURE_NAME = 40;
export const SAVED_SIGNATURE_ID_RE = /^[a-z0-9_-]{4,32}$/i;

const SAFE_PATH_RE = /^[MLQCmlqc0-9.,\s\-]+$/;

/** Strict allowlist validation for stored SVG path `d` strings. */
export function isSafeSvgPath(d: unknown): d is string {
  return typeof d === 'string' && d.length > 0 && d.length <= MAX_SIGNATURE_PATH_LEN && SAFE_PATH_RE.test(d);
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/**
 * Converts a sequence of pointer points into a smooth quadratic Bezier SVG path.
 * Uses midpoint smoothing (each sample acts as control point between consecutive midpoints).
 */
export function smoothStrokeToSvgPath(points: readonly StrokePoint[]): string {
  if (!points.length) return '';
  // Deduplicate points that are virtually identical so the SVG stays compact and smooth.
  const pts: StrokePoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const prev = pts[pts.length - 1];
    const cur = points[i];
    const dx = cur.x - prev.x;
    const dy = cur.y - prev.y;
    if (dx * dx + dy * dy >= 0.25) pts.push(cur);
  }
  if (pts.length === 1) {
    const p = pts[0];
    return `M ${r1(p.x)} ${r1(p.y)} L ${r1(p.x + 0.2)} ${r1(p.y)}`;
  }
  if (pts.length === 2) {
    return `M ${r1(pts[0].x)} ${r1(pts[0].y)} L ${r1(pts[1].x)} ${r1(pts[1].y)}`;
  }
  const parts: string[] = [`M ${r1(pts[0].x)} ${r1(pts[0].y)}`];
  for (let i = 1; i < pts.length - 1; i++) {
    const midX = (pts[i].x + pts[i + 1].x) / 2;
    const midY = (pts[i].y + pts[i + 1].y) / 2;
    parts.push(`Q ${r1(pts[i].x)} ${r1(pts[i].y)} ${r1(midX)} ${r1(midY)}`);
  }
  const last = pts[pts.length - 1];
  parts.push(`L ${r1(last.x)} ${r1(last.y)}`);
  return parts.join(' ');
}

/**
 * Trims empty margin around raw pointer strokes and normalizes them into a
 * 0..1000 × 0..(1000 / aspectRatio) viewBox with comfortable stroke padding.
 */
export function normalizeSignatureStrokes(
  rawStrokes: readonly (readonly StrokePoint[])[],
  padRatio = 0.04,
): { paths: string[]; aspectRatio: number } | null {
  const nonEmpty = rawStrokes.filter((s) => s.length > 0).slice(0, MAX_SIGNATURE_PATHS);
  if (!nonEmpty.length) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of nonEmpty) {
    for (const p of stroke) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const rawW = Math.max(12, maxX - minX);
  const rawH = Math.max(12, maxY - minY);
  const pad = Math.max(4, Math.max(rawW, rawH) * padRatio);
  const boxW = rawW + pad * 2;
  const boxH = rawH + pad * 2;
  const aspectRatio = Math.round(Math.max(0.4, Math.min(8, boxW / boxH)) * 1000) / 1000;
  const vbW = SIGNATURE_VIEWBOX_W;
  const vbH = vbW / aspectRatio;
  const scale = Math.min(vbW / boxW, vbH / boxH);
  const offX = (vbW - rawW * scale) / 2 - minX * scale;
  const offY = (vbH - rawH * scale) / 2 - minY * scale;

  const paths = nonEmpty
    .map((stroke) =>
      smoothStrokeToSvgPath(
        stroke.map((p) => ({
          x: p.x * scale + offX,
          y: p.y * scale + offY,
        })),
      ),
    )
    .filter(isSafeSvgPath);

  if (!paths.length) return null;
  return { paths, aspectRatio };
}

/** Extracts hex color stops from a CSS linear-gradient string for SVG <linearGradient> foil strokes. */
export function foilGradientStops(cssGradient: string): Array<{ offset: string; color: string }> {
  const stops: Array<{ offset: string; color: string }> = [];
  const re = /(#[0-9a-f]{3,8})\s+(\d+(?:\.\d+)?%)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cssGradient))) {
    stops.push({ color: m[1], offset: m[2] });
  }
  return stops.length >= 2
    ? stops
    : [
        { offset: '0%', color: '#8a6a1f' },
        { offset: '50%', color: '#f6e7a8' },
        { offset: '100%', color: '#7f5f1a' },
      ];
}

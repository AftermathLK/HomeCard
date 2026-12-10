/**
 * Pure, zero-dependency ISO/IEC 18004 QR Code generator (Byte mode, Versions 1–14, ECC L/M/Q/H).
 * Produces a boolean module matrix and crisp single-path vector SVG markup for both the browser
 * editor and headless Chromium PDF exports.
 */

import type { QrEcc } from './types';

export const QR_MIN_PRINT_IN = 0.75;
export const QR_MIN_MODULE_IN = 0.015;
export const QR_MAX_URL_LENGTH = 400;

/** Strict hyperlink validation: only http(s):// URLs with a hostname are accepted. */
export function validateQrUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'Enter a link (https://…) for this QR code.' };
  if (trimmed.length > QR_MAX_URL_LENGTH) return { ok: false, reason: `Link is too long (${trimmed.length} characters; keep under ${QR_MAX_URL_LENGTH} so the QR stays scannable).` };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Enter a valid web address starting with https:// or http://.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'Only http:// and https:// web links are allowed.' };
  }
  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    return { ok: false, reason: 'Enter a full web address (for example, https://example.com/rsvp).' };
  }
  return { ok: true, url: trimmed };
}

/* ---------------- Galois Field GF(256) with poly 0x11D ---------------- */

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecLen: number): Uint8Array {
  const gen = rsGeneratorPoly(ecLen);
  const rem = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

/* ---------------- ISO 18004 Version 1–14 Tables ---------------- */

/** [ecPerBlock, g1Blocks, g1DataCw, g2Blocks, g2DataCw] */
type EccSpec = readonly [number, number, number, number, number];

const ECC_TABLE: Record<QrEcc, readonly EccSpec[]> = {
  // Index 0 = version 1 .. index 13 = version 14
  L: [
    [7, 1, 19, 0, 0],
    [10, 1, 34, 0, 0],
    [15, 1, 55, 0, 0],
    [20, 1, 80, 0, 0],
    [26, 1, 108, 0, 0],
    [18, 2, 68, 0, 0],
    [20, 2, 78, 0, 0],
    [24, 2, 97, 0, 0],
    [30, 2, 116, 0, 0],
    [18, 2, 68, 2, 69],
    [20, 4, 81, 0, 0],
    [24, 2, 92, 2, 93],
    [26, 4, 107, 0, 0],
    [30, 3, 115, 1, 116],
  ],
  M: [
    [10, 1, 16, 0, 0],
    [16, 1, 28, 0, 0],
    [26, 1, 44, 0, 0],
    [18, 2, 32, 0, 0],
    [24, 2, 43, 0, 0],
    [16, 4, 27, 0, 0],
    [18, 4, 31, 0, 0],
    [22, 2, 38, 2, 39],
    [22, 3, 36, 2, 37],
    [26, 4, 43, 1, 44],
    [30, 1, 50, 4, 51],
    [22, 6, 36, 2, 37],
    [22, 8, 37, 1, 38],
    [24, 4, 40, 5, 41],
  ],
  Q: [
    [13, 1, 13, 0, 0],
    [22, 1, 22, 0, 0],
    [18, 2, 17, 0, 0],
    [26, 2, 24, 0, 0],
    [18, 2, 15, 2, 16],
    [24, 4, 19, 0, 0],
    [18, 2, 14, 4, 15],
    [22, 4, 18, 2, 19],
    [20, 4, 16, 4, 17],
    [24, 6, 19, 2, 20],
    [28, 4, 22, 4, 23],
    [26, 4, 20, 6, 21],
    [24, 8, 20, 4, 21],
    [20, 11, 16, 5, 17],
  ],
  H: [
    [17, 1, 9, 0, 0],
    [28, 1, 16, 0, 0],
    [22, 2, 13, 0, 0],
    [16, 4, 9, 0, 0],
    [22, 2, 11, 2, 12],
    [28, 4, 15, 0, 0],
    [26, 4, 13, 1, 14],
    [26, 4, 14, 2, 15],
    [24, 4, 12, 4, 13],
    [28, 6, 15, 2, 16],
    [24, 3, 12, 8, 13],
    [28, 7, 14, 4, 15],
    [22, 12, 11, 4, 12],
    [24, 11, 12, 5, 13],
  ],
};

const ALIGN_CENTERS: readonly (readonly number[])[] = [
  [], // V1
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
  [6, 34, 62],
  [6, 26, 46, 66],
];

const FORMAT_BITS_ECC: Record<QrEcc, number> = { L: 1, M: 0, Q: 3, H: 2 };

function formatInfoBits(ecc: QrEcc, mask: number): number {
  const data = (FORMAT_BITS_ECC[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

function versionInfoBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

/* ---------------- Bit Buffer & Encoding ---------------- */

function encodeDataCodewords(bytes: Uint8Array, version: number, totalDataCw: number): Uint8Array {
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  // Mode 0100 (Byte)
  pushBits(0b0100, 4);
  // Character count: 8 bits for V1..V9, 16 bits for V10+
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);
  const capBits = totalDataCw * 8;
  // Terminator (up to 4 zero bits)
  const term = Math.min(4, capBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);
  // Pack bytes + alternating pad codewords
  const out = new Uint8Array(totalDataCw);
  const usedBytes = bits.length / 8;
  for (let i = 0; i < usedBytes; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i * 8 + b];
    out[i] = byte;
  }
  for (let i = usedBytes; i < totalDataCw; i++) {
    out[i] = (i - usedBytes) % 2 === 0 ? 0xec : 0x11;
  }
  return out;
}

function buildFinalCodewords(dataCw: Uint8Array, spec: EccSpec): Uint8Array {
  const [ecLen, g1Blocks, g1Data, g2Blocks, g2Data] = spec;
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  for (let i = 0; i < g1Blocks; i++) {
    const block = dataCw.subarray(offset, offset + g1Data);
    offset += g1Data;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, ecLen));
  }
  for (let i = 0; i < g2Blocks; i++) {
    const block = dataCw.subarray(offset, offset + g2Data);
    offset += g2Data;
    dataBlocks.push(block);
    ecBlocks.push(rsRemainder(block, ecLen));
  }
  const maxDataLen = Math.max(g1Data, g2Data);
  const totalLen = dataCw.length + (g1Blocks + g2Blocks) * ecLen;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (let col = 0; col < maxDataLen; col++) {
    for (const b of dataBlocks) {
      if (col < b.length) out[pos++] = b[col];
    }
  }
  for (let col = 0; col < ecLen; col++) {
    for (const e of ecBlocks) out[pos++] = e[col];
  }
  return out;
}

/* ---------------- Matrix Placement & Masking ---------------- */

function placeFunctionPatterns(size: number, version: number): { modules: Uint8Array; isFunc: Uint8Array } {
  const modules = new Uint8Array(size * size);
  const isFunc = new Uint8Array(size * size);
  const setFunc = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    const idx = r * size + c;
    modules[idx] = dark ? 1 : 0;
    isFunc[idx] = 1;
  };

  // Timing patterns
  for (let i = 0; i < size; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Finder patterns + 1-module white separator
  const drawFinder = (r0: number, c0: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r < 0 || c < 0 || r >= size || c >= size) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dark = inOuter && (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFunc(r, c, dark);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Alignment patterns
  const centers = ALIGN_CENTERS[version - 1];
  for (const cr of centers) {
    for (const cc of centers) {
      // Skip corners overlapping finder patterns
      if ((cr === 6 && cc === 6) || (cr === 6 && cc === size - 7) || (cr === size - 7 && cc === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cr + dr, cc + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info strips + dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, false);
  for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, false);
  setFunc(size - 8, 8, true); // dark module

  // Version info blocks (V7+)
  if (version >= 7) {
    const bits = versionInfoBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(b, a, dark);
      setFunc(a, b, dark);
    }
  }

  return { modules, isFunc };
}

function drawFormatBits(modules: Uint8Array, size: number, ecc: QrEcc, mask: number) {
  const bits = formatInfoBits(ecc, mask);
  const bit = (i: number) => (bits >>> i) & 1;
  // Top-left around finder
  for (let i = 0; i <= 5; i++) modules[i * size + 8] = bit(i);
  modules[7 * size + 8] = bit(6);
  modules[8 * size + 8] = bit(7);
  modules[8 * size + 7] = bit(8);
  for (let i = 9; i < 15; i++) modules[8 * size + (14 - i)] = bit(i);
  // Top-right & bottom-left
  for (let i = 0; i < 8; i++) modules[8 * size + (size - 1 - i)] = bit(i);
  for (let i = 8; i < 15; i++) modules[(size - 15 + i) * size + 8] = bit(i);
  modules[(size - 8) * size + 8] = 1;
}

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
  }
}

function penaltyScore(m: Uint8Array, size: number): number {
  let score = 0;
  // Rule 1: adjacent modules in row/col of same colour
  for (let r = 0; r < size; r++) {
    let runColor = m[r * size];
    let runLen = 1;
    for (let c = 1; c < size; c++) {
      const v = m[r * size + c];
      if (v === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = v;
        runLen = 1;
      }
    }
  }
  for (let c = 0; c < size; c++) {
    let runColor = m[c];
    let runLen = 1;
    for (let r = 1; r < size; r++) {
      const v = m[r * size + c];
      if (v === runColor) {
        runLen++;
        if (runLen === 5) score += 3;
        else if (runLen > 5) score += 1;
      } else {
        runColor = v;
        runLen = 1;
      }
    }
  }
  // Rule 2: 2×2 blocks of same colour
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = m[r * size + c];
      if (v === m[r * size + c + 1] && v === m[(r + 1) * size + c] && v === m[(r + 1) * size + c + 1]) {
        score += 3;
      }
    }
  }
  // Rule 3: finder-like 1:1:3:1:1 patterns
  const matchFinder = (get: (i: number) => number, len: number) => {
    let hits = 0;
    for (let i = 0; i <= len - 11; i++) {
      const p1 =
        get(i) === 1 && get(i + 1) === 0 && get(i + 2) === 1 && get(i + 3) === 1 && get(i + 4) === 1 &&
        get(i + 5) === 0 && get(i + 6) === 1 && get(i + 7) === 0 && get(i + 8) === 0 && get(i + 9) === 0 && get(i + 10) === 0;
      const p2 =
        get(i) === 0 && get(i + 1) === 0 && get(i + 2) === 0 && get(i + 3) === 0 && get(i + 4) === 1 &&
        get(i + 5) === 0 && get(i + 6) === 1 && get(i + 7) === 1 && get(i + 8) === 1 && get(i + 9) === 0 && get(i + 10) === 1;
      if (p1 || p2) hits++;
    }
    return hits * 40;
  };
  for (let r = 0; r < size; r++) score += matchFinder((c) => m[r * size + c], size);
  for (let c = 0; c < size; c++) score += matchFinder((r) => m[r * size + c], size);

  // Rule 4: balance of dark modules
  let dark = 0;
  for (let i = 0; i < m.length; i++) dark += m[i];
  const pct = (dark * 100) / m.length;
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export interface QrMatrix {
  version: number;
  size: number;
  modules: Uint8Array;
}

/** Encode a UTF-8 string into a QR matrix, choosing the smallest version (1–14) that fits. */
export function encodeQr(text: string, ecc: QrEcc = 'M'): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  const specs = ECC_TABLE[ecc];
  let version = -1;
  let totalDataCw = 0;
  for (let v = 1; v <= specs.length; v++) {
    const [, g1b, g1d, g2b, g2d] = specs[v - 1];
    const dataCw = g1b * g1d + g2b * g2d;
    const headerBits = 4 + (v <= 9 ? 8 : 16);
    if (headerBits + bytes.length * 8 <= dataCw * 8) {
      version = v;
      totalDataCw = dataCw;
      break;
    }
  }
  if (version < 0) return null;

  const spec = specs[version - 1];
  const dataCw = encodeDataCodewords(bytes, version, totalDataCw);
  const finalCw = buildFinalCodewords(dataCw, spec);

  const size = version * 4 + 17;
  const { modules, isFunc } = placeFunctionPatterns(size, version);

  // Place data bits in zig-zag order
  let bitIdx = 0;
  const totalBits = finalCw.length * 8;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        if (isFunc[r * size + c]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (finalCw[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        modules[r * size + c] = dark;
      }
    }
    upward = !upward;
  }

  // Evaluate all 8 masks and keep the lowest-penalty one
  let bestMask = 0;
  let bestPenalty = Infinity;
  let bestModules = modules;
  for (let mask = 0; mask < 8; mask++) {
    const trial = new Uint8Array(modules);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunc[r * size + c] && maskBit(mask, r, c)) {
          trial[r * size + c] ^= 1;
        }
      }
    }
    drawFormatBits(trial, size, ecc, mask);
    const p = penaltyScore(trial, size);
    if (p < bestPenalty) {
      bestPenalty = p;
      bestMask = mask;
      bestModules = trial;
    }
  }
  void bestMask;
  return { version, size, modules: bestModules };
}

/**
 * Builds a single crisp SVG `<path>` `d` string for all dark modules (merged horizontally per row
 * to keep paths compact and eliminate subpixel hairlines in PDF viewers).
 */
export function qrSvgPath(matrix: QrMatrix, margin = 4): { viewBox: number; d: string } {
  const { size, modules } = matrix;
  const parts: string[] = [];
  for (let r = 0; r < size; r++) {
    let c = 0;
    while (c < size) {
      if (!modules[r * size + c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < size && modules[r * size + c]) c++;
      const run = c - start;
      parts.push(`M${start + margin} ${r + margin}h${run}v1h-${run}z`);
    }
  }
  return { viewBox: size + margin * 2, d: parts.join('') };
}

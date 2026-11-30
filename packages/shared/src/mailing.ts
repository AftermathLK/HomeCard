import { hasMailingAddress, mailingAddressLines, sameCountry, type AddressFields } from './addresses';
import { contrastRatio, ensureContrast, isHexColor } from './color';
import { BUNDLED_FONTS, FONT_PAIRINGS } from './fonts';
import type { FontSpec, Theme } from './types';
import { MM_PER_IN, type LengthUnit } from './units';

/**
 * Envelopes and address labels for the address book: the sizes and label sheets HomeCard knows,
 * the print options, and the page layout. The same layout is drawn by the live preview in the
 * browser and by the server's PDF renderer, so the preview shows what will print.
 *
 * All lengths are inches. Envelopes are described landscape (address side up, flap at the top).
 */

const mm = (v: number) => v / MM_PER_IN;

export interface EnvelopeSize {
  id: string;
  name: string;
  w: number;
  h: number;
  metric?: boolean;
  /** What it holds, for the size picker. */
  fits: string;
}

export const ENVELOPE_SIZES: EnvelopeSize[] = [
  { id: 'a7', name: 'A7', w: 7.25, h: 5.25, fits: '5 × 7" cards' },
  { id: 'a2', name: 'A2', w: 5.75, h: 4.375, fits: 'A2 note cards' },
  { id: 'a6', name: 'A6 (US)', w: 6.5, h: 4.75, fits: '4 × 6" cards' },
  { id: 'a9', name: 'A9', w: 8.75, h: 5.75, fits: '5½ × 8½" cards' },
  { id: '4bar', name: '4 Bar', w: 5.125, h: 3.625, fits: '3½ × 5" cards' },
  { id: 'no10', name: '#10', w: 9.5, h: 4.125, fits: '4 × 8" cards and letters folded in three' },
  { id: 'sq55', name: '5½" square', w: 5.5, h: 5.5, fits: '5 × 5" cards' },
  { id: 'sq65', name: '6½" square', w: 6.5, h: 6.5, fits: '6 × 6" cards' },
  { id: 'c6', name: 'C6', w: mm(162), h: mm(114), metric: true, fits: 'A6 cards' },
  { id: 'dl', name: 'DL', w: mm(220), h: mm(110), metric: true, fits: 'DL cards and A4 letters folded in three' },
  { id: 'c5', name: 'C5', w: mm(229), h: mm(162), metric: true, fits: 'A5 cards' },
  { id: 'c4', name: 'C4', w: mm(324), h: mm(229), metric: true, fits: 'A4 cards' },
  { id: 'sq155', name: '155 mm square', w: mm(155), h: mm(155), metric: true, fits: '150 mm square cards' },
  { id: 'sq160', name: '160 mm square', w: mm(160), h: mm(160), metric: true, fits: '150 mm square cards' },
];

export const CUSTOM_ENVELOPE = { minW: 3, maxW: 14, minH: 2.5, maxH: 10.5 };

/**
 * The envelope a card fits in: the smallest one at least 3 mm (⅛") bigger each way, from the
 * card's own measuring system first (so a 4 × 6" card gets an A6 envelope, not a C6).
 */
export function envelopeForCard(widthIn: number, heightIn: number, metric = false): EnvelopeSize | null {
  const [a, b] = [Math.min(widthIn, heightIn), Math.max(widthIn, heightIn)];
  const fitting = ENVELOPE_SIZES.filter((e) => Math.min(e.w, e.h) >= a + 0.12 && Math.max(e.w, e.h) >= b + 0.12).sort((x, y) => x.w * x.h - y.w * y.h);
  return fitting.find((e) => !!e.metric === metric) ?? fitting[0] ?? null;
}

export type LabelPaper = 'letter' | 'a4';
export const PAPER_SIZES: Record<LabelPaper, { name: string; w: number; h: number }> = {
  letter: { name: 'US Letter', w: 8.5, h: 11 },
  a4: { name: 'A4', w: mm(210), h: mm(297) },
};

export interface LabelSheet {
  id: string;
  name: string;
  /** Other product codes with the same layout. */
  alt: string;
  /** The label size as the maker writes it. */
  size: string;
  paper: LabelPaper;
  cols: number;
  rows: number;
  w: number;
  h: number;
  /** Distance from one label to the next (label plus gap). The grid is centred on the sheet. */
  pitchX: number;
  pitchY: number;
  /** Address text size in points before it is shrunk to fit. */
  pt: number;
  use: 'address' | 'return';
}

export const LABEL_SHEETS: LabelSheet[] = [
  { id: '5160', name: 'Avery 5160', alt: '8160, 5260, 18160', size: '1 × 2⅝"', paper: 'letter', cols: 3, rows: 10, w: 2.625, h: 1, pitchX: 2.75, pitchY: 1, pt: 10, use: 'address' },
  { id: '5161', name: 'Avery 5161', alt: '8161', size: '1 × 4"', paper: 'letter', cols: 2, rows: 10, w: 4, h: 1, pitchX: 4.1875, pitchY: 1, pt: 10.5, use: 'address' },
  { id: '5162', name: 'Avery 5162', alt: '8162', size: '1⅓ × 4"', paper: 'letter', cols: 2, rows: 7, w: 4, h: 4 / 3, pitchX: 4.1875, pitchY: 4 / 3, pt: 11, use: 'address' },
  { id: '5163', name: 'Avery 5163', alt: '8163', size: '2 × 4"', paper: 'letter', cols: 2, rows: 5, w: 4, h: 2, pitchX: 4.1875, pitchY: 2, pt: 12.5, use: 'address' },
  { id: '5167', name: 'Avery 5167', alt: '8167', size: '½ × 1¾"', paper: 'letter', cols: 4, rows: 20, w: 1.75, h: 0.5, pitchX: 2.0625, pitchY: 0.5, pt: 6, use: 'return' },
  { id: '5195', name: 'Avery 5195', alt: '8195', size: '⅔ × 1¾"', paper: 'letter', cols: 4, rows: 15, w: 1.75, h: 2 / 3, pitchX: 2.0625, pitchY: 2 / 3, pt: 6.5, use: 'return' },
  { id: 'L7160', name: 'Avery L7160', alt: 'J8160', size: '63.5 × 38.1 mm', paper: 'a4', cols: 3, rows: 7, w: mm(63.5), h: mm(38.1), pitchX: mm(66.04), pitchY: mm(38.1), pt: 10.5, use: 'address' },
  { id: 'L7161', name: 'Avery L7161', alt: 'J8161', size: '63.5 × 46.6 mm', paper: 'a4', cols: 3, rows: 6, w: mm(63.5), h: mm(46.6), pitchX: mm(66.04), pitchY: mm(46.6), pt: 11, use: 'address' },
  { id: 'L7162', name: 'Avery L7162', alt: 'J8162', size: '99.1 × 33.9 mm', paper: 'a4', cols: 2, rows: 8, w: mm(99.1), h: mm(33.9), pitchX: mm(101.6), pitchY: mm(33.9), pt: 10.5, use: 'address' },
  { id: 'L7163', name: 'Avery L7163', alt: 'J8163', size: '99.1 × 38.1 mm', paper: 'a4', cols: 2, rows: 7, w: mm(99.1), h: mm(38.1), pitchX: mm(101.6), pitchY: mm(38.1), pt: 11, use: 'address' },
  { id: 'L7165', name: 'Avery L7165', alt: 'J8165', size: '99.1 × 67.7 mm', paper: 'a4', cols: 2, rows: 4, w: mm(99.1), h: mm(67.7), pitchX: mm(101.6), pitchY: mm(67.7), pt: 13, use: 'address' },
  { id: 'L7651', name: 'Avery L7651', alt: 'J8651', size: '38.1 × 21.2 mm', paper: 'a4', cols: 5, rows: 13, w: mm(38.1), h: mm(21.2), pitchX: mm(40.64), pitchY: mm(21.2), pt: 6.5, use: 'return' },
];

export interface MailRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Every label on a sheet, left to right and then down (the order Avery and Word use). */
export function labelPositions(sheet: LabelSheet): MailRect[] {
  const paper = PAPER_SIZES[sheet.paper];
  const left = (paper.w - ((sheet.cols - 1) * sheet.pitchX + sheet.w)) / 2;
  const top = (paper.h - ((sheet.rows - 1) * sheet.pitchY + sheet.h)) / 2;
  const out: MailRect[] = [];
  for (let r = 0; r < sheet.rows; r++) for (let c = 0; c < sheet.cols; c++) out.push({ x: left + c * sheet.pitchX, y: top + r * sheet.pitchY, w: sheet.w, h: sheet.h });
  return out;
}

// ---------------------------------------------------------------- Options

export type MailingKind = 'envelopes' | 'labels' | 'return-labels';
/** Pages for printers that take envelopes short edge first: the address runs down or up the page. */
export type MailingTurn = 'none' | 'down' | 'up';
export type MailingTextSize = 'small' | 'medium' | 'large';

export interface MailingOptions {
  kind: MailingKind;
  /** An ENVELOPE_SIZES id, or 'custom'. */
  envelope: string;
  customW: number;
  customH: number;
  /** Envelopes: print the sender's return address in the top left corner. */
  returnAddress: boolean;
  turn: MailingTurn;
  /** The label sheet for addresses, and the one for return labels. */
  sheet: string;
  returnSheet: string;
  /** Labels already used on the first sheet. */
  skip: number;
  /** Return labels to print; 0 fills the rest of the sheet. */
  returnCount: number;
  /** A MAILING_STYLES id, or 'card' to use the fonts and colours of the card `projectId`. */
  style: string;
  projectId: string;
  size: MailingTextSize;
  align: 'left' | 'center';
  sort: 'name' | 'postcode';
  /** Printer offset: moves everything right / down (negative: left / up). */
  offsetX: number;
  offsetY: number;
  /** Draw each label's outline, for a test print on plain paper. */
  outlines: boolean;
}

export interface AddressSettings {
  sender: AddressFields;
  options: MailingOptions;
}

export const MAX_OFFSET_IN = 0.5;
export const MAX_RETURN_LABELS = 2000;
/** Envelopes per PDF (pick a group for more). */
export const MAX_ENVELOPES = 1000;

export function defaultMailingOptions(units: LengthUnit = 'in'): MailingOptions {
  const metric = units === 'mm';
  return {
    kind: 'envelopes',
    envelope: metric ? 'c6' : 'a7',
    customW: 7.25,
    customH: 5.25,
    returnAddress: true,
    turn: 'none',
    sheet: metric ? 'L7160' : '5160',
    returnSheet: metric ? 'L7651' : '5167',
    skip: 0,
    returnCount: 0,
    style: 'classic',
    projectId: '',
    size: 'medium',
    align: 'left',
    sort: 'name',
    offsetX: 0,
    offsetY: 0,
    outlines: false,
  };
}

const pick = <T extends string>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);
const num = (v: unknown, min: number, max: number, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);

/** Options from a client: anything missing or out of range falls back to the default. */
export function sanitizeMailingOptions(input: unknown, units: LengthUnit = 'in'): MailingOptions {
  const d = defaultMailingOptions(units);
  const o = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const sheetIds = LABEL_SHEETS.map((s) => s.id);
  const sheet = pick(o.sheet, sheetIds, d.sheet);
  const returnSheet = pick(o.returnSheet, sheetIds, d.returnSheet);
  const kind = pick(o.kind, ['envelopes', 'labels', 'return-labels'] as const, d.kind);
  const perSheet = (id: string) => {
    const s = LABEL_SHEETS.find((x) => x.id === id)!;
    return s.cols * s.rows;
  };
  return {
    kind,
    envelope: pick(o.envelope, [...ENVELOPE_SIZES.map((e) => e.id), 'custom'], d.envelope),
    customW: num(o.customW, CUSTOM_ENVELOPE.minW, CUSTOM_ENVELOPE.maxW, d.customW),
    customH: num(o.customH, CUSTOM_ENVELOPE.minH, CUSTOM_ENVELOPE.maxH, d.customH),
    returnAddress: typeof o.returnAddress === 'boolean' ? o.returnAddress : d.returnAddress,
    turn: pick(o.turn, ['none', 'down', 'up'] as const, d.turn),
    sheet,
    returnSheet,
    skip: Math.round(num(o.skip, 0, perSheet(kind === 'return-labels' ? returnSheet : sheet) - 1, 0)),
    returnCount: Math.round(num(o.returnCount, 0, MAX_RETURN_LABELS, 0)),
    style: pick(o.style, [...MAILING_STYLES.map((s) => s.id), 'card'], d.style),
    projectId: typeof o.projectId === 'string' && /^[\w-]{1,64}$/.test(o.projectId) ? o.projectId : '',
    size: pick(o.size, ['small', 'medium', 'large'] as const, d.size),
    align: pick(o.align, ['left', 'center'] as const, d.align),
    sort: pick(o.sort, ['name', 'postcode'] as const, d.sort),
    offsetX: num(o.offsetX, -MAX_OFFSET_IN, MAX_OFFSET_IN, 0),
    offsetY: num(o.offsetY, -MAX_OFFSET_IN, MAX_OFFSET_IN, 0),
    outlines: o.outlines === true,
  };
}

export function envelopeSize(o: Pick<MailingOptions, 'envelope' | 'customW' | 'customH'>): EnvelopeSize {
  return ENVELOPE_SIZES.find((e) => e.id === o.envelope) ?? { id: 'custom', name: 'Custom', w: o.customW, h: o.customH, fits: '' };
}

export function labelSheet(id: string): LabelSheet {
  return LABEL_SHEETS.find((s) => s.id === id) ?? LABEL_SHEETS[0];
}

// ---------------------------------------------------------------- Fonts and colours

export interface MailingStyle {
  id: string;
  name: string;
  /** The name line. */
  display: FontSpec;
  /** The address lines. */
  body: FontSpec;
}

const font = (family: string, weight = 400): FontSpec => ({ family, weight, style: 'normal', letterSpacing: 0, transform: 'none' });

export const MAILING_STYLES: MailingStyle[] = [
  { id: 'classic', name: 'Classic serif', display: font('EB Garamond', 500), body: font('EB Garamond') },
  { id: 'clean', name: 'Clean sans', display: font('Work Sans', 500), body: font('Work Sans') },
  ...FONT_PAIRINGS.map((p) => ({ id: p.id, name: p.name, display: p.display, body: p.body })),
];

export interface MailingFonts {
  display: FontSpec;
  body: FontSpec;
  nameColor: string;
  textColor: string;
  /** Name line size relative to the address lines (scripts look small at the same size). */
  nameScale: number;
}

const INK = '#1c1917';

/** Fonts and ink for a print: a built-in style, or the fonts and colours of a card (made readable on white). */
export function mailingFonts(style: string, theme?: Theme | null): MailingFonts {
  let display: FontSpec;
  let body: FontSpec;
  let nameColor = INK;
  let textColor = INK;
  if (style === 'card' && theme) {
    display = theme.fonts.display;
    body = theme.fonts.body;
    const accent = theme.colors.accent;
    if (isHexColor(accent)) nameColor = ensureContrast(accent.slice(0, 7), '#ffffff', 3.5);
    const text = theme.colors.text;
    if (isHexColor(text) && contrastRatio(text.slice(0, 7), '#ffffff') >= 7) textColor = text.slice(0, 7);
  } else {
    const s = MAILING_STYLES.find((x) => x.id === style) ?? MAILING_STYLES[0];
    display = s.display;
    body = s.body;
  }
  const cat = BUNDLED_FONTS.find((b) => b.family === display.family)?.category;
  const nameScale = cat === 'script' ? 1.45 : cat === 'handwritten' ? 1.3 : 1.12;
  return { display, body, nameColor, textColor, nameScale };
}

/** The faces a print uses (the server embeds only these in the PDF). */
export function mailingFontFaces(f: MailingFonts): Array<{ family: string; weight: number; style: 'normal' | 'italic' }> {
  const faces = [f.display, f.body].map((s) => ({ family: s.family, weight: s.weight, style: s.style }));
  return faces.filter((x, i) => faces.findIndex((y) => y.family === x.family && y.weight === x.weight && y.style === x.style) === i);
}

// ---------------------------------------------------------------- Layout

export interface MailLine {
  text: string;
  /** The addressee line, set in the display font. */
  name?: boolean;
}

export interface MailBlock extends MailRect {
  lines: MailLine[];
  /** Text size in points before it is shrunk to fit the block. */
  pt: number;
  /** Where the text sits in the block, and how its lines line up with each other. */
  justify: 'start' | 'center';
  align: 'left' | 'center';
  valign: 'top' | 'middle';
}

export interface MailPage {
  blocks: MailBlock[];
  /** Label sheets: every label position (outlines on test prints, and the preview's sheet). */
  slots: MailRect[];
}

export interface MailingLayout {
  kind: MailingKind;
  /** The PDF page (an envelope turned for portrait feeding is taller than wide). */
  pageW: number;
  pageH: number;
  /** The envelope or sheet as drawn, before turning. */
  contentW: number;
  contentH: number;
  turn: MailingTurn;
  offsetX: number;
  offsetY: number;
  outlines: boolean;
  pages: MailPage[];
  /** Addresses printed. */
  addresses: number;
  /** Chosen entries left out because they have no street or town. */
  missing: number;
  /** Chosen entries left out because one PDF holds at most MAX_ENVELOPES envelopes. */
  overLimit: number;
  title: string;
  fileName: string;
}

const TEXT_SCALE: Record<MailingTextSize, number> = { small: 0.86, medium: 1, large: 1.18 };

const byName = (a: AddressFields, b: AddressFields) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
const byPostcode = (a: AddressFields, b: AddressFields) =>
  a.postcode.localeCompare(b.postcode, undefined, { sensitivity: 'base', numeric: true }) || byName(a, b);

const toLines = (lines: string[]): MailLine[] => lines.map((text, i) => (i === 0 ? { text, name: true } : { text }));

/**
 * Pages for a print: one envelope per page, or label sheets filled left to right and down
 * (skipping labels already used on the first sheet). Entries without a street and town are left
 * out and counted, so the preview can say so.
 */
export function layoutMailing(o: MailingOptions, recipients: AddressFields[], sender: AddressFields): MailingLayout {
  const scale = TEXT_SCALE[o.size];
  const home = sender.country;
  const senderLines = mailingAddressLines(sender, home);
  const hasSender = sender.name.trim() !== '' && sender.street1.trim() !== '';
  const usable = o.kind === 'return-labels' ? [] : recipients.filter(hasMailingAddress);
  const missing = o.kind === 'return-labels' ? 0 : recipients.length - usable.length;
  const list = [...usable].sort(o.sort === 'postcode' ? byPostcode : byName);
  const base = { turn: 'none' as MailingTurn, offsetX: o.offsetX, offsetY: o.offsetY, outlines: false, missing, overLimit: 0 };

  if (o.kind === 'envelopes') {
    const env = envelopeSize(o);
    const [W, H] = [env.w, env.h];
    const shown = list.slice(0, MAX_ENVELOPES);
    const from = { x: 0.3, y: 0.28, w: Math.min(3.2, W * 0.45), h: Math.min(1.15, H * 0.3) };
    const to = { x: W * 0.36, y: H * 0.4, w: W - 0.45 - W * 0.36, h: H - 0.6 - H * 0.4 };
    const pages = shown.map((r): MailPage => {
      const blocks: MailBlock[] = [];
      if (o.returnAddress && hasSender) {
        const abroad = r.country.trim() !== '' && !sameCountry(r.country, home);
        const lines = abroad && home.trim() ? [...senderLines, home.toLocaleUpperCase()] : senderLines;
        blocks.push({ ...from, lines: toLines(lines), pt: 9 * scale, justify: 'start', align: 'left', valign: 'top' });
      }
      blocks.push({ ...to, lines: toLines(mailingAddressLines(r, home)), pt: 12 * scale, justify: 'center', align: o.align, valign: 'middle' });
      return { blocks, slots: [] };
    });
    const turned = o.turn !== 'none';
    return {
      ...base,
      kind: o.kind,
      turn: o.turn,
      pageW: turned ? H : W,
      pageH: turned ? W : H,
      contentW: W,
      contentH: H,
      pages,
      addresses: shown.length,
      overLimit: list.length - shown.length,
      title: 'Envelopes',
      fileName: `homecard-envelopes-${env.id}.pdf`,
    };
  }

  const sheet = labelSheet(o.kind === 'return-labels' ? o.returnSheet : o.sheet);
  const slots = labelPositions(sheet);
  const skip = Math.min(o.skip, slots.length - 1);
  const items: MailLine[][] =
    o.kind === 'return-labels'
      ? hasSender
        ? Array.from({ length: o.returnCount > 0 ? o.returnCount : slots.length - skip }, () => toLines(senderLines))
        : []
      : list.map((r) => toLines(mailingAddressLines(r, home)));
  const pages: MailPage[] = [];
  let at = skip;
  for (const lines of items) {
    if (!pages.length || at >= slots.length) {
      if (pages.length) at = 0;
      pages.push({ blocks: [], slots });
    }
    const s = slots[at++];
    const padX = Math.min(0.14, s.w * 0.07);
    const padY = Math.min(0.08, s.h * 0.1);
    pages[pages.length - 1].blocks.push({ x: s.x + padX, y: s.y + padY, w: s.w - 2 * padX, h: s.h - 2 * padY, lines, pt: sheet.pt * scale, justify: 'center', align: o.align, valign: 'middle' });
  }
  if (!pages.length) pages.push({ blocks: [], slots });
  const paper = PAPER_SIZES[sheet.paper];
  const ret = o.kind === 'return-labels';
  return {
    ...base,
    kind: o.kind,
    outlines: o.outlines,
    pageW: paper.w,
    pageH: paper.h,
    contentW: paper.w,
    contentH: paper.h,
    pages,
    addresses: items.length,
    title: ret ? 'Return address labels' : 'Address labels',
    fileName: `homecard-${ret ? 'return-labels' : 'labels'}-avery-${sheet.id.toLowerCase()}.pdf`,
  };
}

// ---------------------------------------------------------------- HTML (shared by the preview and the PDF)

const n = (v: number) => Math.round(v * 10000) / 10000;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Font family names come from font files and cards: keep only what is safe inside CSS quotes. */
const cssFamily = (s: string) => s.replace(/["'\\<>{};\u0000-\u001f]/g, '').slice(0, 100);

function cssFont(f: FontSpec, fallback: string) {
  const cat = BUNDLED_FONTS.find((b) => b.family === f.family)?.category;
  const generic = cat === 'script' || cat === 'handwritten' ? 'cursive' : cat === 'sans' ? 'sans-serif' : fallback;
  const weight = Math.min(900, Math.max(100, Math.round(Number(f.weight) / 100) * 100 || 400));
  const spacing = Math.max(-0.1, Math.min(0.5, Number(f.letterSpacing) || 0));
  return `font-family:"${cssFamily(f.family)}",${generic};font-weight:${weight};font-style:${f.style === 'italic' ? 'italic' : 'normal'};letter-spacing:${spacing}em;text-transform:${f.transform === 'uppercase' ? 'uppercase' : 'none'}`;
}

/** The style sheet for mailing pages (class names start with hcm-). */
export function mailingCss(f: MailingFonts): string {
  const color = (c: string) => (isHexColor(c) ? c.slice(0, 7) : INK);
  return [
    '.hcm-page{position:relative;overflow:hidden;background:#fff}',
    '.hcm-content{position:absolute;left:0;top:0;transform-origin:0 0}',
    '.hcm-slot{position:absolute;box-sizing:border-box;border:0.5pt solid #9c9893;border-radius:0.06in}',
    '.hcm-ghost{border:1px dashed #d9d4cc}',
    '.hcm-b{position:absolute;display:flex;overflow:hidden}',
    '.hcm-b[data-j=start]{justify-content:flex-start}.hcm-b[data-j=center]{justify-content:center}',
    '.hcm-b[data-v=top]{align-items:flex-start}.hcm-b[data-v=middle]{align-items:center}',
    `.hcm-i{--fit:1;flex:none;width:max-content;font-size:calc(var(--pt) * var(--fit) * 1pt);line-height:1.25;color:${color(f.textColor)};${cssFont(f.body, 'serif')}}`,
    '.hcm-b[data-a=left] .hcm-i{text-align:left}.hcm-b[data-a=center] .hcm-i{text-align:center}',
    '.hcm-l{white-space:pre}',
    '.hcm-b[data-wrap] .hcm-i{max-width:100%}.hcm-b[data-wrap] .hcm-l{white-space:pre-wrap;overflow-wrap:break-word}',
    `.hcm-n{font-size:${n(f.nameScale)}em;line-height:1.15;margin-bottom:0.06em;color:${color(f.nameColor)};${cssFont(f.display, 'serif')}}`,
  ].join('\n');
}

/** How the envelope or sheet is placed on the page: printer offset, then turned for portrait feeding. */
export function mailingContentTransform(L: Pick<MailingLayout, 'turn' | 'offsetX' | 'offsetY' | 'contentW' | 'contentH'>): string {
  const parts: string[] = [];
  if (L.offsetX || L.offsetY) parts.push(`translate(${n(L.offsetX)}in,${n(L.offsetY)}in)`);
  if (L.turn === 'down') parts.push(`translate(${n(L.contentH)}in,0)`, 'rotate(90deg)');
  if (L.turn === 'up') parts.push(`translate(0,${n(L.contentW)}in)`, 'rotate(-90deg)');
  return parts.join(' ') || 'none';
}

const box = (r: MailRect) => `left:${n(r.x)}in;top:${n(r.y)}in;width:${n(r.w)}in;height:${n(r.h)}in`;

/** One page as HTML. `preview` adds the faint label outlines the preview shows on screen. */
export function mailingPageHtml(L: MailingLayout, index: number, opts: { preview?: boolean } = {}): string {
  const p = L.pages[index];
  if (!p) return '';
  let s = `<div class="hcm-page" style="width:${n(L.pageW)}in;height:${n(L.pageH)}in">`;
  s += `<div class="hcm-content" style="width:${n(L.contentW)}in;height:${n(L.contentH)}in;transform:${mailingContentTransform(L)}">`;
  if (L.outlines || opts.preview) for (const r of p.slots) s += `<div class="hcm-slot${L.outlines ? '' : ' hcm-ghost'}" style="${box(r)}"></div>`;
  for (const b of p.blocks) {
    s += `<div class="hcm-b" data-j="${b.justify}" data-a="${b.align}" data-v="${b.valign}" style="${box(b)}"><div class="hcm-i" style="--pt:${n(b.pt)}">`;
    for (const l of b.lines) s += `<div class="hcm-l${l.name ? ' hcm-n' : ''}">${esc(l.text)}</div>`;
    s += '</div></div>';
  }
  return `${s}</div></div>`;
}

/**
 * Shrink each block's text until it fits, one line per address line, but never below half size:
 * a line still too long then wraps onto the next, and the text shrinks only as far as needed.
 * Returns how many blocks still don't fit (their text is cut off). Runs in the browser preview
 * and, from its source text, in the PDF renderer's page, so it must stay self-contained: no
 * helpers, imports or closures.
 */
export function fitMailingBlocks(root: { querySelectorAll(selector: string): ArrayLike<any> }): number {
  var blocks = root.querySelectorAll('.hcm-b');
  var over = 0;
  for (var i = 0; i < blocks.length; i++) {
    var b = blocks[i];
    var inner = b.firstElementChild;
    if (!inner) continue;
    b.removeAttribute('data-wrap');
    b.removeAttribute('data-over');
    inner.style.setProperty('--fit', '1');
    var W = b.clientWidth;
    var H = b.clientHeight;
    var w = inner.offsetWidth;
    var h = inner.offsetHeight;
    var fit = Math.min(1, w > 0 ? W / w : 1, h > 0 ? H / h : 1);
    if (fit >= 0.5) {
      inner.style.setProperty('--fit', String(Math.floor(fit * 1000) / 1000));
      continue;
    }
    b.setAttribute('data-wrap', '');
    var fitted = false;
    for (var k = 20; k >= 10 && !fitted; k--) {
      inner.style.setProperty('--fit', String(k / 20));
      fitted = inner.offsetHeight <= H && inner.scrollWidth <= W;
    }
    if (!fitted) {
      over++;
      b.setAttribute('data-over', '');
    }
  }
  return over;
}


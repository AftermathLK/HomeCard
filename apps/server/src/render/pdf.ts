import fsp from 'node:fs/promises';
import { degrees, PDFArray, PDFDict, PDFDocument, PDFName, PDFRef, PDFString, rgb, type PDFObject, type PDFPage } from 'pdf-lib';
import sharp from 'sharp';
import { computeImpositionLayout, CROP_MARK_LENGTH_IN, CROP_MARK_OFFSET_IN, type RenderPageSpec, type SheetImpositionOptions } from '@homecard/shared';
import { findPdfMetadata, scrubPdf } from './privacy';

const PT = 72;

let srgbIcc: Buffer | null = null;
/** The sRGB ICC profile bytes libvips embeds (used for the PDF OutputIntent). */
export async function srgbProfile(): Promise<Buffer> {
  if (!srgbIcc) {
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#ffffff' } }).withIccProfile('srgb').png().toBuffer();
    const meta = await sharp(png).metadata();
    if (!meta.icc) throw new Error('Could not obtain sRGB ICC profile from libvips');
    srgbIcc = meta.icc;
  }
  return srgbIcc;
}

/** Merge single-page PDFs (vector content is copied, not re-rendered). */
export async function mergePdfs(buffers: Uint8Array[]): Promise<PDFDocument> {
  const out = await PDFDocument.create({ updateMetadata: false });
  for (const buf of buffers) {
    const src = await PDFDocument.load(buf, { updateMetadata: false });
    const [page] = await out.copyPages(src, [0]);
    out.addPage(page);
  }
  return out;
}

/**
 * Home-printer N-up sheet imposition: embeds each rendered card page as a vector Form XObject
 * onto US Letter or A4 sheets, mirrors/rotates back sides for duplex printing, and draws
 * hairline vector crop & fold tick marks.
 */
export async function imposePdfSheets(
  buffers: Uint8Array[],
  sourcePages: RenderPageSpec[],
  opts: SheetImpositionOptions,
): Promise<{ doc: PDFDocument; sheetPages: RenderPageSpec[] }> {
  if (!buffers.length || buffers.length !== sourcePages.length) {
    throw new Error('Imposition requires matching PDF pages and specs.');
  }
  const layout = computeImpositionLayout(sourcePages[0], opts);
  if (!layout.fits) {
    throw new Error(`This card size doesn’t fit ${opts.nup}-up on ${opts.sheetSize.toUpperCase()}. Choose fewer cards per sheet or a larger sheet.`);
  }

  const out = await PDFDocument.create({ updateMetadata: false });
  const sheetWpt = layout.sheetW * PT;
  const sheetHpt = layout.sheetH * PT;
  const sheetPages: RenderPageSpec[] = [];

  for (let i = 0; i < buffers.length; i++) {
    const srcSpec = sourcePages[i];
    const [embedded] = await out.embedPdf(buffers[i], [0]);
    const page = out.addPage([sheetWpt, sheetHpt]);
    const isBack = i % 2 === 1;
    const slots = isBack ? layout.backSlots : layout.frontSlots;
    const bleedIn = Math.max(0, srcSpec.trim.x - srcSpec.bleed.x);

    for (const slot of slots) {
      // pdf-lib draws with bottom-left origin and rotates counter-clockwise around the draw (x, y) point.
      // Convert our clockwise top-left slot coordinates to pdf-lib's bottom-left anchor.
      const xL = slot.x * PT;
      const yB = sheetHpt - (slot.y + slot.h) * PT;
      const wPt = srcSpec.widthIn * PT;
      const hPt = srcSpec.heightIn * PT;

      let drawX = xL;
      let drawY = yB;
      let ccwDeg = 0;
      if (slot.rotateDeg === 90) {
        // 90° clockwise = -90° CCW; anchor at top-left of slot so rotated content fills [xL, xL+hPt] × [yB, yB+wPt]
        drawX = xL;
        drawY = yB + wPt;
        ccwDeg = -90;
      } else if (slot.rotateDeg === 180) {
        drawX = xL + wPt;
        drawY = yB + hPt;
        ccwDeg = 180;
      } else if (slot.rotateDeg === 270) {
        // 270° clockwise = +90° CCW
        drawX = xL + hPt;
        drawY = yB;
        ccwDeg = 90;
      }

      page.drawPage(embedded, { x: drawX, y: drawY, width: wPt, height: hPt, rotate: degrees(ccwDeg) });

      if (opts.cropMarks) {
        drawSlotCropMarks(page, slot.trim, bleedIn, layout.sheetW, layout.sheetH);
      }
      if (opts.foldMarks && srcSpec.panels.length === 2) {
        drawSlotFoldMarks(page, slot.trim, bleedIn, layout.sheetW, layout.sheetH, slot.rotateDeg);
      }
    }

    const fullRect = { x: 0, y: 0, w: layout.sheetW, h: layout.sheetH };
    sheetPages.push({
      name: `${srcSpec.name}-sheet`,
      label: `${srcSpec.label} (${opts.nup}-up ${opts.sheetSize.toUpperCase()})`,
      widthIn: layout.sheetW,
      heightIn: layout.sheetH,
      trim: fullRect,
      bleed: fullRect,
      panels: srcSpec.panels,
      marks: [],
      surfaces: srcSpec.surfaces,
    });
  }

  return { doc: out, sheetPages };
}

function drawSlotCropMarks(
  page: PDFPage,
  trim: { x: number; y: number; w: number; h: number },
  bleedIn: number,
  sheetW: number,
  sheetH: number,
) {
  const off = bleedIn + CROP_MARK_OFFSET_IN;
  const len = CROP_MARK_LENGTH_IN;
  const H = sheetH * PT;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const tick = (x1: number, y1: number, x2: number, y2: number) => {
    const cx1 = clamp(x1, sheetW), cy1 = clamp(y1, sheetH);
    const cx2 = clamp(x2, sheetW), cy2 = clamp(y2, sheetH);
    if (Math.hypot(cx2 - cx1, cy2 - cy1) < 0.02) return;
    page.drawLine({
      start: { x: cx1 * PT, y: H - cy1 * PT },
      end: { x: cx2 * PT, y: H - cy2 * PT },
      thickness: 0.3,
      color: rgb(0, 0, 0),
    });
  };
  for (const x of [trim.x, trim.x + trim.w]) {
    tick(x, trim.y - off - len, x, trim.y - off);
    tick(x, trim.y + trim.h + off, x, trim.y + trim.h + off + len);
  }
  for (const y of [trim.y, trim.y + trim.h]) {
    tick(trim.x - off - len, y, trim.x - off, y);
    tick(trim.x + trim.w + off, y, trim.x + trim.w + off + len, y);
  }
}

function drawSlotFoldMarks(
  page: PDFPage,
  trim: { x: number; y: number; w: number; h: number },
  bleedIn: number,
  sheetW: number,
  sheetH: number,
  rotateDeg: 0 | 90 | 180 | 270,
) {
  const off = bleedIn + CROP_MARK_OFFSET_IN;
  const len = CROP_MARK_LENGTH_IN;
  const H = sheetH * PT;
  const clamp = (v: number, max: number) => Math.max(0, Math.min(max, v));
  const dash = (x1: number, y1: number, x2: number, y2: number) => {
    const cx1 = clamp(x1, sheetW), cy1 = clamp(y1, sheetH);
    const cx2 = clamp(x2, sheetW), cy2 = clamp(y2, sheetH);
    if (Math.hypot(cx2 - cx1, cy2 - cy1) < 0.02) return;
    page.drawLine({
      start: { x: cx1 * PT, y: H - cy1 * PT },
      end: { x: cx2 * PT, y: H - cy2 * PT },
      thickness: 0.3,
      dashArray: [2, 2],
      color: rgb(0, 0, 0),
    });
  };
  // Fold runs down the center of the longer trim dimension (side-fold if trim.w > trim.h, top-fold otherwise).
  const verticalFold = trim.w >= trim.h;
  void rotateDeg;
  if (verticalFold) {
    const mx = trim.x + trim.w / 2;
    dash(mx, trim.y - off - len, mx, trim.y - off);
    dash(mx, trim.y + trim.h + off, mx, trim.y + trim.h + off + len);
  } else {
    const my = trim.y + trim.h / 2;
    dash(trim.x - off - len, my, trim.x - off, my);
    dash(trim.x + trim.w + off, my, trim.x + trim.w + off + len, my);
  }
}

function setBoxes(page: PDFPage, spec: RenderPageSpec) {
  const W = spec.widthIn * PT;
  const H = spec.heightIn * PT;
  // Chromium may round the MediaBox by a fraction of a point; force it to the exact spec size.
  page.setMediaBox(0, 0, W, H);
  page.setCropBox(0, 0, W, H);
  const box = (r: { x: number; y: number; w: number; h: number }) => [r.x * PT, H - (r.y + r.h) * PT, r.w * PT, r.h * PT] as const;
  page.setBleedBox(...box(spec.bleed));
  page.setTrimBox(...box(spec.trim));
}

export interface FinalizeOptions {
  title: string;
  pages: RenderPageSpec[];
  /** Omitted when no ICC profile is available (Ghostscript's built-in CMYK conversion). */
  outputIntent?: { icc: Buffer; components: 3 | 4; identifier: string; info: string } | null;
}

/**
 * Page boxes (Trim/Bleed), OutputIntent with the embedded ICC profile, and privacy scrubbing:
 * the document info keeps only the Title. No creation or modification dates, no Creator,
 * Producer or Author tags (Chromium, pdf-lib or Ghostscript), and no XMP packet.
 */
export async function finalizePdf(doc: PDFDocument, o: FinalizeOptions): Promise<Uint8Array> {
  const pages = doc.getPages();
  pages.forEach((p, i) => o.pages[i] && setBoxes(p, o.pages[i]));
  const ctx = doc.context;
  if (o.outputIntent) {
    const iccStream = ctx.flateStream(o.outputIntent.icc, { N: o.outputIntent.components });
    const iccRef = ctx.register(iccStream);
    const intent = ctx.obj({
      Type: 'OutputIntent',
      S: 'GTS_PDFX',
      OutputConditionIdentifier: PDFString.of(o.outputIntent.identifier),
      Info: PDFString.of(o.outputIntent.info),
      RegistryName: PDFString.of('http://www.color.org'),
      DestOutputProfile: iccRef,
    });
    doc.catalog.set(PDFName.of('OutputIntents'), ctx.obj([intent]));
  }
  scrubPdf(doc, o.title);
  return doc.save({ useObjectStreams: false, updateFieldAppearances: false });
}

/** Read back sizes and boxes from a written PDF for the verification screen. */
export async function inspectPdf(file: string) {
  const bytes = await fsp.readFile(file);
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = doc.getPages();
  const found = findPdfMetadata(bytes, doc);
  return {
    metadata: { clean: found.length === 0, found },
    pages: pages.length,
    pageSizesIn: pages.map((p) => [Math.round((p.getWidth() / PT) * 1000) / 1000, Math.round((p.getHeight() / PT) * 1000) / 1000] as [number, number]),
    trimBox: pages.every((p) => !!p.node.get(PDFName.of('TrimBox'))),
    bleedBox: pages.every((p) => !!p.node.get(PDFName.of('BleedBox'))),
    fonts: listPdfFonts(doc),
  };
}

/**
 * Every font referenced from page resources (including nested form XObjects), with whether its
 * font program is embedded (FontFile/FontFile2/FontFile3, or Type3 glyph procedures). Lets the
 * Export Verification screen prove that custom fonts went into the PDF as real vector text.
 */
export function listPdfFonts(doc: PDFDocument): Array<{ name: string; embedded: boolean; subtype: string }> {
  const ctx = doc.context;
  const deref = (o: PDFObject | undefined): PDFObject | undefined => (o instanceof PDFRef ? ctx.lookup(o) : o);
  const asDict = (o: PDFObject | undefined) => {
    const d = deref(o);
    return d instanceof PDFDict ? d : undefined;
  };
  const nameOf = (o: PDFObject | undefined) => {
    const d = deref(o);
    return d instanceof PDFName ? d.decodeText() : '';
  };
  const seenFonts = new Set<PDFObject>();
  const seenRes = new Set<PDFObject>();
  const found = new Map<string, { name: string; embedded: boolean; subtype: string }>();

  const hasProgram = (desc: PDFDict | undefined) =>
    !!desc && ['FontFile', 'FontFile2', 'FontFile3'].some((k) => !!desc.get(PDFName.of(k)));

  const visitFont = (fontObj: PDFObject | undefined) => {
    const font = asDict(fontObj);
    if (!font || seenFonts.has(font)) return;
    seenFonts.add(font);
    const subtype = nameOf(font.get(PDFName.of('Subtype')));
    let base = nameOf(font.get(PDFName.of('BaseFont'))) || nameOf(font.get(PDFName.of('Name'))) || '(unnamed)';
    let embedded = false;
    if (subtype === 'Type3') embedded = true; // glyphs are drawn by content streams inside the PDF
    else if (subtype === 'Type0') {
      const desc = deref(font.get(PDFName.of('DescendantFonts')));
      const first = desc instanceof PDFArray ? asDict(desc.get(0)) : undefined;
      embedded = hasProgram(asDict(first?.get(PDFName.of('FontDescriptor'))));
    } else embedded = hasProgram(asDict(font.get(PDFName.of('FontDescriptor'))));
    base = base.replace(/^[A-Z]{6}\+/, ''); // drop subset tag "ABCDEF+"
    const key = `${base}|${subtype}`;
    const prev = found.get(key);
    found.set(key, { name: base, subtype, embedded: (prev?.embedded ?? true) && embedded });
  };

  const visitResources = (resObj: PDFObject | undefined) => {
    const res = asDict(resObj);
    if (!res || seenRes.has(res)) return;
    seenRes.add(res);
    const fonts = asDict(res.get(PDFName.of('Font')));
    if (fonts) for (const [, f] of fonts.entries()) visitFont(f);
    const xobjects = asDict(res.get(PDFName.of('XObject')));
    if (xobjects)
      for (const [, x] of xobjects.entries()) {
        const stream = deref(x) as any;
        const dict: PDFDict | undefined = stream?.dict instanceof PDFDict ? stream.dict : undefined;
        if (dict && nameOf(dict.get(PDFName.of('Subtype'))) === 'Form') visitResources(dict.get(PDFName.of('Resources')));
      }
  };

  for (const page of doc.getPages()) visitResources(page.node.get(PDFName.of('Resources')) ?? page.node.Resources());
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

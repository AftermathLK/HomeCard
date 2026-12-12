import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, rgb } from 'pdf-lib';
import { availableNups, buildRenderPages, computeImpositionLayout, DEFAULT_IMPOSITION_OPTIONS, maxFitNup, sanitizeUserPrefs } from '@homecard/shared';
import { finalizePdf, imposePdfSheets } from '../src/render/pdf';

const PT = 72;

test('computeImpositionLayout fits 5x7 2-up on US Letter (landscape 2x1) and A2 4-up', () => {
  const f5x7 = { sizeId: '5x7', widthIn: 5, heightIn: 7, bleedIn: 0.125, safeIn: 0.25, fold: 'flat' as const, vendorId: 'generic', includeBack: true };
  const [front5x7] = buildRenderPages(f5x7, { surfaces: ['front', 'back'], includeBleed: true, cropMarks: false, layout: 'panels' });
  const nups5x7 = availableNups(front5x7, 'letter', 0.125);
  assert.deepEqual(nups5x7, [1, 2]);

  // Landscape Letter (11 x 8.5) holds two 5x7 portrait cards side-by-side at 0 deg rotation
  const lay2 = computeImpositionLayout(front5x7, { ...DEFAULT_IMPOSITION_OPTIONS, enabled: true, sheetSize: 'letter', nup: 2, duplexFlip: 'long' });
  assert.equal(lay2.fits, true);
  assert.equal(lay2.frontSlots.length, 2);
  assert.equal(lay2.backSlots.length, 2);
  assert.equal(lay2.sheetW, 11);
  assert.equal(lay2.sheetH, 8.5);
  assert.equal(lay2.rotateSlotDeg, 0);
  // Long-edge flip on landscape Letter flips over horizontal axis: keeps X, mirrors Y, +180 deg
  for (let i = 0; i < 2; i++) {
    const f = lay2.frontSlots[i];
    const b = lay2.backSlots[i];
    assert.ok(Math.abs(b.x - f.x) < 1e-4);
    assert.ok(Math.abs(b.y - (lay2.sheetH - (f.y + f.h))) < 1e-4);
    assert.equal(b.rotateDeg, (f.rotateDeg + 180) % 360);
  }

  // Short-edge flip on landscape Letter flips over vertical axis: mirrors X, keeps Y, +0 deg
  const layShort = computeImpositionLayout(front5x7, { ...DEFAULT_IMPOSITION_OPTIONS, enabled: true, sheetSize: 'letter', nup: 2, duplexFlip: 'short' });
  for (let i = 0; i < 2; i++) {
    const f = layShort.frontSlots[i];
    const b = layShort.backSlots[i];
    assert.ok(Math.abs(b.x - (layShort.sheetW - (f.x + f.w))) < 1e-4);
    assert.ok(Math.abs(b.y - f.y) < 1e-4);
    assert.equal(b.rotateDeg, f.rotateDeg);
  }

  // 4x5 without bleed fits 4-up on US Letter
  const fA2 = { sizeId: 'a2', widthIn: 4, heightIn: 5, bleedIn: 0, safeIn: 0.25, fold: 'flat' as const, vendorId: 'generic', includeBack: true };
  const [frontA2] = buildRenderPages(fA2, { surfaces: ['front'], includeBleed: false, cropMarks: false, layout: 'panels' });
  assert.deepEqual(availableNups(frontA2, 'letter', 0.1), [1, 2, 4]);
});

test('imposePdfSheets embeds vector pages onto Letter sheets and passes finalizePdf', async () => {
  const f5x7 = { sizeId: '5x7', widthIn: 5, heightIn: 7, bleedIn: 0.125, safeIn: 0.25, fold: 'flat' as const, vendorId: 'generic', includeBack: true };
  const pages = buildRenderPages(f5x7, { surfaces: ['front', 'back'], includeBleed: true, cropMarks: false, layout: 'panels' });

  const makeSamplePdf = async (wIn: number, hIn: number) => {
    const d = await PDFDocument.create({ updateMetadata: false });
    const p = d.addPage([wIn * PT, hIn * PT]);
    p.drawRectangle({ x: 10, y: 10, width: 40, height: 40, color: rgb(0.2, 0.4, 0.6) });
    return d.save();
  };
  const buffers = await Promise.all(pages.map((p) => makeSamplePdf(p.widthIn, p.heightIn)));
  const { doc, sheetPages } = await imposePdfSheets(buffers, pages, {
    ...DEFAULT_IMPOSITION_OPTIONS,
    enabled: true,
    sheetSize: 'letter',
    nup: 2,
    cropMarks: true,
    foldMarks: false,
    duplexFlip: 'long',
  });

  assert.equal(doc.getPageCount(), 2);
  assert.equal(sheetPages.length, 2);
  const bytes = await finalizePdf(doc, { title: 'Test Imposed', pages: sheetPages });
  const reloaded = await PDFDocument.load(bytes, { updateMetadata: false });
  assert.equal(reloaded.getPageCount(), 2);
  const p0 = reloaded.getPage(0);
  assert.ok(Math.abs(p0.getWidth() / PT - 11) < 0.01);
  assert.ok(Math.abs(p0.getHeight() / PT - 8.5) < 0.01);
});

test('Legal, Tabloid, A3, 6-up/8-up, maxFitNup, and homePrinter prefs validation work cleanly', () => {
  const f5x7 = { sizeId: '5x7', widthIn: 5, heightIn: 7, bleedIn: 0.125, safeIn: 0.25, fold: 'flat' as const, vendorId: 'generic', includeBack: true };
  const [front5x7] = buildRenderPages(f5x7, { surfaces: ['front'], includeBleed: true, cropMarks: false, layout: 'panels' });
  // Tabloid (11 x 17") fits 4-up 5x7 cards with bleed
  assert.equal(maxFitNup(front5x7, 'tabloid', 0.125), 4);
  // Legal (8.5 x 14") fits 2-up 5x7 cards with bleed
  assert.equal(maxFitNup(front5x7, 'legal', 0.125), 2);

  // Small 3.5 x 5" card fits 6-up or 8-up on Tabloid / A3
  const fSmall = { sizeId: 'custom', widthIn: 3.5, heightIn: 5, bleedIn: 0, safeIn: 0.25, fold: 'flat' as const, vendorId: 'generic', includeBack: false };
  const [frontSmall] = buildRenderPages(fSmall, { surfaces: ['front'], includeBleed: false, cropMarks: false, layout: 'panels' });
  assert.equal(maxFitNup(frontSmall, 'tabloid', 0.125), 8);
  assert.ok(availableNups(frontSmall, 'a3', 0.125).includes(6));

  // sanitizeUserPrefs clamps and validates homePrinter defaults
  const prefs = sanitizeUserPrefs({
    homePrinter: { sheetSize: 'legal', duplexFlip: 'short', gutterIn: 0.25, backNudgeXMm: 12, backNudgeYMm: -1.5 },
  });
  assert.deepEqual(prefs.homePrinter, {
    sheetSize: 'legal',
    duplexFlip: 'short',
    gutterIn: 0.25,
    backNudgeXMm: 5,
    backNudgeYMm: -1.5,
  });
});

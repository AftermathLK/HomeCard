import assert from 'node:assert/strict';
import test from 'node:test';
import {
  changeFormat,
  changeGreeting,
  changeOccasion,
  createProject,
  isInsideBlank,
  makeFormat,
  makeInsideBlank,
  populateInsideSurfaces,
  runGuardian,
  surfaceTheme,
  type QrCodeElement,
} from '../src/index';

test('#16 & #17: blankInside creates blank folded inner pages and survives resize / occasion changes', () => {
  const p = createProject({ occasionId: 'birthday', sizeId: 'a5', fold: 'folded', blankInside: true });
  assert.equal(isInsideBlank(p), true);
  const inL = p.surfaces.find((s) => s.id === 'inside-left')!;
  const inR = p.surfaces.find((s) => s.id === 'inside-right')!;
  assert.equal(inL.templateId, 'blank');
  assert.equal(inL.elements.length, 0);
  assert.equal(inL.background.color, '#ffffff');
  assert.equal(inR.templateId, 'blank');
  assert.equal(inR.elements.length, 0);

  // Resizing from A5 to A4 preserves blank inside pages (#16 + #17)
  const a4 = makeFormat({ sizeId: 'a4', orientation: 'portrait', fold: 'folded', includeBack: true, vendorId: 'generic' });
  const resized = changeFormat(p, a4);
  assert.equal(resized.format.sizeId, 'a4');
  assert.equal(isInsideBlank(resized), true);

  // Switching occasion or greeting also preserves blank inside pages
  const occSwitched = changeOccasion(resized, 'christmas');
  assert.equal(isInsideBlank(occSwitched), true);
  const greetSwitched = changeGreeting(occSwitched, 'formal');
  assert.equal(isInsideBlank(greetSwitched), true);

  // Can populate inside pages again, and blank them again
  const filled = populateInsideSurfaces(greetSwitched);
  assert.equal(isInsideBlank(filled), false);
  assert.ok(filled.surfaces.find((s) => s.id === 'inside-right')!.elements.length > 0);
  const blankedAgain = makeInsideBlank(filled);
  assert.equal(isInsideBlank(blankedAgain), true);
});

test('#18: surfaceTheme merges per-page colour overrides without changing global theme', () => {
  const p = createProject({ occasionId: 'christmas', sizeId: '5x7', fold: 'flat' });
  const origBg = p.theme.colors.background;
  const back = p.surfaces.find((s) => s.id === 'back')!;
  back.colorOverrides = { background: '#ffffff', text: '#111111' };

  assert.equal(surfaceTheme(p, p.surfaces[0]).colors.background, origBg);
  assert.equal(surfaceTheme(p, back).colors.background, '#ffffff');
  assert.equal(surfaceTheme(p, back).colors.text, '#111111');
  assert.equal(p.theme.colors.background, origBg);

  // Guardian respects per-page colour overrides when checking contrast
  const qr: QrCodeElement = {
    id: 'qr-back',
    type: 'qr',
    x: 1.5,
    y: 2,
    w: 1.2,
    h: 1.2,
    rotation: 0,
    opacity: 1,
    url: 'https://example.com/rsvp',
    fg: '@text',
    bg: '@background',
    ecc: 'M',
    quietZone: true,
  };
  back.elements.push(qr);
  const emptyInput = { textBounds: {}, textOverflow: {}, textContrast: {}, failedRefs: [], availableFonts: [] };
  const ok = runGuardian(p, emptyInput);
  assert.equal(ok.issues.filter((i) => i.elementId === 'qr-back' && i.check === 'contrast').length, 0);

  // Low contrast override on back triggers contrast warning
  back.colorOverrides = { background: '#ffffff', text: '#eeeeee' };
  const bad = runGuardian(p, emptyInput);
  assert.ok(bad.issues.some((i) => i.elementId === 'qr-back' && i.check === 'contrast'));
});

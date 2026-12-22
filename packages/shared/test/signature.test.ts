import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyTemplate,
  BUILTIN_FOILS,
  createProject,
  foilGradientStops,
  isSafeSvgPath,
  normalizeSignatureStrokes,
  runGuardian,
  sanitizeUserPrefs,
  smoothStrokeToSvgPath,
  type SignatureElement,
} from '../src/index';

test('smoothStrokeToSvgPath and normalizeSignatureStrokes generate clean safe SVG paths', () => {
  // Single point dot
  const dot = smoothStrokeToSvgPath([{ x: 10, y: 20 }]);
  assert.ok(isSafeSvgPath(dot));
  assert.ok(dot.startsWith('M 10 20'));

  // Multi-point stroke uses quadratic Bezier smoothing
  const wave = [
    { x: 10, y: 50 },
    { x: 40, y: 20 },
    { x: 80, y: 60 },
    { x: 130, y: 30 },
    { x: 190, y: 55 },
  ];
  const smoothed = smoothStrokeToSvgPath(wave);
  assert.ok(smoothed.includes('Q '));
  assert.ok(isSafeSvgPath(smoothed));

  const norm = normalizeSignatureStrokes([wave, [{ x: 195, y: 55 }]]);
  assert.ok(norm);
  assert.equal(norm.paths.length, 2);
  assert.ok(norm.aspectRatio >= 0.4 && norm.aspectRatio <= 8);
  for (const d of norm.paths) assert.ok(isSafeSvgPath(d));

  assert.equal(normalizeSignatureStrokes([]), null);
});

test('isSafeSvgPath rejects unsafe SVG injection payloads and sanitizeUserPrefs validates savedSignatures', () => {
  assert.equal(isSafeSvgPath('M 0 0 L 10 10'), true);
  assert.equal(isSafeSvgPath('M 0 0 Q 10 20 30 40'), true);
  assert.equal(isSafeSvgPath('M 0 0" onload="alert(1)'), false);
  assert.equal(isSafeSvgPath('<script>alert(1)</script>'), false);
  assert.equal(isSafeSvgPath(''), false);

  const prefs = sanitizeUserPrefs({
    savedSignatures: [
      { id: 'sig_mom1', name: 'Mom', paths: ['M 0 0 L 100 50', '<evil>'], aspectRatio: 3, strokeWidthPt: 2.2, createdAt: '2026-12-22T00:00:00Z' },
      { id: 'bad id!', name: 'Rejected', paths: ['M 0 0 L 10 10'], aspectRatio: 2, strokeWidthPt: 2, createdAt: '2026-12-22T00:00:00Z' },
      { id: 'sig_empty', name: 'NoSafePaths', paths: ['alert(1)'], aspectRatio: 2, strokeWidthPt: 2, createdAt: '2026-12-22T00:00:00Z' },
    ],
  });
  assert.equal(prefs.savedSignatures?.length, 1);
  assert.equal(prefs.savedSignatures?.[0].name, 'Mom');
  assert.deepEqual(prefs.savedSignatures?.[0].paths, ['M 0 0 L 100 50']);
});

test('foilGradientStops parses built-in foil presets cleanly', () => {
  for (const f of BUILTIN_FOILS) {
    const stops = foilGradientStops(f.gradient);
    assert.ok(stops.length >= 2, `${f.id} has gradient stops`);
  }
});

test('signature elements survive template switching and are checked by Print Guardian (#20)', () => {
  const p = createProject({ occasionId: 'christmas', sizeId: '5x7', orientation: 'portrait' });
  const sig: SignatureElement = {
    id: 'el_sig1',
    type: 'signature',
    x: 4.2,
    y: 6.4,
    w: 1.5,
    h: 0.5,
    rotation: 0,
    opacity: 1,
    paths: ['M 10 100 Q 200 10 500 120 L 950 80'],
    aspectRatio: 3,
    strokeWidthPt: 2,
    color: p.theme.colors.background, // deliberately low contrast against background
    fill: 'color',
    label: 'Mom',
  };
  const back = p.surfaces.find((s) => s.id === 'back')!;
  back.elements.push(sig);

  // Print Guardian flags both safe-zone overflow and low contrast
  const report = runGuardian(p, { textBounds: {}, textOverflow: {}, textContrast: {}, failedRefs: [], availableFonts: [] });
  assert.ok(report.issues.some((i) => i.elementId === 'el_sig1' && i.check === 'safe-zone'));
  assert.ok(report.issues.some((i) => i.elementId === 'el_sig1' && i.check === 'contrast'));

  // Switching templates preserves non-managed signature elements
  const switched = applyTemplate(p, 'back', 'blank');
  assert.ok(switched.elements.some((e) => e.id === 'el_sig1' && e.type === 'signature'));
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, encodeQr, qrSvgPath, runGuardian, validateQrUrl, type QrCodeElement } from '../src/index';

test('validateQrUrl enforces http(s):// hyperlinks only', () => {
  assert.equal(validateQrUrl('https://example.com/rsvp').ok, true);
  assert.equal(validateQrUrl('http://wedding.example.org/party?id=42').ok, true);
  assert.equal(validateQrUrl('').ok, false);
  assert.equal(validateQrUrl('javascript:alert(1)').ok, false);
  assert.equal(validateQrUrl('data:text/html,hi').ok, false);
  assert.equal(validateQrUrl('ftp://example.com/file').ok, false);
  assert.equal(validateQrUrl('https://localhost/rsvp').ok, false);
  assert.equal(validateQrUrl(`https://example.com/${'a'.repeat(400)}`).ok, false);
});

test('encodeQr produces valid finder, timing, and dark-module patterns across versions and ECC levels', () => {
  for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
    const m = encodeQr('https://example.com/rsvp', ecc);
    assert.ok(m, `expected matrix for ECC ${ecc}`);
    assert.equal(m.size, m.version * 4 + 17);
    assert.equal(m.modules.length, m.size * m.size);
    const at = (r: number, c: number) => m.modules[r * m.size + c];

    // Top-left 7×7 finder pattern corners & center
    assert.equal(at(0, 0), 1);
    assert.equal(at(0, 6), 1);
    assert.equal(at(6, 0), 1);
    assert.equal(at(6, 6), 1);
    assert.equal(at(1, 1), 0);
    assert.equal(at(3, 3), 1);
    // White separator around top-left finder
    assert.equal(at(7, 0), 0);
    assert.equal(at(0, 7), 0);
    // Dark module at (size - 8, 8)
    assert.equal(at(m.size - 8, 8), 1);
    // Timing pattern alternating on row 6 / col 6
    assert.equal(at(6, 8), 1);
    assert.equal(at(6, 9), 0);
    assert.equal(at(8, 6), 1);
    assert.equal(at(9, 6), 0);

    const svg = qrSvgPath(m, 4);
    assert.equal(svg.viewBox, m.size + 8);
    assert.ok(svg.d.startsWith('M4 4h7v1h-7z'));
  }

  // Longer URL triggers V7+ (version info blocks)
  const longUrl = `https://example.com/events/2026/holiday-party?guest=${'x'.repeat(120)}`;
  const mLong = encodeQr(longUrl, 'H');
  assert.ok(mLong && mLong.version >= 7);
});

test('Print Guardian validates QR code URL, size, safe zone, and contrast', () => {
  const project = createProject({ occasionId: 'wedding', sizeId: '5x7', orientation: 'portrait', fold: 'flat' });
  const baseQr: QrCodeElement = {
    id: 'qr1',
    type: 'qr',
    x: 1.5,
    y: 2,
    w: 1.1,
    h: 1.1,
    rotation: 0,
    opacity: 1,
    url: 'https://example.com/rsvp',
    fg: '#111111',
    bg: '#ffffff',
    ecc: 'M',
    quietZone: true,
  };
  project.surfaces[0].elements.push(baseQr);
  const emptyInput = { textBounds: {}, textOverflow: {}, textContrast: {}, failedRefs: [], availableFonts: [] };

  const okReport = runGuardian(project, emptyInput);
  assert.equal(okReport.issues.filter((i) => i.elementId === 'qr1').length, 0);

  // Bad URL + too small + low contrast + outside safe zone
  baseQr.url = 'javascript:alert(1)';
  baseQr.w = 0.5;
  baseQr.h = 0.5;
  baseQr.x = 0.05;
  baseQr.fg = '#cccccc';
  baseQr.bg = '#ffffff';
  const badReport = runGuardian(project, emptyInput);
  const qrIssues = badReport.issues.filter((i) => i.elementId === 'qr1');
  assert.ok(qrIssues.some((i) => i.check === 'content' && i.severity === 'error'));
  assert.ok(qrIssues.some((i) => i.check === 'safe-zone'));
  assert.ok(qrIssues.some((i) => i.check === 'contrast'));
});

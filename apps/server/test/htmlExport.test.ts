import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInteractiveEcardHtml } from '../src/render/htmlExport';

const SAMPLE_URI = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

test('buildInteractiveEcardHtml escapes title, validates data URIs, and supports flat & folded cards', () => {
  const flat = buildInteractiveEcardHtml({
    title: 'Smith <script>alert(1)</script> Card',
    widthIn: 5,
    heightIn: 7,
    fold: 'flat',
    themeBg: '#faf7f2',
    themeAccent: '#8b4a3a',
    surfaces: { front: SAMPLE_URI, back: SAMPLE_URI },
  });
  assert.ok(flat.startsWith('<!DOCTYPE html>'));
  assert.ok(!flat.includes('<script>alert(1)</script>'));
  assert.ok(flat.includes('Smith &lt;script&gt;alert(1)&lt;/script&gt; Card'));
  assert.ok(flat.includes('id="btnFlip"'));
  assert.ok(!flat.includes('id="btnOpen"'));
  assert.ok(!flat.includes('http://') && !flat.includes('https://'));

  const folded = buildInteractiveEcardHtml({
    title: 'Holiday Folded',
    widthIn: 5,
    heightIn: 7,
    fold: 'folded',
    themeBg: 'javascript:evil',
    themeAccent: '#123456',
    surfaces: {
      front: SAMPLE_URI,
      back: SAMPLE_URI,
      'inside-left': SAMPLE_URI,
      'inside-right': 'https://evil.example/tracker.jpg',
    },
  });
  assert.ok(folded.includes('id="btnOpen"'));
  assert.ok(folded.includes('id="spread"'));
  assert.ok(!folded.includes('javascript:evil'));
  assert.ok(!folded.includes('evil.example'));
});

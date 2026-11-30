import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  defaultMailingOptions,
  envelopeForCard,
  findCardSize,
  fitMailingBlocks,
  formatAddressLines,
  labelPositions,
  labelSheet,
  layoutMailing,
  mailingAddressLines,
  mailingContentTransform,
  mailingFonts,
  mailingPageHtml,
  MAX_ENVELOPES,
  contrastRatio,
  sameCountry,
  sanitizeMailingOptions,
  sanitizeSender,
  type AddressFields,
  type MailingOptions,
  type Theme,
} from '../src/index';

const addr = (p: Partial<AddressFields>): AddressFields => ({ name: '', street1: '', street2: '', city: '', region: '', postcode: '', country: '', ...p });
const opts = (p: Partial<MailingOptions> = {}): MailingOptions => sanitizeMailingOptions({ ...defaultMailingOptions('in'), ...p });

const rivera = addr({ name: 'The Rivera Family', street1: '12 Elm St', street2: 'Apt 3', city: 'Springfield', region: 'IL', postcode: '62701', country: 'USA' });
const sender = addr({ name: 'The Nguyen Family', street1: '4 Oak Ave', city: 'Shelbyville', region: 'IL', postcode: '62565', country: 'United States' });

test('addresses are written the way the destination country writes them', () => {
  assert.equal(sameCountry('USA', 'United States of America'), true);
  assert.equal(sameCountry('Deutschland', 'germany'), true);
  assert.equal(sameCountry('Atlantis', 'atlantis'), true, 'unknown countries compare by name');
  assert.equal(sameCountry('Canada', 'USA'), false);

  // At home the country line is left out; abroad it goes last, in capitals.
  assert.deepEqual(mailingAddressLines(rivera, 'United States'), ['The Rivera Family', '12 Elm St', 'Apt 3', 'Springfield, IL 62701']);
  const berlin = addr({ name: 'Familie Weber', street1: 'Hauptstraße 5', city: 'Berlin', region: 'Berlin', postcode: '10115', country: 'Deutschland' });
  assert.deepEqual(mailingAddressLines(berlin, 'USA'), ['Familie Weber', 'Hauptstraße 5', '10115 Berlin', 'DEUTSCHLAND']);
  assert.deepEqual(mailingAddressLines(berlin, 'Germany'), ['Familie Weber', 'Hauptstraße 5', '10115 Berlin']);
  const york = addr({ name: 'The Patels', street1: '7 Church Lane', city: 'York', region: 'North Yorkshire', postcode: 'YO1 7HH', country: 'UK' });
  assert.deepEqual(mailingAddressLines(york, 'United Kingdom'), ['The Patels', '7 Church Lane', 'York', 'North Yorkshire', 'YO1 7HH']);
  const toronto = addr({ name: 'The Tremblays', street1: '1 King St W', city: 'Toronto', region: 'ON', postcode: 'M5H 1A1', country: 'Canada' });
  assert.deepEqual(mailingAddressLines(toronto, 'USA'), ['The Tremblays', '1 King St W', 'Toronto ON M5H 1A1', 'CANADA']);
  const roma = addr({ name: 'Famiglia Rossi', street1: 'Via Roma 1', city: 'Roma', region: 'RM', postcode: '00144', country: 'Italia' });
  assert.deepEqual(mailingAddressLines(roma, 'Italy'), ['Famiglia Rossi', 'Via Roma 1', '00144 Roma RM']);
  // No country on the entry: it is sent at home, written the home way.
  assert.deepEqual(mailingAddressLines(addr({ name: 'Oma', street1: 'Ring 2', city: 'Köln', postcode: '50667' }), 'Germany'), ['Oma', 'Ring 2', '50667 Köln']);

  // The address book list keeps the country as typed.
  assert.deepEqual(formatAddressLines(berlin), ['Familie Weber', 'Hauptstraße 5', '10115 Berlin', 'Deutschland']);
});

test('each card size gets the envelope it fits in, from its own measuring system first', () => {
  const env = (id: string) => {
    const s = findCardSize(id, [])!;
    return envelopeForCard(s.w, s.h, !!s.metric)?.id;
  };
  assert.equal(env('5x7'), 'a7');
  assert.equal(env('a2'), 'a2');
  assert.equal(env('4x6'), 'a6', 'not the slightly smaller C6');
  assert.equal(env('4x8'), 'no10');
  assert.equal(env('5x5'), 'sq55');
  assert.equal(env('a6'), 'c6');
  assert.equal(env('a5'), 'c5');
  assert.equal(env('dl'), 'dl');
  assert.equal(env('sq150'), 'sq155');
  assert.equal(env('6x8'), 'c5', 'no US envelope holds 6 × 8", so the metric C5');
  assert.equal(envelopeForCard(12, 14), null);
});

test('label sheets: positions centred on the page, matching Avery’s templates', () => {
  const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 0.002, `${msg}: ${a} vs ${b}`);
  const p5160 = labelPositions(labelSheet('5160'));
  assert.equal(p5160.length, 30);
  near(p5160[0].x, 0.1875, '5160 left margin');
  near(p5160[0].y, 0.5, '5160 top margin');
  near(p5160[1].x, 0.1875 + 2.75, 'second label, same row');
  near(p5160[29].y, 9.5, 'last row');
  const pL7160 = labelPositions(labelSheet('L7160'));
  assert.equal(pL7160.length, 21);
  near(pL7160[0].x * 25.4, 7.21, 'L7160 left margin (mm)');
  near(pL7160[0].y * 25.4, 15.15, 'L7160 top margin (mm)');
  const p5167 = labelPositions(labelSheet('5167'));
  near(p5167[0].x, 0.28125, '5167 left margin');
});

test('options from a client are checked and clamped', () => {
  const o = sanitizeMailingOptions({ kind: 'nope', envelope: 'zz', sheet: '5163', skip: 99, offsetX: 3, offsetY: -3, size: 'huge', style: '<x>', projectId: '../etc', returnCount: -4 });
  assert.equal(o.kind, 'envelopes');
  assert.equal(o.envelope, 'a7');
  assert.equal(o.skip, 9, 'a 5163 sheet has 10 labels');
  assert.equal(o.offsetX, 0.5);
  assert.equal(o.offsetY, -0.5);
  assert.equal(o.size, 'medium');
  assert.equal(o.style, 'classic');
  assert.equal(o.projectId, '');
  assert.equal(o.returnCount, 0);
  assert.equal(sanitizeMailingOptions({}, 'mm').envelope, 'c6');
  assert.equal(sanitizeMailingOptions({}, 'mm').sheet, 'L7160');
  assert.deepEqual(sanitizeSender({ name: ' Me\n', street1: 5, evil: 'x' }), addr({ name: 'Me', street1: '5' }));
});

test('envelopes: one page each, the return address only when it is filled in, turned pages', () => {
  const people = [rivera, addr({ name: 'No Address Yet' }), addr({ name: 'Familie Weber', street1: 'Hauptstraße 5', city: 'Berlin', postcode: '10115', country: 'Germany' })];
  const L = layoutMailing(opts({ kind: 'envelopes', envelope: 'a7' }), people, sender);
  assert.equal(L.pages.length, 2);
  assert.equal(L.missing, 1);
  assert.equal(L.addresses, 2);
  assert.equal(L.pageW, 7.25);
  assert.deepEqual(L.pages[0].blocks.map((b) => b.lines[0].text), ['The Nguyen Family', 'Familie Weber'], 'sorted by name, return address first');
  assert.equal(L.pages[0].blocks[1].lines.at(-1)?.text, 'GERMANY');
  assert.equal(L.pages[0].blocks[0].lines.at(-1)?.text, 'UNITED STATES', 'the return address names its country on mail going abroad');
  assert.equal(L.pages[1].blocks[0].lines.at(-1)?.text, 'Shelbyville, IL 62565', 'at home it does not');
  assert.equal(L.fileName, 'homecard-envelopes-a7.pdf');

  const none = layoutMailing(opts({ kind: 'envelopes' }), [rivera], addr({ name: 'Only a name' }));
  assert.equal(none.pages[0].blocks.length, 1, 'no street: no return address');
  const off = layoutMailing(opts({ kind: 'envelopes', returnAddress: false }), [rivera], sender);
  assert.equal(off.pages[0].blocks.length, 1);

  const turned = layoutMailing(opts({ kind: 'envelopes', envelope: 'a7', turn: 'down', offsetX: 0.1 }), [rivera], sender);
  assert.deepEqual([turned.pageW, turned.pageH], [5.25, 7.25]);
  assert.equal(mailingContentTransform(turned), 'translate(0.1in,0in) translate(5.25in,0) rotate(90deg)');

  const many = Array.from({ length: MAX_ENVELOPES + 5 }, (_, i) => ({ ...rivera, name: `Family ${i}` }));
  const capped = layoutMailing(opts({ kind: 'envelopes' }), many, sender);
  assert.equal(capped.pages.length, MAX_ENVELOPES);
  assert.equal(capped.overLimit, 5);
});

test('labels fill sheets left to right, starting after the labels already used', () => {
  const people = Array.from({ length: 35 }, (_, i) => ({ ...rivera, name: `Family ${String(i).padStart(2, '0')}` }));
  const L = layoutMailing(opts({ kind: 'labels', sheet: '5160', skip: 28 }), people, sender);
  assert.deepEqual(
    L.pages.map((p) => p.blocks.length),
    [2, 30, 3],
  );
  assert.equal(L.pages[0].slots.length, 30);
  const slots = labelPositions(labelSheet('5160'));
  assert.ok(Math.abs(L.pages[0].blocks[0].x - slots[28].x) < 0.2, 'the first address goes on label 29');
  assert.equal(L.pages[0].blocks[0].lines[0].text, 'Family 00');
  assert.equal(L.fileName, 'homecard-labels-avery-5160.pdf');
  const byZip = layoutMailing(opts({ kind: 'labels', sort: 'postcode' }), [rivera, { ...sender }], sender);
  assert.deepEqual(byZip.pages[0].blocks.map((b) => b.lines[0].text), ['The Nguyen Family', 'The Rivera Family'], '62565 before 62701');
});

test('return labels: fill the rest of the sheet, or a chosen number; nothing without a return address', () => {
  const fill = layoutMailing(opts({ kind: 'return-labels', returnSheet: '5167', skip: 10 }), [], sender);
  assert.equal(fill.addresses, 70);
  assert.equal(fill.pages.length, 1);
  assert.deepEqual(fill.pages[0].blocks[0].lines.map((l) => l.text), ['The Nguyen Family', '4 Oak Ave', 'Shelbyville, IL 62565']);
  const counted = layoutMailing(opts({ kind: 'return-labels', returnSheet: '5167', returnCount: 100 }), [], sender);
  assert.deepEqual(counted.pages.map((p) => p.blocks.length), [80, 20]);
  assert.equal(layoutMailing(opts({ kind: 'return-labels' }), [], addr({})).addresses, 0);
});

test('page HTML escapes names, and card colours are made readable on white', () => {
  const L = layoutMailing(opts({ kind: 'labels' }), [{ ...rivera, name: '<img src=x onerror=alert(1)> & "Co"' }], sender);
  const html = mailingPageHtml(L, 0);
  assert.ok(html.includes('&#60;img src=x onerror=alert(1)&#62; &#38; &#34;Co&#34;'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('hcm-ghost'), 'no preview outlines in the PDF');
  assert.ok(mailingPageHtml(L, 0, { preview: true }).includes('hcm-ghost'));

  const theme = { colors: { accent: '#e8c766', text: '#ffffff' }, fonts: { display: { family: 'Great Vibes', weight: 400, style: 'normal' }, body: { family: 'Lora', weight: 400, style: 'normal' } } } as unknown as Theme;
  const f = mailingFonts('card', theme);
  assert.equal(f.display.family, 'Great Vibes');
  assert.ok(contrastRatio(f.nameColor, '#ffffff') >= 3.5, 'a pale gold name is darkened');
  assert.equal(f.textColor, '#1c1917', 'white card text becomes ink');
  assert.ok(f.nameScale > 1.3, 'scripts are set larger');
  assert.equal(mailingFonts('card', null).display.family, 'EB Garamond', 'no card: the classic style');
});

test('the text-fit function is self-contained, so the PDF page can run it from its source', () => {
  const run = new Function('__name', `return (${fitMailingBlocks.toString()})`)((f: unknown) => f) as typeof fitMailingBlocks;
  // A one-line block of text `iw` wide and 40 high at full size, in a box `bw` × 100. Once
  // wrapping is on it breaks into as many lines as the box width needs.
  const block = (bw: number, iw: number) => {
    const props: Record<string, string> = {};
    const attrs = new Set<string>();
    const fit = () => Number(props['--fit'] ?? 1);
    const inner = {
      get offsetWidth() {
        return attrs.has('data-wrap') ? Math.min(iw * fit(), bw) : iw * fit();
      },
      get scrollWidth() {
        return this.offsetWidth;
      },
      get offsetHeight() {
        return (attrs.has('data-wrap') ? Math.ceil((iw * fit()) / bw) : 1) * 40 * fit();
      },
      style: { setProperty: (k: string, v: string) => (props[k] = v) },
    };
    const el = {
      clientWidth: bw,
      clientHeight: 100,
      firstElementChild: inner,
      setAttribute: (k: string) => attrs.add(k),
      removeAttribute: (k: string) => attrs.delete(k),
    };
    return { el, props, attrs };
  };
  const fits = block(200, 100);
  const shrinks = block(150, 200);
  const wraps = block(50, 200);
  const tooLong = block(50, 2000);
  const over = run({ querySelectorAll: () => [fits.el, shrinks.el, wraps.el, tooLong.el] });
  assert.equal(over, 1);
  assert.equal(fits.props['--fit'], '1');
  assert.equal(shrinks.props['--fit'], '0.75');
  assert.ok(!shrinks.attrs.has('data-wrap'), 'one line each while half size or more fits');
  assert.ok(wraps.attrs.has('data-wrap') && !wraps.attrs.has('data-over'));
  assert.equal(wraps.props['--fit'], '0.75', 'wrapped onto three lines at the largest size that fits');
  assert.ok(tooLong.attrs.has('data-over'));
  assert.equal(tooLong.props['--fit'], '0.5');
});

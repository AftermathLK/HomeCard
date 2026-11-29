import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cleanGroups,
  detectDelimiter,
  formatAddressLines,
  guardCell,
  guessImportMapping,
  mapImportRows,
  parseCsv,
  recipientKey,
  recipientMatches,
  recipientsToCsv,
  sanitizeRecipient,
  toCsv,
  unguardCell,
  type RecipientInput,
} from '../src/index';

test('CSV: quotes, escaped quotes, line breaks in cells, CRLF and a byte order mark', () => {
  const text = '﻿Name,Street,Note\r\n"Rivera, Maria","12 Elm St\nApt 3","She said ""hi"""\r\n\r\nTom,,\r\n';
  assert.deepEqual(parseCsv(text), [
    ['Name', 'Street', 'Note'],
    ['Rivera, Maria', '12 Elm St\nApt 3', 'She said "hi"'],
    ['Tom', '', ''],
  ]);
  // A last line without a line break, and a quoted empty last cell.
  assert.deepEqual(parseCsv('a,b\n1,""'), [
    ['a', 'b'],
    ['1', ''],
  ]);
  assert.deepEqual(parseCsv('a,b\n1,2', { maxRows: 1 }), [['a', 'b']]);
});

test('CSV: semicolon and tab files, and Excel’s sep= line', () => {
  assert.equal(detectDelimiter('Name;Street;City\nA;B;C'), ';');
  assert.equal(detectDelimiter('Name\tStreet\nA\tB'), '\t');
  assert.equal(detectDelimiter('"a;b",c,d'), ',', 'separators inside quotes don’t count');
  assert.deepEqual(parseCsv('Name;City\nMüller;Köln'), [
    ['Name', 'City'],
    ['Müller', 'Köln'],
  ]);
  assert.deepEqual(parseCsv('sep=;\r\nName;City, State\nA;B, C'), [
    ['Name', 'City, State'],
    ['A', 'B, C'],
  ]);
});

test('CSV: writing round-trips through the reader, and formulas are defused', () => {
  const rows = [
    ['x', 'with, comma', 'with "quote"', 'two\nlines', ' padded '],
    ['', 'plain', '=1+1', '-5', '@SUM(A1)'],
  ];
  const guarded = rows.map((r) => r.map(guardCell));
  assert.equal(guarded[1][2], "'=1+1");
  const back = parseCsv(toCsv(guarded)).map((r) => r.map(unguardCell));
  assert.deepEqual(back, rows);
  assert.equal(unguardCell("'plain"), "'plain", 'only apostrophes in front of formula characters are removed');
});

test('a recipient is cleaned up: lengths, control characters, line breaks, groups', () => {
  assert.equal(sanitizeRecipient({ name: '   ' }), null);
  assert.equal(sanitizeRecipient(null), null);
  const r = sanitizeRecipient({
    name: '  The  Rivera\u0007 Family ',
    street1: '12 Elm St\r\nApt 3',
    postcode: 12345,
    groups: 'Family; work ;; Family ::: Christmas',
    notes: 'line one\r\n\r\n\r\n\r\nline two',
    extra: 'ignored',
    country: 'x'.repeat(500),
  })!;
  assert.equal(r.name, 'The Rivera Family');
  assert.equal(r.street1, '12 Elm St, Apt 3');
  assert.equal(r.postcode, '12345');
  assert.deepEqual(r.groups, ['Family', 'work', 'Christmas']);
  assert.equal(r.notes, 'line one\n\nline two');
  assert.equal(r.country.length, 80);
  assert.equal('extra' in r, false);
  assert.equal(cleanGroups(Array.from({ length: 30 }, (_, i) => `g${i}`)).length, 20);
});

test('duplicates are matched on name, first address line and postal code, ignoring case and accents', () => {
  const a = { name: 'José Núñez', street1: '1 Main St.', postcode: 'AB1 2CD' };
  const b = { name: 'jose nunez', street1: '1 main st', postcode: 'ab12cd' };
  assert.equal(recipientKey(a), recipientKey(b));
  assert.notEqual(recipientKey(a), recipientKey({ ...b, street1: '2 Main St' }));
});

test('column guessing: Google Contacts, Outlook, a plain spreadsheet and HomeCard’s own export', () => {
  const google = ['First Name', 'Middle Name', 'Last Name', 'Labels', 'E-mail 1 - Label', 'Address 1 - Label', 'Address 1 - Formatted', 'Address 1 - Street', 'Address 1 - City', 'Address 1 - PO Box', 'Address 1 - Region', 'Address 1 - Postal Code', 'Address 1 - Country', 'Address 1 - Extended Address', 'Notes'];
  assert.deepEqual(guessImportMapping(google), { name: [0, 2], groups: [3], notes: [14], street1: [7], street2: [13], city: [8], region: [10], postcode: [11], country: [12] });

  const outlook = ['Title', 'First Name', 'Middle Name', 'Last Name', 'Suffix', 'Company', 'Business Street', 'Business City', 'Business State', 'Business Postal Code', 'Home Street', 'Home Street 2', 'Home City', 'Home State', 'Home Postal Code', 'Home Country/Region', 'Categories'];
  const o = guessImportMapping(outlook);
  assert.deepEqual(o.name, [1, 3]);
  assert.deepEqual([o.street1, o.street2, o.city, o.region, o.postcode, o.country], [[10], [11], [12], [13], [14], [15]], 'the home address wins over the business one');
  assert.deepEqual(o.groups, [16]);

  const sheet = ['Name', 'First', 'Last', 'Greeting', 'Address', 'Address 2', 'City', 'State', 'ZIP', 'Group'];
  assert.deepEqual(guessImportMapping(sheet), { name: [0], salutation: [3], groups: [9], street1: [4], street2: [5], city: [6], region: [7], postcode: [8] });

  const own = parseCsv(recipientsToCsv([]))[0];
  assert.deepEqual(guessImportMapping(own), { name: [0], salutation: [1], groups: [8], notes: [9], street1: [2], street2: [3], city: [4], region: [5], postcode: [6], country: [7] });
});

test('mapping rows: joined columns, Google labels, multi-line streets, rows without a name', () => {
  const rows = [
    ['Maria', 'Rivera', '* myContacts ::: Family', '12 Elm St\nApt 3', '', 'Springfield', 'IL', '62701'],
    ['', '', 'Work', '1 Oak Ave', '', 'Shelbyville', 'IL', ''],
    ['Tom', '', '', '=cmd', 'Unit 9', 'Capital City', '', ''],
  ];
  const { recipients, noName } = mapImportRows(rows, { name: [0, 1], groups: [2], street1: [3], street2: [4], city: [5], region: [6], postcode: [7] });
  assert.equal(noName, 1);
  assert.equal(recipients.length, 2);
  assert.equal(recipients[0].name, 'Maria Rivera');
  assert.deepEqual(recipients[0].groups, ['Family'], 'Google’s own "* myContacts" label is dropped');
  assert.equal(recipients[0].street1, '12 Elm St');
  assert.equal(recipients[0].street2, 'Apt 3');
  assert.equal(recipients[1].street1, '=cmd');
  assert.deepEqual(formatAddressLines(recipients[0]), ['Maria Rivera', '12 Elm St', 'Apt 3', 'Springfield, IL 62701']);
});

test('export: every field, groups joined, Excel-friendly, formulas defused, and it imports back', () => {
  const list: RecipientInput[] = [
    { name: 'The Rivera Family', salutation: 'Maria and Tom', street1: '12 Elm St', street2: '', city: 'Springfield', region: 'IL', postcode: '62701', country: 'USA', groups: ['Family', 'Christmas'], notes: 'Two kids\nand a dog' },
    { name: '=HYPERLINK("x")', salutation: '', street1: '', street2: '', city: '', region: '', postcode: '', country: '', groups: [], notes: '' },
  ];
  const csv = recipientsToCsv(list);
  assert.ok(csv.startsWith('﻿Name on envelope,Greeting name,Address line 1'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  const rows = parseCsv(csv);
  const back = mapImportRows(rows.slice(1), guessImportMapping(rows[0]));
  assert.deepEqual(back.recipients, list);
  assert.ok(recipientMatches(list[0], 'springf'));
  assert.ok(recipientMatches(list[0], 'christmas'));
  assert.equal(recipientMatches(list[0], 'shelby'), false);
});

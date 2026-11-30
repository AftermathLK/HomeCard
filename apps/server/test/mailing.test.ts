import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

/*
 * Envelopes and labels: the return address and print settings are private and encrypted, and
 * the PDF page is plain escaped HTML. DATA_DIR must be set before the server modules load.
 */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecard-mail-'));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

let db: typeof import('../src/db');
let users: typeof import('../src/security/users');
let settings: typeof import('../src/addresses/settings');
let print: typeof import('../src/addresses/print');
let shared: typeof import('@homecard/shared');
let alice = '';
let bob = '';

before(async () => {
  db = await import('../src/db');
  users = await import('../src/security/users');
  settings = await import('../src/addresses/settings');
  print = await import('../src/addresses/print');
  shared = await import('@homecard/shared');
  const keys = await import('../src/security/keys');
  keys.initKeys({ encryptionKey: 'mailing-test-key-'.repeat(3), sessionSecret: '', isDev: false, devKeyFile: '' });
  db.openDb(path.join(dataDir, 'config', 'homecard.db'));
  alice = users.insertUser({ username: 'alice', displayName: 'Alice', passwordHash: 'x', role: 'user', mustChangePassword: false }).id;
  bob = users.insertUser({ username: 'bob', displayName: 'Bob', passwordHash: 'x', role: 'user', mustChangePassword: false }).id;
});

after(() => {
  db?.closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const sender = { name: 'The Nguyen Family', street1: '4 Oak Avenue', street2: '', city: 'Shelbyville', region: 'IL', postcode: '62565', country: 'USA' };

test('the return address is saved encrypted, for its owner only', () => {
  assert.deepEqual(settings.getAddressSettings(alice), { sender: shared.sanitizeSender(null), options: null }, 'nothing saved yet');
  const saved = settings.saveAddressSettings(alice, { sender, options: { kind: 'labels', sheet: 'L7163', offsetX: 9 } });
  assert.equal(saved.sender.name, 'The Nguyen Family');
  assert.equal(saved.options?.sheet, 'L7163');
  assert.equal(saved.options?.offsetX, 0.5, 'clamped');

  db.getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const raw = fs.readFileSync(path.join(dataDir, 'config', 'homecard.db'));
  for (const s of ['Nguyen', 'Oak Avenue', 'Shelbyville', 'L7163']) assert.equal(raw.includes(Buffer.from(s)), false, `"${s}" is not in the file`);

  assert.equal(settings.getAddressSettings(bob).sender.name, '', 'Bob sees nothing of Alice’s');
  // A row copied to another user won't decrypt (the user id is the AAD).
  db.run('INSERT INTO address_settings(user_id, data_iv, data_ciphertext, data_tag, updated_at) SELECT ?, data_iv, data_ciphertext, data_tag, updated_at FROM address_settings WHERE user_id = ?', bob, alice);
  assert.equal(settings.getAddressSettings(bob).sender.name, '');
});

test('saving only the options keeps the return address, and the settings go with the account', () => {
  const next = settings.saveAddressSettings(alice, { options: { kind: 'envelopes', envelope: 'c6' } });
  assert.equal(next.sender.street1, '4 Oak Avenue');
  assert.equal(next.options?.envelope, 'c6');
  users.deleteUserRow(alice);
  assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM address_settings WHERE user_id = ?', alice)?.n, 0);
});

test('the PDF page: one page per envelope at the envelope size, with escaped text', () => {
  const o = shared.sanitizeMailingOptions({ kind: 'envelopes', envelope: 'dl' });
  const people = [
    { ...sender, name: 'A </style><script>alert(1)</script>', country: 'France' },
    { ...sender, name: 'B Family' },
  ];
  const L = shared.layoutMailing(o, people, sender);
  const html = print.mailingHtml(L, shared.mailingCss(shared.mailingFonts(o.style)));
  assert.equal(html.match(/class="hcm-page"/g)?.length, 2);
  assert.ok(html.includes('@page{size:8.6614in 4.3307in;margin:0}'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('FRANCE'));
});

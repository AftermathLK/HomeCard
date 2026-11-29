import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

/*
 * The address book: entries are private to their owner, encrypted at rest, deduplicated on
 * import, and deleted with the account. DATA_DIR must be set before the server modules load.
 */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecard-addr-'));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

let db: typeof import('../src/db');
let users: typeof import('../src/security/users');
let store: typeof import('../src/addresses/store');
let alice = '';
let bob = '';

before(async () => {
  db = await import('../src/db');
  users = await import('../src/security/users');
  store = await import('../src/addresses/store');
  const keys = await import('../src/security/keys');
  keys.initKeys({ encryptionKey: 'address-test-key-'.repeat(3), sessionSecret: '', isDev: false, devKeyFile: '' });
  db.openDb(path.join(dataDir, 'config', 'homecard.db'));
  alice = users.insertUser({ username: 'alice', displayName: 'Alice', passwordHash: 'x', role: 'user', mustChangePassword: false }).id;
  bob = users.insertUser({ username: 'bob', displayName: 'Bob', passwordHash: 'x', role: 'user', mustChangePassword: false }).id;
});

after(() => {
  db?.closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

const rivera = { name: 'The Rivera Family', salutation: 'Maria and Tom', street1: '12 Elm St', city: 'Springfield', region: 'IL', postcode: '62701', groups: ['Family'] };

test('entries are stored encrypted: no name or street in the database file', () => {
  const r = store.createRecipient(alice, rivera);
  assert.equal(r.name, 'The Rivera Family');
  assert.deepEqual(r.groups, ['Family']);
  db.getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const raw = fs.readFileSync(path.join(dataDir, 'config', 'homecard.db'));
  for (const s of ['Rivera', 'Elm St', 'Springfield', 'Maria']) assert.equal(raw.includes(Buffer.from(s)), false, `"${s}" is not in the file`);
  const row = db.one<Record<string, unknown>>('SELECT * FROM recipients WHERE id = ?', r.id)!;
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'data_ciphertext', 'data_iv', 'data_tag', 'id', 'updated_at', 'user_id']);
});

test('nobody else can read, change or delete them, and a copied row won’t decrypt', () => {
  const mine = store.listRecipients(alice)[0];
  assert.equal(store.listRecipients(bob).length, 0);
  assert.equal(store.getRecipient(bob, mine.id), null);
  assert.throws(() => store.updateRecipient(bob, mine.id, { name: 'Hijacked' }), /Not found/);
  assert.equal(store.deleteRecipients(bob, [mine.id]), 0);
  assert.equal(store.regroupRecipients(bob, [mine.id], 'Mine now', undefined), 0);
  assert.equal(store.getRecipient(alice, mine.id)?.name, 'The Rivera Family');

  // Moving the ciphertext to Bob (or to another entry) fails the AES-GCM check: the row is skipped.
  const b = store.createRecipient(bob, { name: 'Bob’s aunt' });
  db.run(
    'UPDATE recipients SET data_iv = (SELECT data_iv FROM recipients WHERE id = ?), data_ciphertext = (SELECT data_ciphertext FROM recipients WHERE id = ?), data_tag = (SELECT data_tag FROM recipients WHERE id = ?) WHERE id = ?',
    mine.id,
    mine.id,
    mine.id,
    b.id,
  );
  assert.equal(store.getRecipient(bob, b.id), null);
  assert.equal(store.listRecipients(bob).length, 0);
  store.deleteRecipients(bob, [b.id]);
});

test('edits are cleaned up and a name is required', () => {
  const id = store.listRecipients(alice)[0].id;
  assert.throws(() => store.createRecipient(alice, { name: '  ' }), /name is required/);
  assert.throws(() => store.updateRecipient(alice, id, { name: '' }), /name is required/);
  const r = store.updateRecipient(alice, id, { ...rivera, street2: 'Apt 3', groups: 'Family; Christmas', notes: 'Dog: Biscuit' });
  assert.equal(r.street2, 'Apt 3');
  assert.deepEqual(r.groups, ['Family', 'Christmas']);
  assert.ok(r.updatedAt >= r.createdAt);
  assert.equal(store.getRecipient(alice, 'not-a-uuid'), null);
});

test('import skips what is already there, duplicates within the file and rows without a name', () => {
  const result = store.importRecipients(alice, [
    { ...rivera, name: 'the rivera family', street1: '12 elm st.' },
    { name: 'Grandma Jo', street1: '4 Pine Rd', postcode: '10001' },
    { name: 'Grandma Jo', street1: '4 Pine Rd', postcode: '10001' },
    { name: '' },
    'not an object',
    { name: 'Uncle Sam', street1: '1 Main St' },
  ]);
  assert.deepEqual(result, { added: 2, duplicates: 2, invalid: 2, overLimit: 0, total: 3 });
  assert.deepEqual(
    store.listRecipients(alice).map((r) => r.name),
    ['Grandma Jo', 'The Rivera Family', 'Uncle Sam'],
    'sorted by name',
  );
  assert.throws(() => store.importRecipients(alice, 'nope'), /must be a list/);
});

test('groups can be added to and taken off several entries at once', () => {
  const ids = store.listRecipients(alice).map((r) => r.id);
  assert.equal(store.regroupRecipients(alice, ids, 'Christmas 2026', undefined), 3);
  assert.equal(store.regroupRecipients(alice, ids, 'christmas 2026', undefined), 0, 'already in it (case-insensitive)');
  assert.ok(store.listRecipients(alice).every((r) => r.groups.includes('Christmas 2026')));
  assert.equal(store.regroupRecipients(alice, ids, undefined, 'CHRISTMAS 2026'), 3);
  assert.ok(store.listRecipients(alice).every((r) => !r.groups.includes('Christmas 2026')));
  assert.throws(() => store.regroupRecipients(alice, ids, '', ''), /Name a group/);
});

test('the address book has a size limit', async () => {
  const { MAX_RECIPIENTS } = await import('@homecard/shared');
  const many = Array.from({ length: MAX_RECIPIENTS }, (_, i) => ({ name: `Person ${i}` }));
  const r = store.importRecipients(bob, many.slice(0, MAX_RECIPIENTS - 1));
  assert.equal(r.added, MAX_RECIPIENTS - 1);
  const r2 = store.importRecipients(bob, [{ name: 'Last one' }, { name: 'Too many' }]);
  assert.equal(r2.added, 1);
  assert.equal(r2.overLimit, 1);
  assert.throws(() => store.createRecipient(bob, { name: 'Still too many' }), /full/);
  assert.equal(store.deleteRecipients(bob, store.listRecipients(bob).map((x) => x.id)), MAX_RECIPIENTS);
});

test('deleting the account deletes its address book', () => {
  assert.ok(store.countRecipients(alice) > 0);
  users.deleteUserRow(alice);
  assert.equal(db.one<{ n: number }>('SELECT COUNT(*) AS n FROM recipients WHERE user_id = ?', alice)?.n, 0);
});

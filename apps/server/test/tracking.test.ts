import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'homecard-track-'));
process.env.DATA_DIR = dataDir;
process.env.NODE_ENV = 'test';

let db: typeof import('../src/db');
let users: typeof import('../src/security/users');
let store: typeof import('../src/addresses/store');
let tracking: typeof import('../src/addresses/tracking');
let alice = '';
let bob = '';

before(async () => {
  db = await import('../src/db');
  users = await import('../src/security/users');
  store = await import('../src/addresses/store');
  tracking = await import('../src/addresses/tracking');
  const keys = await import('../src/security/keys');
  keys.initKeys({ encryptionKey: 'tracking-test-key-'.repeat(3), sessionSecret: '', isDev: false, devKeyFile: '' });
  db.openDb(path.join(dataDir, 'config', 'homecard.db'));
  alice = users.insertUser({ username: 'alice', displayName: 'Alice', passwordHash: 'x', role: 'user', mustChangePassword: false }).id;
  bob = users.insertUser({ username: 'bob', displayName: 'Bob', passwordHash: 'x', role: 'user', mustChangePassword: false }).id;
});

after(() => {
  db?.closeDb();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('yearly Sent / Received tracking is encrypted at rest, isolated per user, and separated by year (#23)', () => {
  const a1 = store.createRecipient(alice, { name: 'Aunt Clara' });
  const a2 = store.createRecipient(alice, { name: 'Uncle Ben' });
  const h1 = store.createRecipient(alice, { name: 'The Shared Family' }, 'household');

  // Batch update in 2026
  const dto = tracking.updateAddressTrackingBatch(alice, 2026, [
    { recipientId: a1.id, sent: true },
    { recipientId: a2.id, sent: true, received: true },
    { recipientId: h1.id, sent: true },
  ]);
  assert.equal(dto.year, 2026);
  assert.deepEqual(dto.entries[a1.id], { sent: true, received: false });
  assert.deepEqual(dto.entries[a2.id], { sent: true, received: true });
  assert.deepEqual(dto.entries[h1.id], { sent: true, received: false });

  // Verify encrypted at rest: recipient UUIDs do not appear in plaintext in the tracking ciphertext
  db.getDb().exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const row = db.one<{ data_ciphertext: Uint8Array }>('SELECT data_ciphertext FROM address_tracking WHERE owner_id = ? AND year = 2026', alice)!;
  assert.ok(row);
  assert.equal(Buffer.from(row.data_ciphertext).includes(Buffer.from(a1.id)), false);

  // Separate year (2025) starts empty
  assert.deepEqual(tracking.getAddressTracking(alice, 2025).entries, {});

  // Bob sees shared household tracking, NOT Alice's personal tracking, and cannot mutate Alice's personal entries
  const bobView = tracking.getAddressTracking(bob, 2026);
  assert.equal(bobView.entries[a1.id], undefined);
  assert.deepEqual(bobView.entries[h1.id], { sent: true, received: false });

  tracking.updateAddressTrackingBatch(bob, 2026, [
    { recipientId: a1.id, sent: false, received: true },
    { recipientId: h1.id, received: true },
  ]);
  assert.deepEqual(tracking.getAddressTracking(alice, 2026, 'personal').entries[a1.id], { sent: true, received: false });
  assert.deepEqual(tracking.getAddressTracking(alice, 2026, 'household').entries[h1.id], { sent: true, received: true });

  // Clearing both flags prunes the entry
  const cleared = tracking.updateAddressTrackingBatch(alice, 2026, [{ recipientId: a1.id, sent: false }], 'personal');
  assert.equal(cleared.entries[a1.id], undefined);

  // Deleting Alice deletes her personal tracking rows but keeps household tracking
  users.deleteUserRow(alice);
  assert.equal(db.one('SELECT 1 FROM address_tracking WHERE owner_id = ?', alice), undefined);
  assert.deepEqual(tracking.getAddressTracking(bob, 2026, 'household').entries[h1.id], { sent: true, received: true });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { applyMailMergeToProject, createProject, hasMailMergeTokens, resolveTokens, type TextElement } from '@homecard/shared';
import { createRecipient, listAccessibleRecipients, listRecipients, moveRecipientScope } from '../src/addresses/store';
import { closeDb, openDb } from '../src/db';
import { initKeys } from '../src/security/keys';
import { insertUser } from '../src/security/users';

test('mail-merge tokens resolve salutations and recipient names cleanly', () => {
  const project = createProject({ occasionId: 'christmas', familyName: 'The Smiths', sizeId: '5x7' });
  assert.equal(hasMailMergeTokens(project), false);

  const el = project.surfaces[0].elements.find((e): e is TextElement => e.type === 'text')!;
  el.text = 'Dear {{salutation}}, from {{family}} to {{recipient_name}}!';
  assert.equal(hasMailMergeTokens(project), true);

  assert.equal(resolveTokens(el.text, project), 'Dear Friends, from The Smiths to The Rivera Family!');
  assert.equal(
    resolveTokens(el.text, project, { name: 'The Chen Family', salutation: 'Wei & Lin' }),
    'Dear Wei & Lin, from The Smiths to The Chen Family!',
  );

  const personalized = applyMailMergeToProject(project, { name: 'The Chen Family', salutation: 'Wei & Lin' });
  const pEl = personalized.surfaces[0].elements.find((e): e is TextElement => e.type === 'text')!;
  assert.equal(pEl.text, 'Dear Wei & Lin, from {{family}} to The Chen Family!');
  assert.equal(hasMailMergeTokens(personalized), false);
});

test('household shared address book is encrypted at rest, shared across users, and isolated from personal entries', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-household-'));
  const dbPath = path.join(dir, 'homecard.db');
  initKeys({
    encryptionKey: 'test-household-encryption-key-0123456789abcdef0123456789abcdef',
    sessionSecret: '',
    isDev: false,
    devKeyFile: path.join(dir, 'devkey'),
  });
  openDb(dbPath);
  try {
    const alice = insertUser({ username: 'alice', displayName: 'Alice', passwordHash: 'x', role: 'admin', mustChangePassword: false });
    const bob = insertUser({ username: 'bob', displayName: 'Bob', passwordHash: 'x', role: 'user', mustChangePassword: false });

    const priv = createRecipient(alice.id, { name: 'Alice Secret Friend', salutation: 'Sam', street1: '101 Private Ln' }, 'personal');
    const shared = createRecipient(alice.id, { name: 'Grandma Rose', salutation: 'Grandma', street1: '202 Maple Ave' }, 'household');

    // Bob sees Grandma Rose in household, never Alice's private friend
    assert.equal(listRecipients(bob.id, 'personal').length, 0);
    assert.deepEqual(listRecipients(bob.id, 'household').map((r) => r.id), [shared.id]);
    assert.deepEqual(listAccessibleRecipients(bob.id).map((r) => r.name), ['Grandma Rose']);
    assert.deepEqual(listAccessibleRecipients(alice.id).map((r) => r.name), ['Alice Secret Friend', 'Grandma Rose']);

    // Move Alice's private entry to household -> now Bob sees both
    const moved = moveRecipientScope(alice.id, priv.id, 'personal', 'household');
    assert.equal(moved.scope, 'household');
    assert.equal(listRecipients(alice.id, 'personal').length, 0);
    assert.equal(listRecipients(bob.id, 'household').length, 2);

    // No plaintext names or streets in the database file
    const raw = fs.readFileSync(dbPath, 'utf8');
    assert.ok(!raw.includes('Grandma Rose'));
    assert.ok(!raw.includes('202 Maple Ave'));
    assert.ok(!raw.includes('Alice Secret Friend'));
  } finally {
    closeDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

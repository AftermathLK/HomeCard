import { randomUUID } from 'node:crypto';
import {
  cleanGroups,
  MAX_RECIPIENT_GROUPS,
  MAX_RECIPIENTS,
  recipientKey,
  sanitizeRecipient,
  type AddressScope,
  type Recipient,
  type RecipientImportResult,
  type RecipientInput,
} from '@homecard/shared';
import { all, one, run, tx } from '../db';
import { open, seal } from '../security/keys';
import { httpError } from '../util/fsx';

/**
 * Each user's private address book (`recipients`) plus the optional shared household address book
 * (`shared_recipients`). Every entry is stored as one AES-256-GCM sealed JSON blob:
 *   - personal rows bind AAD to `recipient:<userId>:<id>` so a row copied to another user or to
 *     the household table won't decrypt;
 *   - household rows bind AAD to `recipient:household:<id>` so they stay encrypted at rest while
 *     readable by active household accounts.
 */

interface Row {
  id: string;
  data_iv: Uint8Array;
  data_ciphertext: Uint8Array;
  data_tag: Uint8Array;
  created_at: number;
  updated_at: number;
}

const personalAad = (userId: string, id: string) => `recipient:${userId}:${id}`;
const householdAad = (id: string) => `recipient:household:${id}`;
const aadFor = (userId: string, id: string, scope: AddressScope) => (scope === 'household' ? householdAad(id) : personalAad(userId, id));

export const ID_RE = /^[0-9a-f-]{36}$/;

export function parseScope(raw: unknown): AddressScope {
  return raw === 'household' ? 'household' : 'personal';
}

function decode(userId: string, r: Row, scope: AddressScope): Recipient | null {
  try {
    const input = sanitizeRecipient(JSON.parse(open({ iv: r.data_iv, ciphertext: r.data_ciphertext, tag: r.data_tag }, aadFor(userId, r.id, scope))));
    return input ? { ...input, id: r.id, scope, createdAt: r.created_at, updatedAt: r.updated_at } : null;
  } catch {
    // Wrong key (APP_ENCRYPTION_KEY changed) or a damaged row: leave it out rather than fail the list.
    return null;
  }
}

function insert(userId: string, input: RecipientInput, now: number, scope: AddressScope): string {
  const id = randomUUID();
  const s = seal(JSON.stringify(input), aadFor(userId, id, scope));
  if (scope === 'household') {
    run(
      'INSERT INTO shared_recipients(id, created_by, data_iv, data_ciphertext, data_tag, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
      id,
      userId,
      s.iv,
      s.ciphertext,
      s.tag,
      now,
      now,
    );
  } else {
    run(
      'INSERT INTO recipients(id, user_id, data_iv, data_ciphertext, data_tag, created_at, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)',
      id,
      userId,
      s.iv,
      s.ciphertext,
      s.tag,
      now,
      now,
    );
  }
  return id;
}

const byName = (a: Recipient, b: Recipient) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

export function listRecipients(userId: string, scope: AddressScope = 'personal'): Recipient[] {
  const rows =
    scope === 'household'
      ? all<Row>('SELECT id, data_iv, data_ciphertext, data_tag, created_at, updated_at FROM shared_recipients')
      : all<Row>('SELECT id, data_iv, data_ciphertext, data_tag, created_at, updated_at FROM recipients WHERE user_id = ?', userId);
  return rows.map((r) => decode(userId, r, scope)).filter((r): r is Recipient => !!r).sort(byName);
}

/** Combined list of a user's personal entries + household shared entries (for mail-merge & envelopes). */
export function listAccessibleRecipients(userId: string): Recipient[] {
  return [...listRecipients(userId, 'personal'), ...listRecipients(userId, 'household')].sort(byName);
}

export function countRecipients(userId: string, scope: AddressScope = 'personal'): number {
  const r =
    scope === 'household'
      ? one<{ n: number }>('SELECT COUNT(*) AS n FROM shared_recipients')
      : one<{ n: number }>('SELECT COUNT(*) AS n FROM recipients WHERE user_id = ?', userId);
  return r?.n ?? 0;
}

export function getRecipient(userId: string, id: string, scope: AddressScope = 'personal'): Recipient | null {
  if (!ID_RE.test(id)) return null;
  const r =
    scope === 'household'
      ? one<Row>('SELECT id, data_iv, data_ciphertext, data_tag, created_at, updated_at FROM shared_recipients WHERE id = ?', id)
      : one<Row>('SELECT id, data_iv, data_ciphertext, data_tag, created_at, updated_at FROM recipients WHERE id = ? AND user_id = ?', id, userId);
  return r ? decode(userId, r, scope) : null;
}

export function createRecipient(userId: string, body: unknown, scope: AddressScope = 'personal'): Recipient {
  const input = sanitizeRecipient(body);
  if (!input) throw httpError(400, 'A name is required');
  return tx(() => {
    if (countRecipients(userId, scope) >= MAX_RECIPIENTS) throw httpError(409, `The address book is full (${MAX_RECIPIENTS} entries)`);
    const id = insert(userId, input, Date.now(), scope);
    return getRecipient(userId, id, scope)!;
  });
}

export function updateRecipient(userId: string, id: string, body: unknown, scope: AddressScope = 'personal'): Recipient {
  const input = sanitizeRecipient(body);
  if (!input) throw httpError(400, 'A name is required');
  const before = getRecipient(userId, id, scope);
  if (!before) throw httpError(404, 'Not found');
  const s = seal(JSON.stringify(input), aadFor(userId, id, scope));
  if (scope === 'household') {
    run(
      'UPDATE shared_recipients SET data_iv = ?, data_ciphertext = ?, data_tag = ?, updated_at = ? WHERE id = ?',
      s.iv,
      s.ciphertext,
      s.tag,
      Date.now(),
      id,
    );
  } else {
    run(
      'UPDATE recipients SET data_iv = ?, data_ciphertext = ?, data_tag = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      s.iv,
      s.ciphertext,
      s.tag,
      Date.now(),
      id,
      userId,
    );
  }
  return getRecipient(userId, id, scope)!;
}

/** Move an entry between Personal and Household, re-sealing it under the target scope's AAD. */
export function moveRecipientScope(userId: string, id: string, fromScope: AddressScope, toScope: AddressScope): Recipient {
  if (fromScope === toScope) {
    const existing = getRecipient(userId, id, fromScope);
    if (!existing) throw httpError(404, 'Not found');
    return existing;
  }
  return tx(() => {
    const existing = getRecipient(userId, id, fromScope);
    if (!existing) throw httpError(404, 'Not found');
    if (countRecipients(userId, toScope) >= MAX_RECIPIENTS) {
      throw httpError(409, `The ${toScope} address book is full (${MAX_RECIPIENTS} entries)`);
    }
    const { id: _id, scope: _s, createdAt: _c, updatedAt: _u, ...fields } = existing;
    const newId = insert(userId, fields, Date.now(), toScope);
    if (fromScope === 'household') {
      run('DELETE FROM shared_recipients WHERE id = ?', id);
    } else {
      run('DELETE FROM recipients WHERE id = ? AND user_id = ?', id, userId);
    }
    return getRecipient(userId, newId, toScope)!;
  });
}

/** Delete entries in the chosen scope; ids that aren't in that scope are ignored. Returns how many went. */
export function deleteRecipients(userId: string, ids: unknown, scope: AddressScope = 'personal'): number {
  if (!Array.isArray(ids)) throw httpError(400, 'ids must be a list');
  const valid = [...new Set(ids.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, MAX_RECIPIENTS);
  if (!valid.length) return 0;
  return tx(() => {
    let n = 0;
    for (const id of valid) {
      n += Number(
        scope === 'household'
          ? run('DELETE FROM shared_recipients WHERE id = ?', id).changes
          : run('DELETE FROM recipients WHERE id = ? AND user_id = ?', id, userId).changes,
      );
    }
    return n;
  });
}

/** Add many entries at once, skipping ones the address book (or the file) already has. */
export function importRecipients(userId: string, list: unknown, scope: AddressScope = 'personal'): RecipientImportResult {
  if (!Array.isArray(list)) throw httpError(400, 'recipients must be a list');
  if (list.length > MAX_RECIPIENTS) throw httpError(413, `At most ${MAX_RECIPIENTS} entries per import`);
  return tx(() => {
    const seen = new Set(listRecipients(userId, scope).map(recipientKey));
    let room = MAX_RECIPIENTS - countRecipients(userId, scope);
    const out: RecipientImportResult = { added: 0, duplicates: 0, invalid: 0, overLimit: 0, total: 0 };
    const now = Date.now();
    for (const raw of list) {
      const input = sanitizeRecipient(raw);
      if (!input) {
        out.invalid++;
        continue;
      }
      const key = recipientKey(input);
      if (seen.has(key)) {
        out.duplicates++;
        continue;
      }
      if (room <= 0) {
        out.overLimit++;
        continue;
      }
      seen.add(key);
      insert(userId, input, now, scope);
      room--;
      out.added++;
    }
    out.total = countRecipients(userId, scope);
    return out;
  });
}

/**
 * Add a group to (or take one off) several entries at once. Returns how many changed.
 * Group names compare without case, like everywhere else in the address book.
 */
export function regroupRecipients(userId: string, ids: unknown, add: unknown, remove: unknown, scope: AddressScope = 'personal'): number {
  if (!Array.isArray(ids)) throw httpError(400, 'ids must be a list');
  const addGroup = typeof add === 'string' ? cleanGroups([add])[0] : undefined;
  const removeGroup = typeof remove === 'string' ? remove.trim().toLowerCase() : '';
  if (!addGroup && !removeGroup) throw httpError(400, 'Name a group to add or remove');
  const valid = [...new Set(ids.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, MAX_RECIPIENTS);
  return tx(() => {
    let n = 0;
    for (const id of valid) {
      const r = getRecipient(userId, id, scope);
      if (!r) continue;
      let groups = removeGroup ? r.groups.filter((g) => g.toLowerCase() !== removeGroup) : [...r.groups];
      if (addGroup && !groups.some((g) => g.toLowerCase() === addGroup.toLowerCase())) groups = [...groups, addGroup];
      if (groups.length === r.groups.length && groups.every((g, i) => g === r.groups[i])) continue;
      if (groups.length > MAX_RECIPIENT_GROUPS) continue;
      const { id: _id, scope: _s, createdAt: _c, updatedAt: _u, ...fields } = r;
      const s = seal(JSON.stringify({ ...fields, groups }), aadFor(userId, id, scope));
      if (scope === 'household') {
        run('UPDATE shared_recipients SET data_iv = ?, data_ciphertext = ?, data_tag = ?, updated_at = ? WHERE id = ?', s.iv, s.ciphertext, s.tag, Date.now(), id);
      } else {
        run('UPDATE recipients SET data_iv = ?, data_ciphertext = ?, data_tag = ?, updated_at = ? WHERE id = ? AND user_id = ?', s.iv, s.ciphertext, s.tag, Date.now(), id, userId);
      }
      n++;
    }
    return n;
  });
}

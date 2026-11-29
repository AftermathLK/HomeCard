import { randomUUID } from 'node:crypto';
import { cleanGroups, MAX_RECIPIENT_GROUPS, MAX_RECIPIENTS, recipientKey, sanitizeRecipient, type Recipient, type RecipientImportResult, type RecipientInput } from '@homecard/shared';
import { all, one, run, tx } from '../db';
import { open, seal } from '../security/keys';
import { httpError } from '../util/fsx';

/**
 * Each user's address book. Names and addresses are other people's personal details, so every
 * entry is stored as one AES-256-GCM sealed JSON blob; the owner's id and the entry id are the
 * AAD, so a row copied to another user or another entry won't decrypt. Rows go with the user
 * (ON DELETE CASCADE) and secure_delete overwrites them on disk.
 */

interface Row {
  id: string;
  data_iv: Uint8Array;
  data_ciphertext: Uint8Array;
  data_tag: Uint8Array;
  created_at: number;
  updated_at: number;
}

const aad = (userId: string, id: string) => `recipient:${userId}:${id}`;
export const ID_RE = /^[0-9a-f-]{36}$/;

function decode(userId: string, r: Row): Recipient | null {
  try {
    const input = sanitizeRecipient(JSON.parse(open({ iv: r.data_iv, ciphertext: r.data_ciphertext, tag: r.data_tag }, aad(userId, r.id))));
    return input ? { ...input, id: r.id, createdAt: r.created_at, updatedAt: r.updated_at } : null;
  } catch {
    // Wrong key (APP_ENCRYPTION_KEY changed) or a damaged row: leave it out rather than fail the list.
    return null;
  }
}

function insert(userId: string, input: RecipientInput, now: number): string {
  const id = randomUUID();
  const s = seal(JSON.stringify(input), aad(userId, id));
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
  return id;
}

const byName = (a: Recipient, b: Recipient) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });

export function listRecipients(userId: string): Recipient[] {
  const rows = all<Row>('SELECT * FROM recipients WHERE user_id = ?', userId);
  return rows.map((r) => decode(userId, r)).filter((r): r is Recipient => !!r).sort(byName);
}

export function countRecipients(userId: string): number {
  return one<{ n: number }>('SELECT COUNT(*) AS n FROM recipients WHERE user_id = ?', userId)?.n ?? 0;
}

export function getRecipient(userId: string, id: string): Recipient | null {
  if (!ID_RE.test(id)) return null;
  const r = one<Row>('SELECT * FROM recipients WHERE id = ? AND user_id = ?', id, userId);
  return r ? decode(userId, r) : null;
}

export function createRecipient(userId: string, body: unknown): Recipient {
  const input = sanitizeRecipient(body);
  if (!input) throw httpError(400, 'A name is required');
  return tx(() => {
    if (countRecipients(userId) >= MAX_RECIPIENTS) throw httpError(409, `The address book is full (${MAX_RECIPIENTS} entries)`);
    const id = insert(userId, input, Date.now());
    return getRecipient(userId, id)!;
  });
}

export function updateRecipient(userId: string, id: string, body: unknown): Recipient {
  const input = sanitizeRecipient(body);
  if (!input) throw httpError(400, 'A name is required');
  const before = getRecipient(userId, id);
  if (!before) throw httpError(404, 'Not found');
  const s = seal(JSON.stringify(input), aad(userId, id));
  run(
    'UPDATE recipients SET data_iv = ?, data_ciphertext = ?, data_tag = ?, updated_at = ? WHERE id = ? AND user_id = ?',
    s.iv,
    s.ciphertext,
    s.tag,
    Date.now(),
    id,
    userId,
  );
  return getRecipient(userId, id)!;
}

/** Delete some of the user's entries; ids that aren't theirs are ignored. Returns how many went. */
export function deleteRecipients(userId: string, ids: unknown): number {
  if (!Array.isArray(ids)) throw httpError(400, 'ids must be a list');
  const valid = [...new Set(ids.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, MAX_RECIPIENTS);
  if (!valid.length) return 0;
  return tx(() => {
    let n = 0;
    for (const id of valid) n += Number(run('DELETE FROM recipients WHERE id = ? AND user_id = ?', id, userId).changes);
    return n;
  });
}

/** Add many entries at once, skipping ones the address book (or the file) already has. */
export function importRecipients(userId: string, list: unknown): RecipientImportResult {
  if (!Array.isArray(list)) throw httpError(400, 'recipients must be a list');
  if (list.length > MAX_RECIPIENTS) throw httpError(413, `At most ${MAX_RECIPIENTS} entries per import`);
  return tx(() => {
    const seen = new Set(listRecipients(userId).map(recipientKey));
    let room = MAX_RECIPIENTS - countRecipients(userId);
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
      insert(userId, input, now);
      room--;
      out.added++;
    }
    out.total = countRecipients(userId);
    return out;
  });
}

/**
 * Add a group to (or take one off) several entries at once. Returns how many changed.
 * Group names compare without case, like everywhere else in the address book.
 */
export function regroupRecipients(userId: string, ids: unknown, add: unknown, remove: unknown): number {
  if (!Array.isArray(ids)) throw httpError(400, 'ids must be a list');
  const addGroup = typeof add === 'string' ? cleanGroups([add])[0] : undefined;
  const removeGroup = typeof remove === 'string' ? remove.trim().toLowerCase() : '';
  if (!addGroup && !removeGroup) throw httpError(400, 'Name a group to add or remove');
  const valid = [...new Set(ids.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)))].slice(0, MAX_RECIPIENTS);
  return tx(() => {
    let n = 0;
    for (const id of valid) {
      const r = getRecipient(userId, id);
      if (!r) continue;
      let groups = removeGroup ? r.groups.filter((g) => g.toLowerCase() !== removeGroup) : [...r.groups];
      if (addGroup && !groups.some((g) => g.toLowerCase() === addGroup.toLowerCase())) groups = [...groups, addGroup];
      if (groups.length === r.groups.length && groups.every((g, i) => g === r.groups[i])) continue;
      if (groups.length > MAX_RECIPIENT_GROUPS) continue;
      const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = r;
      const s = seal(JSON.stringify({ ...fields, groups }), aad(userId, id));
      run('UPDATE recipients SET data_iv = ?, data_ciphertext = ?, data_tag = ?, updated_at = ? WHERE id = ? AND user_id = ?', s.iv, s.ciphertext, s.tag, Date.now(), id, userId);
      n++;
    }
    return n;
  });
}

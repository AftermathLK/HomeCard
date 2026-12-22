import {
  cleanTrackingYear,
  MAX_RECIPIENTS,
  type AddressScope,
  type AddressTrackingDto,
  type AddressTrackingUpdate,
  type AddressYearStatus,
} from '@homecard/shared';
import { all, one, run, tx } from '../db';
import { open, seal } from '../security/keys';
import { httpError } from '../util/fsx';
import { ID_RE } from './store';

/**
 * Per-year Sent / Received checkbox state for the address book (#23).
 * Stored encrypted at rest using AES-256-GCM bound to (owner_id, year), where:
 *  - owner_id = <userId> for personal recipients (deleted when the user is deleted)
 *  - owner_id = 'household' for shared household recipients
 */

const HOUSEHOLD_OWNER = 'household';

interface TrackingRow {
  data_iv: Uint8Array;
  data_ciphertext: Uint8Array;
  data_tag: Uint8Array;
}

const aadFor = (ownerId: string, year: number) => `address-tracking:${ownerId}:${year}`;

function sanitizeMap(raw: unknown): Record<string, AddressYearStatus> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, AddressYearStatus> = {};
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!ID_RE.test(id) || !val || typeof val !== 'object') continue;
    const v = val as Record<string, unknown>;
    const sent = v.sent === true;
    const received = v.received === true;
    if (sent || received) out[id] = { sent, received };
  }
  return out;
}

function readYearMap(ownerId: string, year: number): Record<string, AddressYearStatus> {
  const r = one<TrackingRow>(
    'SELECT data_iv, data_ciphertext, data_tag FROM address_tracking WHERE owner_id = ? AND year = ?',
    ownerId,
    year,
  );
  if (!r) return {};
  try {
    return sanitizeMap(JSON.parse(open({ iv: r.data_iv, ciphertext: r.data_ciphertext, tag: r.data_tag }, aadFor(ownerId, year))));
  } catch {
    return {};
  }
}

function writeYearMap(ownerId: string, year: number, map: Record<string, AddressYearStatus>) {
  const clean = sanitizeMap(map);
  if (Object.keys(clean).length === 0) {
    run('DELETE FROM address_tracking WHERE owner_id = ? AND year = ?', ownerId, year);
    return;
  }
  const s = seal(JSON.stringify(clean), aadFor(ownerId, year));
  run(
    `INSERT INTO address_tracking(owner_id, year, data_iv, data_ciphertext, data_tag, updated_at)
     VALUES(?, ?, ?, ?, ?, ?)
     ON CONFLICT(owner_id, year) DO UPDATE SET
       data_iv = excluded.data_iv,
       data_ciphertext = excluded.data_ciphertext,
       data_tag = excluded.data_tag,
       updated_at = excluded.updated_at`,
    ownerId,
    year,
    s.iv,
    s.ciphertext,
    s.tag,
    Date.now(),
  );
}

function personalIds(userId: string): Set<string> {
  return new Set(all<{ id: string }>('SELECT id FROM recipients WHERE user_id = ?', userId).map((r) => r.id));
}

function householdIds(): Set<string> {
  return new Set(all<{ id: string }>('SELECT id FROM shared_recipients').map((r) => r.id));
}

function filterToExisting(map: Record<string, AddressYearStatus>, validIds: Set<string>): Record<string, AddressYearStatus> {
  const out: Record<string, AddressYearStatus> = {};
  for (const [id, st] of Object.entries(map)) {
    if (validIds.has(id) && (st.sent || st.received)) out[id] = st;
  }
  return out;
}

export function getAddressTracking(userId: string, rawYear: unknown, scope: AddressScope | 'all' = 'all'): AddressTrackingDto {
  const year = cleanTrackingYear(rawYear);
  if (scope === 'personal') {
    return { year, entries: filterToExisting(readYearMap(userId, year), personalIds(userId)) };
  }
  if (scope === 'household') {
    return { year, entries: filterToExisting(readYearMap(HOUSEHOLD_OWNER, year), householdIds()) };
  }
  return {
    year,
    entries: {
      ...filterToExisting(readYearMap(HOUSEHOLD_OWNER, year), householdIds()),
      ...filterToExisting(readYearMap(userId, year), personalIds(userId)),
    },
  };
}

export function updateAddressTrackingBatch(
  userId: string,
  rawYear: unknown,
  rawUpdates: unknown,
  scope: AddressScope | 'all' = 'all',
): AddressTrackingDto {
  const year = cleanTrackingYear(rawYear);
  if (!Array.isArray(rawUpdates)) throw httpError(400, 'updates must be a list');
  if (rawUpdates.length > MAX_RECIPIENTS) throw httpError(413, `At most ${MAX_RECIPIENTS} updates per batch`);

  const updates: AddressTrackingUpdate[] = [];
  for (const item of rawUpdates) {
    if (!item || typeof item !== 'object') continue;
    const u = item as Record<string, unknown>;
    if (typeof u.recipientId !== 'string' || !ID_RE.test(u.recipientId)) continue;
    const sent = typeof u.sent === 'boolean' ? u.sent : undefined;
    const received = typeof u.received === 'boolean' ? u.received : undefined;
    if (sent === undefined && received === undefined) continue;
    updates.push({ recipientId: u.recipientId, sent, received });
  }

  return tx(() => {
    const pIds = personalIds(userId);
    const hIds = householdIds();
    let pMap: Record<string, AddressYearStatus> | null = null;
    let hMap: Record<string, AddressYearStatus> | null = null;
    let pDirty = false;
    let hDirty = false;

    for (const u of updates) {
      if (pIds.has(u.recipientId)) {
        if (!pMap) pMap = filterToExisting(readYearMap(userId, year), pIds);
        const cur = pMap[u.recipientId] ?? { sent: false, received: false };
        const next: AddressYearStatus = {
          sent: u.sent !== undefined ? u.sent : cur.sent,
          received: u.received !== undefined ? u.received : cur.received,
        };
        if (next.sent || next.received) pMap[u.recipientId] = next;
        else delete pMap[u.recipientId];
        pDirty = true;
      } else if (hIds.has(u.recipientId)) {
        if (!hMap) hMap = filterToExisting(readYearMap(HOUSEHOLD_OWNER, year), hIds);
        const cur = hMap[u.recipientId] ?? { sent: false, received: false };
        const next: AddressYearStatus = {
          sent: u.sent !== undefined ? u.sent : cur.sent,
          received: u.received !== undefined ? u.received : cur.received,
        };
        if (next.sent || next.received) hMap[u.recipientId] = next;
        else delete hMap[u.recipientId];
        hDirty = true;
      }
      // Recipient IDs belonging to another user are silently ignored (no IDOR).
    }

    if (pDirty && pMap) writeYearMap(userId, year, pMap);
    if (hDirty && hMap) writeYearMap(HOUSEHOLD_OWNER, year, hMap);

    return getAddressTracking(userId, year, scope);
  });
}

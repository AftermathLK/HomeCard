import { sanitizeMailingOptions, sanitizeSender, type AddressFields, type LengthUnit, type MailingOptions } from '@homecard/shared';
import { one, run } from '../db';
import { open, seal } from '../security/keys';
import { findUserById, parsePrefs } from '../security/users';

/**
 * Each user's return address and their last envelope / label settings: one AES-256-GCM sealed
 * JSON blob per user (the user id is the AAD), deleted with the account.
 */

export interface StoredAddressSettings {
  sender: AddressFields;
  /** Null until the person first prints or changes a setting (the browser then picks defaults for their units). */
  options: MailingOptions | null;
}

interface Row {
  data_iv: Uint8Array;
  data_ciphertext: Uint8Array;
  data_tag: Uint8Array;
}

const aad = (userId: string) => `address-settings:${userId}`;

export function unitsOf(userId: string): LengthUnit {
  const row = findUserById(userId);
  return (row ? parsePrefs(row.prefs).units : undefined) ?? 'in';
}

export function getAddressSettings(userId: string): StoredAddressSettings {
  const r = one<Row>('SELECT data_iv, data_ciphertext, data_tag FROM address_settings WHERE user_id = ?', userId);
  if (r) {
    try {
      const data = JSON.parse(open({ iv: r.data_iv, ciphertext: r.data_ciphertext, tag: r.data_tag }, aad(userId)));
      return { sender: sanitizeSender(data?.sender), options: data?.options ? sanitizeMailingOptions(data.options, unitsOf(userId)) : null };
    } catch {
      /* wrong key or a damaged row: start over */
    }
  }
  return { sender: sanitizeSender(null), options: null };
}

/** Save what the client sent; fields it left out keep their saved value. */
export function saveAddressSettings(userId: string, body: unknown): StoredAddressSettings {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const cur = getAddressSettings(userId);
  const next: StoredAddressSettings = {
    sender: 'sender' in b ? sanitizeSender(b.sender) : cur.sender,
    options: 'options' in b && b.options ? sanitizeMailingOptions(b.options, unitsOf(userId)) : cur.options,
  };
  const s = seal(JSON.stringify(next), aad(userId));
  run(
    `INSERT INTO address_settings(user_id, data_iv, data_ciphertext, data_tag, updated_at) VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data_iv = excluded.data_iv, data_ciphertext = excluded.data_ciphertext, data_tag = excluded.data_tag, updated_at = excluded.updated_at`,
    userId,
    s.iv,
    s.ciphertext,
    s.tag,
    Date.now(),
  );
  return next;
}

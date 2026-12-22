import { guardCell, toCsv, unguardCell } from './csv';

/**
 * The recipient address book: the people and households a user sends cards to. Each user has
 * their own private list (encrypted at rest on the server, deleted with the account).
 */

export type RecipientField =
  | 'name'
  | 'salutation'
  | 'street1'
  | 'street2'
  | 'city'
  | 'region'
  | 'postcode'
  | 'country'
  | 'groups'
  | 'notes';

export interface RecipientInput {
  /** The addressee line on the envelope: "The Rivera Family", "Mr. and Mrs. T. Rivera". Required. */
  name: string;
  /** How the card greets them: "Maria and Tom". */
  salutation: string;
  street1: string;
  street2: string;
  city: string;
  /** State, province or county. */
  region: string;
  postcode: string;
  country: string;
  /** The user's own lists: "Family", "Work", "Christmas". */
  groups: string[];
  notes: string;
}

export type AddressScope = 'personal' | 'household';

export interface Recipient extends RecipientInput {
  id: string;
  scope?: AddressScope;
  createdAt: number;
  updatedAt: number;
}

export interface AddressBookDto {
  scope?: AddressScope;
  recipients: Recipient[];
  /** The most entries one address book can hold. */
  max: number;
}

export interface AddressYearStatus {
  sent: boolean;
  received: boolean;
}

export interface AddressTrackingDto {
  year: number;
  /** Keyed by recipientId; entries with both flags false may be omitted. */
  entries: Record<string, AddressYearStatus>;
}

export interface AddressTrackingUpdate {
  recipientId: string;
  sent?: boolean;
  received?: boolean;
}

export type TrackingFilter = 'all' | 'not-sent' | 'received';

/** Clamps a user-supplied tracking year to a sensible calendar year (2000–2100). */
export function cleanTrackingYear(raw: unknown, fallback = new Date().getFullYear()): number {
  const n = Math.trunc(Number(raw));
  return Number.isFinite(n) && n >= 2000 && n <= 2100 ? n : fallback;
}

export interface RecipientImportResult {
  added: number;
  /** Already in the address book, or in the file twice. */
  duplicates: number;
  /** No name after clean-up. */
  invalid: number;
  /** Left out because the address book reached its limit. */
  overLimit: number;
  /** Entries in the address book afterwards. */
  total: number;
}

export interface RecipientFieldInfo {
  key: RecipientField;
  label: string;
  max: number;
  hint?: string;
}

/** Fields in the order the editor, the import step and the CSV export show them. */
export const RECIPIENT_FIELDS: RecipientFieldInfo[] = [
  { key: 'name', label: 'Name on envelope', max: 120, hint: 'The Rivera Family' },
  { key: 'salutation', label: 'Greeting name', max: 120, hint: 'Maria and Tom' },
  { key: 'street1', label: 'Address line 1', max: 120 },
  { key: 'street2', label: 'Address line 2', max: 120, hint: 'Apartment, suite, unit' },
  { key: 'city', label: 'City', max: 80 },
  { key: 'region', label: 'State / region', max: 80 },
  { key: 'postcode', label: 'Postal code', max: 20 },
  { key: 'country', label: 'Country', max: 80 },
  { key: 'groups', label: 'Groups', max: 40, hint: 'Family; Work' },
  { key: 'notes', label: 'Notes', max: 1000 },
];

export const MAX_RECIPIENTS = 5000;
export const MAX_RECIPIENT_GROUPS = 20;

const FIELD = new Map(RECIPIENT_FIELDS.map((f) => [f.key, f]));
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

function line(v: unknown, max: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).trim().replace(/\s*[\r\n]+\s*/g, ', ').replace(CONTROL, '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

function block(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  return v.replace(/\r\n?/g, '\n').replace(CONTROL, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max).trim();
}

/** Group names from a list or from text such as "Family; Work" (also , | and Google's :::). */
export function cleanGroups(v: unknown): string[] {
  const parts = Array.isArray(v) ? v.flatMap((x) => (typeof x === 'string' ? splitGroups(x) : [])) : typeof v === 'string' ? splitGroups(v) : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const g = line(p, FIELD.get('groups')!.max);
    if (!g || seen.has(g.toLowerCase())) continue;
    seen.add(g.toLowerCase());
    out.push(g);
    if (out.length >= MAX_RECIPIENT_GROUPS) break;
  }
  return out;
}

function splitGroups(s: string): string[] {
  return s.split(/\s*(?::::|[;,|\n])\s*/);
}

/** A recipient from a client, cleaned up. Null when it has no name. */
export function sanitizeRecipient(input: unknown): RecipientInput | null {
  if (!input || typeof input !== 'object') return null;
  const r = input as Record<string, unknown>;
  const f = (k: RecipientField) => line(r[k], FIELD.get(k)!.max);
  const out: RecipientInput = {
    name: f('name'),
    salutation: f('salutation'),
    street1: f('street1'),
    street2: f('street2'),
    city: f('city'),
    region: f('region'),
    postcode: f('postcode'),
    country: f('country'),
    groups: cleanGroups(r.groups),
    notes: block(r.notes, FIELD.get('notes')!.max),
  };
  return out.name ? out : null;
}

function norm(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Two entries with the same name, first address line and postal code count as the same. */
export function recipientKey(r: Pick<RecipientInput, 'name' | 'street1' | 'postcode'>): string {
  return `${norm(r.name)}|${norm(r.street1)}|${norm(r.postcode)}`;
}

// ---------------------------------------------------------------- Countries and address order

/** The postal address fields (a recipient, or the sender's own return address). */
export type AddressFields = Pick<RecipientInput, 'name' | 'street1' | 'street2' | 'city' | 'region' | 'postcode' | 'country'>;

/**
 * How the town line is written:
 * - us: "Springfield, IL 62701"
 * - spaced: "Toronto ON M5V 2T6" (Canada, Australia, New Zealand)
 * - eu: "10115 Berlin" (the region is not part of the address)
 * - eu-region: "00144 Roma RM" (Italy, Spain, Mexico)
 * - uk: town, county and postcode each on their own line (UK, Ireland)
 */
type PlaceStyle = 'us' | 'spaced' | 'eu' | 'eu-region' | 'uk';

const COUNTRY_TABLE: Array<[code: string, style: PlaceStyle, ...names: string[]]> = [
  ['US', 'us', 'us', 'usa', 'united states', 'united states of america', 'america'],
  ['CA', 'spaced', 'ca', 'canada'],
  ['AU', 'spaced', 'au', 'australia'],
  ['NZ', 'spaced', 'nz', 'new zealand', 'aotearoa'],
  ['GB', 'uk', 'uk', 'gb', 'united kingdom', 'great britain', 'britain', 'england', 'scotland', 'wales', 'northern ireland'],
  ['IE', 'uk', 'ie', 'ireland', 'eire', 'republic of ireland'],
  ['DE', 'eu', 'de', 'germany', 'deutschland'],
  ['AT', 'eu', 'at', 'austria', 'osterreich'],
  ['CH', 'eu', 'ch', 'switzerland', 'schweiz', 'suisse', 'svizzera'],
  ['FR', 'eu', 'fr', 'france'],
  ['BE', 'eu', 'be', 'belgium', 'belgie', 'belgique'],
  ['NL', 'eu', 'nl', 'netherlands', 'the netherlands', 'nederland', 'holland'],
  ['LU', 'eu', 'lu', 'luxembourg'],
  ['DK', 'eu', 'dk', 'denmark', 'danmark'],
  ['NO', 'eu', 'no', 'norway', 'norge'],
  ['SE', 'eu', 'se', 'sweden', 'sverige'],
  ['FI', 'eu', 'fi', 'finland', 'suomi'],
  ['IS', 'eu', 'is', 'iceland', 'island'],
  ['PL', 'eu', 'pl', 'poland', 'polska'],
  ['CZ', 'eu', 'cz', 'czech republic', 'czechia', 'cesko', 'ceska republika'],
  ['SK', 'eu', 'sk', 'slovakia', 'slovensko'],
  ['PT', 'eu', 'pt', 'portugal'],
  ['GR', 'eu', 'gr', 'greece', 'hellas', 'ellada'],
  ['IT', 'eu-region', 'it', 'italy', 'italia'],
  ['ES', 'eu-region', 'es', 'spain', 'espana'],
  ['MX', 'eu-region', 'mx', 'mexico'],
];

const COUNTRIES = new Map<string, { code: string; style: PlaceStyle }>();
for (const [code, style, ...names] of COUNTRY_TABLE) for (const n of names) COUNTRIES.set(norm(n), { code, style });

function countryOf(name: string) {
  const key = norm(name);
  return key ? (COUNTRIES.get(key) ?? null) : null;
}

/** Whether two country fields mean the same country ("USA" and "United States" do). */
export function sameCountry(a: string, b: string): boolean {
  const [x, y] = [countryOf(a), countryOf(b)];
  if (x && y) return x.code === y.code;
  return norm(a) === norm(b);
}

function placeLines(r: AddressFields, style: PlaceStyle): string[] {
  const join = (parts: string[], sep = ' ') => parts.filter((s) => s.trim() !== '').join(sep);
  switch (style) {
    case 'spaced':
      return [join([r.city, r.region, r.postcode])];
    case 'eu':
      return [join([r.postcode, r.city])];
    case 'eu-region':
      return [join([r.postcode, r.city, r.region])];
    case 'uk':
      return [r.city, r.region, r.postcode];
    default:
      return [join([r.city, join([r.region, r.postcode])], ', ')];
  }
}

const filled = (lines: string[]) => lines.filter((s) => s.trim() !== '');

/** The address as lines for the address book list: in the order its country writes them. */
export function formatAddressLines(r: AddressFields): string[] {
  return filled([r.name, r.street1, r.street2, ...placeLines(r, countryOf(r.country)?.style ?? 'us'), r.country]);
}

/**
 * The address as it goes on an envelope or label, sent from `homeCountry`: the town line in the
 * order the destination writes it, and the country in capitals on the last line only when the
 * card goes abroad.
 */
export function mailingAddressLines(r: AddressFields, homeCountry = ''): string[] {
  const abroad = r.country.trim() !== '' && !sameCountry(r.country, homeCountry);
  const style = (r.country.trim() ? countryOf(r.country)?.style : countryOf(homeCountry)?.style) ?? 'us';
  return filled([r.name, r.street1, r.street2, ...placeLines(r, style), abroad ? r.country.toLocaleUpperCase() : '']);
}

/** Enough of an address to post a card to: a street line and a town or postal code. */
export function hasMailingAddress(r: AddressFields): boolean {
  return r.street1.trim() !== '' && (r.city.trim() !== '' || r.postcode.trim() !== '');
}

/** The sender's own return address, cleaned up (every field may be empty). */
export function sanitizeSender(input: unknown): AddressFields {
  const r = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const f = (k: RecipientField) => line(r[k], FIELD.get(k)!.max);
  return { name: f('name'), street1: f('street1'), street2: f('street2'), city: f('city'), region: f('region'), postcode: f('postcode'), country: f('country') };
}

/** Case- and accent-insensitive search over every field. */
export function recipientMatches(r: RecipientInput, query: string): boolean {
  const q = norm(query);
  if (!q) return true;
  const hay = norm([r.name, r.salutation, r.street1, r.street2, r.city, r.region, r.postcode, r.country, r.groups.join(' '), r.notes].join(' '));
  return hay.includes(q);
}

// ---------------------------------------------------------------- CSV export

export const RECIPIENT_CSV_HEADERS = RECIPIENT_FIELDS.map((f) => f.label);

export function recipientsToCsv(list: RecipientInput[]): string {
  const rows = list.map((r) =>
    RECIPIENT_FIELDS.map((f) => guardCell(f.key === 'groups' ? r.groups.join('; ') : (r[f.key] as string))),
  );
  // The byte order mark makes Excel open the file as UTF-8.
  return `﻿${toCsv([RECIPIENT_CSV_HEADERS, ...rows])}\r\n`;
}

// ---------------------------------------------------------------- CSV import

/** For each field, the CSV columns (by index) that fill it, joined in this order. */
export type ImportMapping = Partial<Record<RecipientField, number[]>>;

const header = (h: string) =>
  h
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

type AddressField = 'street1' | 'street2' | 'city' | 'region' | 'postcode' | 'country';

const ADDRESS_WORDS: Record<AddressField, string[]> = {
  street1: ['street', 'street 1', 'street1', 'address', 'address 1', 'address1', 'address line 1', 'addressline1', 'line 1', 'street address', 'street address 1', 'mailing address', 'postal address', 'strasse', 'straße', 'adresse'],
  street2: ['street 2', 'street2', 'address 2', 'address2', 'address line 2', 'addressline2', 'line 2', 'street address 2', 'extended address', 'apt', 'apartment', 'suite', 'unit', 'apt suite', 'apartment suite unit'],
  city: ['city', 'town', 'city town', 'town city', 'locality', 'suburb', 'ort', 'stadt', 'ville'],
  region: ['state', 'province', 'region', 'county', 'state province', 'state region', 'state province region', 'prefecture', 'bundesland'],
  postcode: ['zip', 'zip code', 'zipcode', 'postal code', 'postalcode', 'postcode', 'post code', 'zip postal code', 'postal zip code', 'plz', 'code postal'],
  country: ['country', 'country region', 'nation', 'land', 'pays'],
};

/** Prefixes that contacts apps put in front of address columns, best first. */
const ADDRESS_PREFIXES = ['', 'mailing', 'home', 'address 1', 'personal', 'other', 'address 2', 'business', 'work'];

const FULL_NAME = ['name', 'full name', 'fullname', 'display name', 'addressee', 'addressee name', 'household', 'household name', 'envelope name', 'mailing name', 'recipient', 'recipient name', 'contact name', 'name on envelope'];
const FIRST_NAME = ['first name', 'firstname', 'first', 'given name', 'givenname', 'forename', 'vorname', 'prenom'];
const LAST_NAME = ['last name', 'lastname', 'last', 'surname', 'family name', 'familyname', 'nachname', 'nom'];
const SALUTATION = ['salutation', 'greeting', 'greeting name', 'dear', 'informal name', 'letter greeting'];
const GROUPS = ['group', 'groups', 'labels', 'label', 'categories', 'category', 'group membership', 'tags', 'tag', 'lists', 'list'];
const NOTES = ['notes', 'note', 'comments', 'comment', 'memo'];

/** A first guess at which columns fill which fields, from the header row. */
export function guessImportMapping(headers: string[]): ImportMapping {
  const hs = headers.map(header);
  const find = (words: string[]) => hs.findIndex((h) => words.includes(h));
  const out: ImportMapping = {};

  const full = find(FULL_NAME);
  if (full >= 0) out.name = [full];
  else {
    const parts = [find(FIRST_NAME), find(LAST_NAME)].filter((i) => i >= 0);
    if (parts.length) out.name = parts;
  }
  const sal = find(SALUTATION);
  if (sal >= 0) out.salutation = [sal];
  const groups = find(GROUPS);
  if (groups >= 0) out.groups = [groups];
  const notes = find(NOTES);
  if (notes >= 0) out.notes = [notes];

  // Address columns: take every field from one address (Home, Business, Address 1…), the one
  // with the most columns present, so a card never mixes a home street with a work city.
  let best: { found: Partial<Record<AddressField, number>>; count: number } = { found: {}, count: 0 };
  for (const prefix of ADDRESS_PREFIXES) {
    const found: Partial<Record<AddressField, number>> = {};
    for (const f of Object.keys(ADDRESS_WORDS) as AddressField[]) {
      const idx = hs.findIndex((h) => {
        if (prefix && !h.startsWith(`${prefix} `)) return false;
        return ADDRESS_WORDS[f].includes(prefix ? h.slice(prefix.length + 1) : h);
      });
      if (idx >= 0) found[f] = idx;
    }
    const count = Object.keys(found).length;
    if (count > best.count) best = { found, count };
  }
  for (const [f, idx] of Object.entries(best.found)) out[f as AddressField] = [idx];
  return out;
}

export interface MappedImport {
  recipients: RecipientInput[];
  /** Rows left out because they had no name. */
  noName: number;
}

/**
 * Turn CSV rows (without the header) into recipients using a mapping. Columns that fill the same
 * field are joined with spaces (first + last name); notes are joined with line breaks.
 */
export function mapImportRows(rows: string[][], mapping: ImportMapping): MappedImport {
  const recipients: RecipientInput[] = [];
  let noName = 0;
  for (const row of rows) {
    const cell = (i: number) => unguardCell((row[i] ?? '').trim());
    const raw: Record<string, unknown> = {};
    for (const f of RECIPIENT_FIELDS) {
      const cols = mapping[f.key] ?? [];
      const values = cols.map(cell).filter(Boolean);
      if (f.key === 'groups') raw.groups = values.flatMap(splitGroups).filter((g) => !g.startsWith('* '));
      else raw[f.key] = values.join(f.key === 'notes' ? '\n' : ' ');
    }
    // A street with line breaks in it (Google Contacts writes these): the first line is line 1,
    // the rest goes to line 2 when that is empty.
    const street = String(raw.street1 ?? '').split(/\r\n?|\n/).map((s) => s.trim()).filter(Boolean);
    if (street.length > 1 && !String(raw.street2 ?? '').trim()) {
      raw.street1 = street[0];
      raw.street2 = street.slice(1).join(', ');
    }
    const r = sanitizeRecipient(raw);
    if (r) recipients.push(r);
    else noName++;
  }
  return { recipients, noName };
}

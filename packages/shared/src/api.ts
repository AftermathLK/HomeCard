/** DTOs shared by the HTTP API and the web client. */
import type { SavedCardSize } from './formats';
import type { DuplexFlip, FaceBox, PhotoRecord, SheetSize } from './types';
import type { LengthUnit } from './units';

export interface HealthInfo {
  ok: boolean;
  version: string;
  renderer: { available: boolean; detail: string };
  ghostscript: { available: boolean; version?: string };
  heic: boolean;
  /** serverConfigured: an admin has set the Immich URL. linked: the signed-in user saved a key. */
  immich: { serverConfigured: boolean; linked: boolean };
  /** Admins only. */
  dirs?: Record<string, string>;
  iccProfiles: Array<{ id: string; name: string; colorSpace: 'cmyk' | 'rgb' }>;
  stock: StockProviderInfo[];
}

/* ---------- Accounts ---------- */

export type UserRole = 'admin' | 'user';

export interface HomePrinterPrefs {
  sheetSize?: SheetSize;
  duplexFlip?: DuplexFlip;
  gutterIn?: number;
  backNudgeXMm?: number;
  backNudgeYMm?: number;
}

export interface SavedSignature {
  id: string;
  name: string;
  paths: string[];
  aspectRatio: number;
  strokeWidthPt: number;
  createdAt: string;
}

export interface UserPrefs {
  defaultVendorId?: string;
  /** Show and type measurements in inches or millimetres (unset: from the browser's region). */
  units?: LengthUnit;
  /** Card sizes shown on the size picker, built-in ids or "saved:<id>" (unset: the defaults for the units). */
  favoriteSizes?: string[];
  /** Card sizes the person named and saved. */
  savedSizes?: SavedCardSize[];
  /** Saved defaults for Home Printer Sheet (N-up) PDF exports. */
  homePrinter?: HomePrinterPrefs;
  /** Named handwritten vector signatures saved for one-click reuse across cards (#20). */
  savedSignatures?: SavedSignature[];
}

export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  mustChangePassword: boolean;
  prefs: UserPrefs;
}

export interface AuthState {
  setupRequired: boolean;
  allowRegistration: boolean;
  user: SessionUser | null;
}

export interface AdminUserDto extends SessionUser {
  disabled: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  /** Sign-in temporarily blocked after repeated failed attempts. */
  locked: boolean;
  immichLinked: boolean;
}

export interface UserDirectoryEntry {
  id: string;
  username: string;
  displayName: string;
}

export interface AuditEntryDto {
  id: number;
  at: string;
  event: string;
  outcome: 'ok' | 'denied' | 'error';
  userId: string | null;
  username: string | null;
  ip: string | null;
  detail: Record<string, unknown> | null;
}

export const HOMECARD_GITHUB_URL = 'https://github.com/AftermathLK/HomeCard';
export const HOMECARD_KOFI_URL = 'https://ko-fi.com/aftermathlk';

export interface ServerSettingsDto {
  version: string;
  immichUrl: string;
  /** IMMICH_URL from the environment wins and can't be edited in the app. */
  immichUrlFromEnv: boolean;
  allowRegistration: boolean;
  trustProxy: string;
  https: boolean;
  stock: {
    pixabay: StockKeyStatus;
    unsplash: StockKeyStatus;
    /** OPENVERSE_ENABLED from the environment wins and locks the switch. */
    openverse: { enabled: boolean; fromEnv: boolean };
  };
}

/** Result of an explicit admin-triggered check against GitHub's latest release. */
export interface UpdateCheckDto {
  current: string;
  latest: string;
  updateAvailable: boolean;
  releaseUrl: string;
  publishedAt: string | null;
  checkedAt: string;
  cached: boolean;
}

/** A stock provider's API key as the admin screen sees it: never the key itself. */
export interface StockKeyStatus {
  /** env: PIXABAY_API_KEY / UNSPLASH_API_KEY (read-only in the app); admin: saved in Settings → Server. */
  source: 'env' | 'admin' | 'none';
  last4: string | null;
  /** Saved, but no longer decryptable (APP_ENCRYPTION_KEY changed): paste it again. */
  unreadable: boolean;
}

export interface StockKeySaveResult {
  settings: ServerSettingsDto;
  /** true: the provider accepted the key. null: saved without a check (provider unreachable). */
  valid: boolean | null;
  message: string;
}

/* ---------- Immich (per user) ---------- */

export interface ImmichConnectionDto {
  serverUrl: string;
  serverConfigured: boolean;
  linked: boolean;
  /** Last 4 characters only — the key itself never leaves the server. */
  keyLast4: string | null;
  permissions: string[] | null;
  /** True when Immich reported the key's permissions and they are read-only. */
  scopesVerified: boolean;
  /** The user confirmed read-only scopes by hand (older Immich without /api/api-keys/me). */
  manualAck: boolean;
  missingRequired: string[];
  missingOptional: string[];
  immichUser: string | null;
  verifiedAt: string | null;
  /** The stored key can't be decrypted any more (APP_ENCRYPTION_KEY changed). */
  needsReentry: boolean;
}

export interface ImmichKeyCheck {
  reachable: boolean;
  /** Key accepted by Immich. */
  authenticated: boolean;
  /** HomeCard will store this key. */
  canSave: boolean;
  immichUser?: string;
  permissions: string[] | null;
  scopesVerifiable: boolean;
  dangerous: string[];
  missingRequired: string[];
  missingOptional: string[];
  error?: string;
  warning?: string;
}

export interface ImmichStatus {
  ok: boolean;
  configured: boolean;
  url?: string;
  user?: string;
  error?: string;
  scopesVerified?: boolean;
  warning?: string;
}

/* ---------- Stock backgrounds ---------- */

export type StockProviderId = 'pixabay' | 'unsplash' | 'openverse';

export interface StockProviderInfo {
  id: StockProviderId;
  name: string;
  enabled: boolean;
  keyless: boolean;
  /** Short licence summary shown in the picker. */
  license: string;
}

export interface StockSearchQuery {
  provider: StockProviderId;
  q: string;
  page?: number;
  imageType?: 'all' | 'photo' | 'illustration' | 'vector';
  color?: string;
  orientation?: 'all' | 'horizontal' | 'vertical' | 'squarish';
}

export interface StockAttribution {
  /** "Photo by Jane Doe on Unsplash" */
  text: string;
  author?: string;
  authorUrl?: string;
  sourceUrl?: string;
  license?: string;
  licenseUrl?: string;
}

export interface StockItem {
  provider: StockProviderId;
  id: string;
  thumbUrl: string;
  width: number;
  height: number;
  /** Largest pixel size HomeCard can download for print. */
  printWidth: number;
  printHeight: number;
  title: string;
  attribution: StockAttribution;
}

export interface StockSearchResult {
  items: StockItem[];
  page: number;
  hasMore: boolean;
  total?: number;
  cached: boolean;
}

export interface StockSelection {
  /** Background texture ref: "stock:<file>". */
  ref: string;
  width: number;
  height: number;
  attribution: StockAttribution;
}

export interface ImmichAlbum {
  id: string;
  name: string;
  count: number;
  thumbnailAssetId: string | null;
  shared: boolean;
  /** ISO dates from Immich, used for sorting (any may be missing on older servers). */
  createdAt?: string | null;
  updatedAt?: string | null;
  /** When a photo was last added. */
  lastAssetAt?: string | null;
  /** Date range of the photos in the album. */
  startDate?: string | null;
  endDate?: string | null;
}

export interface ImmichPerson {
  id: string;
  name: string;
  thumbnailUrl: string;
}

export interface PhotoItem {
  ref: string;
  name: string;
  thumbUrl: string;
  previewUrl: string;
  width?: number;
  height?: number;
  takenAt?: string | null;
  favorite?: boolean;
  mime?: string | null;
}

/* ---------- Upcoming holiday photos ---------- */

/** Why a photo was suggested: an Immich tag, an album, the same time in past years, recent, or visual search. */
export type PhotoMatchKind = 'tag' | 'album' | 'past' | 'recent' | 'smart';

export interface HolidayPhotoMatch extends PhotoItem {
  /** Short labels for the badges, strongest first: `Tag: Christmas`, `Dec 2025`, `Album: Xmas`. */
  reasons: string[];
  kinds: PhotoMatchKind[];
}

export interface UpcomingPhotosDto {
  occasionId: string;
  /** The holiday date the search was built around (null for undated occasions). */
  date: string | null;
  items: HolidayPhotoMatch[];
  /** Optional Immich key permissions that would find more, e.g. ["tag.read"]. */
  missingScopes: string[];
  /** What was searched, for the "how we found these" line. */
  signals: { tags: string[]; albums: string[]; pastYears: number[]; recentDays: number; visual: boolean };
  generatedAt: string;
  /** Served from the 15-minute cache. */
  cached: boolean;
}

export interface ImmichTagsDto {
  /** False when the key has no tag.read (or the Immich server has no tags). */
  available: boolean;
  tags: Array<{ name: string; value: string }>;
  missingScopes: string[];
}

export interface PhotoPage {
  items: PhotoItem[];
  nextPage: string | null;
  total?: number;
}

export interface TimelineBucket {
  key: string; // YYYY or YYYY-MM
  label: string;
  count?: number;
}

export interface LibraryFolder {
  path: string;
  name: string;
  count: number;
}

export interface LibraryListing {
  path: string;
  folders: LibraryFolder[];
  items: PhotoItem[];
  nextPage: string | null;
  total: number;
}

export interface MediaInfo extends PhotoRecord {
  printSource: 'original' | 'fullsize' | 'preview';
  facesKnown: boolean;
}

export interface FontFamilyInfo {
  family: string;
  source: 'bundled' | 'custom';
  category: string;
  faces: Array<{ weight: number; style: 'normal' | 'italic'; file: string }>;
}

export interface FaceUpdate {
  ref: string;
  faces: FaceBox[];
}

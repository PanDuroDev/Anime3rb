import { deleteAvatarAssets, sweepOrphanAvatarAssets } from "./avatar-assets.ts";
import { isBundledAvatarId } from "./avatars.ts";
import { forgetGoogle } from "./google-link.ts";
import { deleteProfileDownloads, sweepOrphanDownloads } from "./profile-downloads.ts";
import { isStorageFullError } from "./storage-warning.ts";
import { journaled } from "./write-journal.ts";
import { isRecord } from "./values.ts";

export const ACCOUNTS_STORAGE_KEY = "a3:accounts";
export const ACCOUNT_CHANGE_EVENT = "anime3rb:accounts-change";
export const FLUSH_PROGRESS_EVENT = "anime3rb:flush-progress";
export const GUEST_ACCOUNT_ID = "guest";
export const PROFILE_STORAGE_PREFIX = "a3:account:";
export const MAX_LOCAL_ACCOUNTS = 8;
export const MAX_DISPLAY_NAME_LENGTH = 60;

const ACCOUNT_ID_PATTERN = /^[a-z0-9-]{1,64}$/i;
const UPLOAD_ASSET_KEY_PATTERN = /^avatar:[a-z0-9-]{1,64}$/i;
const UPLOAD_POSTER_KEY_PATTERN = /^avatar-poster:[a-z0-9-]{1,64}$/i;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const CONTROL_CHARACTERS_GLOBAL = /[\u0000-\u001f\u007f]/g;


const PROFILE_KEYS = new Set([
  "a3:progress",
  "a3:personal-library",
  "a3:preferences",
  "a3:track-preferences",
  "a3:volume",
  "a3:cinematic-light",
  "a3:backup-transaction",
]);
const LEGACY_KEYS = [...PROFILE_KEYS];
/** Texts pinned in the phone keyboard's clipboard (lib/keyboard-clipboard.ts). */
export const PINNED_CLIPS_KEY = "kurogane-keyboard-pins";
const LIKED_MUSIC_KEY = "music-liked";
const RECENT_MUSIC_KEY = "music-recent";
/** What was last synced with Google, and with whose account (lib/google-sync.ts). */
export const GOOGLE_SYNC_KEY = "google-sync";
const PLAYBACK_SERVER_PREFIX = "a3:playback-server:";

const PASSWORD_ITERATIONS = 210_000;
const PASSWORD_SALT_BYTES = 16;
const PASSWORD_HASH_BYTES = 32;
/** Letters and digits nobody mixes up when copying them by hand: no I, L, O or U. */
const RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** 100 random bits. */
const RECOVERY_LENGTH = 20;
const GENERIC_SIGN_IN_ERROR = "Email or password is incorrect.";
const DUMMY_CREDENTIAL: PasswordCredential = {
  iterations: PASSWORD_ITERATIONS,
  salt: "AAAAAAAAAAAAAAAAAAAAAA==",
  hash: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
};
const AVATAR_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"]);
const AVATAR_MAX_BYTES = 100 * 1024;
const AVATAR_COLORS = ["#315b83", "#6a4b83", "#356b5b", "#8a5739", "#58637d", "#7b4d59"];

export type ProfileAvatar =
  | { kind: "initials"; initials: string; color: string }
  | { kind: "bundled"; id: string }
  | { kind: "upload"; assetKey: string; posterKey?: string }
  /** Inline avatar kept for accounts created before the IndexedDB pipeline. */
  | { kind: "image"; dataUrl: string };

export type PasswordCredential = {
  iterations: number;
  salt: string;
  hash: string;
};

export type LocalAccount = {
  id: string;
  kind: "account" | "guest";
  /** Only there to tell profiles apart and to sign in with. Empty when none was given. */
  email: string;
  emailNormalized: string;
  displayName: string;
  avatar: ProfileAvatar;
  /** Null for the guest, and for a profile anyone here may open. */
  password: PasswordCredential | null;
  /** The code that can set a new password. Only its hash is kept. */
  recovery?: PasswordCredential | null;
  createdAt: number;
  lastLoginAt: number;
};

export type AccountsStore = {
  version: 1;
  activeAccountId: string | null;
  guestAccountId: string;
  accounts: LocalAccount[];
  migrationComplete: true;
};

export class AccountsCorruptError extends Error {
  readonly rawData: string | null;
  constructor(rawData: string | null) {
    super("Local account data is damaged. It has been preserved; export it before attempting repair.");
    this.name = "AccountsCorruptError";
    this.rawData = rawData;
  }
}

function localStorageOrThrow(): Storage {
  if (typeof globalThis.localStorage === "undefined") {
    throw new Error("Local storage is unavailable in this browser context.");
  }
  return journaled(globalThis.localStorage);
}

const isCorruptCopyKey = (key: string) => LEGACY_KEYS.some((known) => key.startsWith(known + ":corrupt:"));

/** Whether a key belongs to one profile. Anything else is the device's own. */
function isProfileKey(key: string): boolean {
  return PROFILE_KEYS.has(key) || key === LIKED_MUSIC_KEY || key === RECENT_MUSIC_KEY || key === PINNED_CLIPS_KEY || key === GOOGLE_SYNC_KEY ||
    key.startsWith(PLAYBACK_SERVER_PREFIX) ||
    // Copies of damaged data are that profile's data too.
    isCorruptCopyKey(key);
}

const profileKey = (accountId: string, key: string) =>
  PROFILE_STORAGE_PREFIX + accountId + ":" + (key.startsWith("a3:") ? key.slice(3) : key);


function cloneAccount(account: LocalAccount): LocalAccount {
  return { ...account, avatar: { ...account.avatar }, password: account.password ? { ...account.password } : null,
    recovery: account.recovery ? { ...account.recovery } : null };
}

function cloneStore(store: AccountsStore): AccountsStore {
  return { ...store, accounts: store.accounts.map(cloneAccount) };
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateEmail(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) return "Enter an email address.";
  if (trimmed.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
    return "Enter a valid email address (maximum 254 characters).";
  }
  return null;
}

export function validatePassword(password: string): string | null {
  if (password.length < 8) return "Use at least 8 characters.";
  if (password.length > 128) return "Use no more than 128 characters.";
  return null;
}

/** Display names are plain text: trim, drop control characters and cap length. */
export function normalizeDisplayName(displayName: string): string {
  return displayName.replace(CONTROL_CHARACTERS_GLOBAL, "").trim().slice(0, MAX_DISPLAY_NAME_LENGTH);
}

export function validateDisplayName(displayName: string): string | null {
  if (!displayName.trim()) return "Enter a display name.";
  if (displayName.trim().length > MAX_DISPLAY_NAME_LENGTH) {
    return "Use a display name of " + MAX_DISPLAY_NAME_LENGTH + " characters or fewer.";
  }
  return null;
}

/** An email is optional, so only one that was given has to be right. */
const validateOptionalEmail = (email: string) => (email.trim() ? validateEmail(email) : null);

const hasRepeats = (values: readonly string[]) => new Set(values).size !== values.length;

export function isAccountId(value: unknown): value is string {
  return typeof value === "string" && ACCOUNT_ID_PATTERN.test(value);
}

function isSupportedIterations(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= 2_000_000;
}

export function accountInitials(displayName: string, email = ""): string {
  const source = displayName.trim() || email.trim().split("@")[0] || "Guest";
  const words = source.split(/[\s._-]+/).filter(Boolean);
  const initials = words.length > 1
    ? words.slice(0, 2).map((word) => word.charAt(0)).join("")
    : source.slice(0, 2);
  return initials.toLocaleUpperCase().slice(0, 2) || "G";
}

export function createInitialAvatar(displayName: string, email = ""): ProfileAvatar {
  const source = (displayName.trim() || email.trim() || "guest").toLowerCase();
  let hash = 2166136261;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  const color = AVATAR_COLORS[(hash >>> 0) % AVATAR_COLORS.length];
  return { kind: "initials", initials: accountInitials(displayName, email), color };
}

export function isAllowedAvatarDataUrl(dataUrl: string): boolean {
  const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp|gif|avif));base64,([a-z0-9+/]+=*)$/i);
  if (!match || !AVATAR_MIME_TYPES.has(match[1].toLowerCase())) return false;
  try {
    return atob(match[2]).length <= AVATAR_MAX_BYTES;
  } catch {
    return false;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

export async function hashPassword(password: string, iterations = PASSWORD_ITERATIONS): Promise<PasswordCredential> {
  const issue = validatePassword(password);
  if (issue) throw new Error(issue);
  if (!Number.isSafeInteger(iterations) || iterations < 1 || iterations > 2_000_000) {
    throw new Error("Unsupported password hash iteration count.");
  }
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle || !cryptoApi.getRandomValues) {
    throw new Error("Secure password hashing is unavailable in this browser.");
  }
  const salt = cryptoApi.getRandomValues(new Uint8Array(PASSWORD_SALT_BYTES));
  const material = await cryptoApi.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await cryptoApi.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations },
    material,
    PASSWORD_HASH_BYTES * 8,
  );
  return {
    iterations,
    salt: bytesToBase64(salt),
    hash: bytesToBase64(new Uint8Array(bits)),
  };
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  const length = Math.max(left.length, right.length);
  let mismatch = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) {
    mismatch |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return mismatch === 0;
}

export async function verifyPassword(password: string, credential: PasswordCredential): Promise<boolean> {
  if (typeof password !== "string" || password.length === 0 || password.length > 128) return false;
  if (!isSupportedIterations(credential.iterations)) return false;
  const salt = base64ToBytes(credential.salt);
  const expected = base64ToBytes(credential.hash);
  if (!salt || salt.length !== PASSWORD_SALT_BYTES || !expected || expected.length !== PASSWORD_HASH_BYTES) return false;
  try {
    const material = await globalThis.crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(password),
      "PBKDF2",
      false,
      ["deriveBits"],
    );
    const bits = await globalThis.crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt, iterations: credential.iterations },
      material,
      PASSWORD_HASH_BYTES * 8,
    );
    return constantTimeEqual(new Uint8Array(bits), expected);
  } catch {
    return false;
  }
}

function validAvatar(value: unknown): value is ProfileAvatar {
  if (!isRecord(value)) return false;
  if (value.kind === "initials") {
    return typeof value.initials === "string" && value.initials.length > 0 &&
      value.initials.length <= 2 && typeof value.color === "string" &&
      /^#[0-9a-f]{6}$/i.test(value.color);
  }
  if (value.kind === "bundled") return isBundledAvatarId(value.id);
  if (value.kind === "upload") {
    return typeof value.assetKey === "string" && UPLOAD_ASSET_KEY_PATTERN.test(value.assetKey) &&
      (value.posterKey === undefined || (typeof value.posterKey === "string" && UPLOAD_POSTER_KEY_PATTERN.test(value.posterKey)));
  }
  return value.kind === "image" && typeof value.dataUrl === "string" && isAllowedAvatarDataUrl(value.dataUrl);
}

function validCredential(value: unknown): value is PasswordCredential {
  return isRecord(value) &&
    Object.keys(value).sort().join(",") === "hash,iterations,salt" &&
    typeof value.salt === "string" && typeof value.hash === "string" &&
    isSupportedIterations(value.iterations) &&
    base64ToBytes(value.salt)?.length === PASSWORD_SALT_BYTES &&
    base64ToBytes(value.hash)?.length === PASSWORD_HASH_BYTES;
}

function validAccount(value: unknown): value is LocalAccount {
  if (!isRecord(value) || !isAccountId(value.id)) return false;
  if (value.kind !== "account" && value.kind !== "guest") return false;
  if (typeof value.email !== "string" || typeof value.emailNormalized !== "string" ||
      typeof value.displayName !== "string" || !value.displayName.trim() ||
      value.displayName.length > MAX_DISPLAY_NAME_LENGTH ||
      CONTROL_CHARACTER_PATTERN.test(value.displayName) ||
      !validAvatar(value.avatar) || typeof value.createdAt !== "number" ||
      !Number.isFinite(value.createdAt) || typeof value.lastLoginAt !== "number" ||
      !Number.isFinite(value.lastLoginAt)) return false;
  if (value.kind === "guest") return value.id === GUEST_ACCOUNT_ID && value.password === null;
  if (value.emailNormalized !== normalizeEmail(value.email) || validateOptionalEmail(value.email) !== null) return false;
  return (value.password === null || validCredential(value.password)) &&
    (value.recovery === undefined || value.recovery === null || validCredential(value.recovery));
}

/**
 * An avatar that this release no longer supports (a removed bundled picture,
 * say) falls back to initials instead of making the whole account index look
 * corrupt, which used to send users to Repair.
 */
function withSupportedAvatar(value: unknown): unknown {
  if (!isRecord(value) || validAvatar(value.avatar)) return value;
  const displayName = typeof value.displayName === "string" ? value.displayName : "";
  const email = typeof value.email === "string" ? value.email : "";
  return { ...value, avatar: createInitialAvatar(displayName || email || "?", email) };
}

function decodeStore(raw: string): AccountsStore {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AccountsCorruptError(raw);
  }
  if (isRecord(parsed) && Array.isArray(parsed.accounts)) {
    parsed = { ...parsed, accounts: parsed.accounts.map(withSupportedAvatar) };
  }
  if (!isRecord(parsed) || parsed.version !== 1 || parsed.migrationComplete !== true ||
      parsed.guestAccountId !== GUEST_ACCOUNT_ID || !Array.isArray(parsed.accounts) ||
      (parsed.activeAccountId !== null && typeof parsed.activeAccountId !== "string") ||
      !parsed.accounts.every(validAccount)) {
    throw new AccountsCorruptError(raw);
  }
  const accounts = parsed.accounts as LocalAccount[];
  if (accounts.filter((account) => account.kind === "guest").length !== 1 ||
      hasRepeats(accounts.map((account) => account.id)) ||
      hasRepeats(accounts.map((account) => account.emailNormalized).filter(Boolean)) ||
      (parsed.activeAccountId !== null &&
        !accounts.some((account) => account.id === parsed.activeAccountId && account.kind === "account"))) {
    throw new AccountsCorruptError(raw);
  }
  return cloneStore(parsed as unknown as AccountsStore);
}

function makeGuest(): LocalAccount {
  const now = Date.now();
  return {
    id: GUEST_ACCOUNT_ID,
    kind: "guest",
    email: "",
    emailNormalized: "",
    displayName: "Guest",
    avatar: createInitialAvatar("Guest"),
    password: null,
    createdAt: now,
    lastLoginAt: now,
  };
}

function migrationDevicePreferences(raw: string): string {
  let theme: "light" | "dark" | "system" = "dark";
  // The interface is English-only, so any legacy locale migrates as "en".
  const locale = "en";
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && isRecord(value.preferences)) {
      if (value.preferences.theme === "light" || value.preferences.theme === "dark" || value.preferences.theme === "system") {
        theme = value.preferences.theme;
      }
    }
  } catch {
    // The original value is still copied byte-for-byte into the guest profile.
  }
  return JSON.stringify({ theme, locale });
}

let volatileStore: AccountsStore | null = null;

/** Everything that shows a profile's data reads it again. */
export function announceAccountChange(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(ACCOUNT_CHANGE_EVENT));
}

function persistStore(store: AccountsStore): void {
  const storage = localStorageOrThrow();
  const serialized = JSON.stringify(store);
  try {
    storage.setItem(ACCOUNTS_STORAGE_KEY, serialized);
    if (storage.getItem(ACCOUNTS_STORAGE_KEY) !== serialized) {
      throw new Error("Could not verify the saved account data.");
    }
    volatileStore = null;
  } catch {
    throw new Error("Could not save account data. Check the device's available storage and try again.");
  }
  rememberUnlockedAccount(store.activeAccountId);
  announceAccountChange();
}

/**
 * Profiles have passwords, but the active profile used to stay signed in
 * across restarts, so anyone opening the app got in without one. The profile
 * unlocked in this app session is kept in sessionStorage, which survives a
 * reload but not a restart.
 */
const UNLOCKED_ACCOUNT_KEY = "a3:unlocked-account";

function rememberUnlockedAccount(accountId: string | null): void {
  try {
    if (accountId) sessionStorage.setItem(UNLOCKED_ACCOUNT_KEY, accountId);
    else sessionStorage.removeItem(UNLOCKED_ACCOUNT_KEY);
  } catch {
    // Without sessionStorage every launch asks for the password, which is safe.
  }
}

/** The profile whose person asked not to be asked for the password on this device. */
const REMEMBERED_ACCOUNT_KEY = "a3:device:remembered-account";

export function isAccountRemembered(accountId: string): boolean {
  try {
    return localStorageOrThrow().getItem(REMEMBERED_ACCOUNT_KEY) === accountId;
  } catch {
    return false;
  }
}

/** Null forgets it: the password is asked for at the next start. */
function rememberAccount(accountId: string | null): void {
  try {
    const storage = localStorageOrThrow();
    if (accountId) storage.setItem(REMEMBERED_ACCOUNT_KEY, accountId);
    else storage.removeItem(REMEMBERED_ACCOUNT_KEY);
  } catch {
    // Not remembered: the next start asks for the password.
  }
}

/** Whether the signed-in profile opens by itself at the next start. */
export function setStaySignedIn(stay: boolean): void {
  const { activeAccountId } = readStore();
  if (!activeAccountId) return;
  rememberAccount(stay ? activeAccountId : null);
  announceAccountChange();
}

/**
 * Call once at startup: a profile not unlocked in this session asks again,
 * unless it has no password or its person chose to stay signed in.
 */
export function lockProfileForNewSession(): void {
  try {
    const store = readStore();
    if (!store.activeAccountId) return;
    let unlocked: string | null = null;
    try {
      unlocked = sessionStorage.getItem(UNLOCKED_ACCOUNT_KEY);
    } catch {
      unlocked = null;
    }
    if (unlocked === store.activeAccountId || isAccountRemembered(store.activeAccountId)) return;
    if (store.accounts.some((account) => account.id === store.activeAccountId && !account.password)) return;
    persistStore({ ...store, activeAccountId: null });
  } catch {
    // Damaged account data is handled by the repair screen.
  }
}

export function initializeAccounts(): AccountsStore {
  const storage = localStorageOrThrow();
  const existing = storage.getItem(ACCOUNTS_STORAGE_KEY);
  if (existing !== null) return decodeStore(existing);
  if (volatileStore) return cloneStore(volatileStore);

  const guest = makeGuest();
  const store: AccountsStore = {
    version: 1,
    activeAccountId: null,
    guestAccountId: GUEST_ACCOUNT_ID,
    accounts: [guest],
    migrationComplete: true,
  };

  try {
    for (const key of LEGACY_KEYS) {
      const value = storage.getItem(key);
      if (value === null) continue;
      const target = PROFILE_STORAGE_PREFIX + GUEST_ACCOUNT_ID + ":" + key.slice(3);
      const copied = storage.getItem(target);
      if (copied === null) storage.setItem(target, value);
      if (storage.getItem(target) !== value) throw new Error("Legacy profile copy verification failed.");
      if (key === "a3:preferences") {
        const deviceKey = "a3:device:preferences";
        const deviceValue = migrationDevicePreferences(value);
        if (storage.getItem(deviceKey) === null) storage.setItem(deviceKey, deviceValue);
        if (storage.getItem(deviceKey) !== deviceValue) throw new Error("Device preference copy verification failed.");
      }
    }
    persistStore(store);
    return cloneStore(store);
  } catch {
    // Keep every legacy key intact. The in-memory guest remains usable and the
    // next launch retries the same verified, idempotent copy operation.
    volatileStore = store;
    return cloneStore(store);
  }
}

function readStore(): AccountsStore {
  const raw = localStorageOrThrow().getItem(ACCOUNTS_STORAGE_KEY);
  if (raw !== null) return decodeStore(raw);
  return initializeAccounts();
}

function withStore(update: (current: AccountsStore) => AccountsStore): AccountsStore {
  const current = readStore();
  const next = update(cloneStore(current));
  persistStore(next);
  return cloneStore(next);
}

export function getCurrentAccountId(): string {
  try {
    const store = readStore();
    return store.activeAccountId ?? store.guestAccountId;
  } catch {
    return GUEST_ACCOUNT_ID;
  }
}

export function getCurrentAccount(): LocalAccount {
  const store = readStore();
  const id = store.activeAccountId ?? store.guestAccountId;
  const account = store.accounts.find((item) => item.id === id);
  if (!account) throw new AccountsCorruptError(localStorageOrThrow().getItem(ACCOUNTS_STORAGE_KEY));
  return cloneAccount(account);
}

export function listLocalAccounts(): LocalAccount[] {
  return readStore().accounts.filter((account) => account.kind === "account").map(cloneAccount);
}

export function getAccountsStatus(): { corrupt: false; accounts: LocalAccount[]; current: LocalAccount } | { corrupt: true; rawData: string | null } {
  try {
    const store = readStore();
    const id = store.activeAccountId ?? store.guestAccountId;
    const current = store.accounts.find((account) => account.id === id) ?? store.accounts[0];
    if (!current) throw new AccountsCorruptError(localStorageOrThrow().getItem(ACCOUNTS_STORAGE_KEY));
    return { corrupt: false, accounts: store.accounts.map(cloneAccount), current: cloneAccount(current) };
  } catch (error) {
    return { corrupt: true, rawData: error instanceof AccountsCorruptError ? error.rawData : null };
  }
}

export function getAccountStorage(accountId = getCurrentAccountId()): Storage {
  const storage = localStorageOrThrow();
  return {
    get length() {
      const prefix = PROFILE_STORAGE_PREFIX + accountId + ":";
      return Array.from({ length: storage.length }, (_, index) => storage.key(index))
        .filter((key) => key?.startsWith(prefix)).length;
    },
    clear() {
      throw new Error("Clearing account storage is not supported.");
    },
    key(index: number) {
      const prefix = PROFILE_STORAGE_PREFIX + accountId + ":";
      const keys = Array.from({ length: storage.length }, (_, item) => storage.key(item))
        .filter((key): key is string => Boolean(key?.startsWith(prefix)));
      return keys[index] ? keys[index].slice(prefix.length) : null;
    },
    getItem(key: string) {
      return storage.getItem(isProfileKey(key) ? profileKey(accountId, key) : key);
    },
    setItem(key: string, value: string) {
      if (!isProfileKey(key)) {
        storage.setItem(key, value);
        return;
      }
      const current = readStore();
      const activeId = current.activeAccountId ?? current.guestAccountId;
      if (activeId !== accountId || !current.accounts.some((account) => account.id === accountId)) {
        throw new Error("The active profile changed before this data could be saved.");
      }
      try {
        storage.setItem(profileKey(accountId, key), value);
      } catch (error) {
        if (!isStorageFullError(error)) throw error;
        // Keeps its name: the stores tell the user about a full device by it.
        const full = new Error("Device storage is full. Free some space before saving profile data.");
        full.name = "QuotaExceededError";
        throw full;
      }
    },
    removeItem(key: string) {
      if (!isProfileKey(key)) {
        storage.removeItem(key);
        return;
      }
      const current = readStore();
      const activeId = current.activeAccountId ?? current.guestAccountId;
      if (activeId !== accountId || !current.accounts.some((account) => account.id === accountId)) {
        throw new Error("The active profile changed before this data could be removed.");
      }
      storage.removeItem(profileKey(accountId, key));
    },
  };
}

export function subscribeAccounts(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === ACCOUNTS_STORAGE_KEY || event.key === null ||
        event.key?.startsWith(PROFILE_STORAGE_PREFIX)) listener();
  };
  window.addEventListener(ACCOUNT_CHANGE_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(ACCOUNT_CHANGE_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function flushActiveAccountProgress(): void {
  if (typeof window !== "undefined") {
    const accountId = getCurrentAccountId();
    window.dispatchEvent(new CustomEvent(FLUSH_PROGRESS_EVENT, { detail: { accountId } }));
  }
}

const tooManyProfiles = () => new Error("This device already has the maximum of " + MAX_LOCAL_ACCOUNTS + " profiles.");
const emailTaken = () => new Error("An account with this email already exists.");

/** Why another profile can't have this email, or be made at all. */
function refuseNewProfile(store: AccountsStore, emailNormalized: string): void {
  if (store.accounts.filter((account) => account.kind === "account").length >= MAX_LOCAL_ACCOUNTS) throw tooManyProfiles();
  if (emailNormalized && store.accounts.some((account) => account.emailNormalized === emailNormalized)) throw emailTaken();
}

/** Makes a profile and opens it. The email and the password may be left out; then it needs a name. */
export async function createAccount(input: {
  /** Chosen beforehand by what had to know it, such as a Google sign-in. */
  id?: string;
  displayName?: string;
  email?: string;
  password?: string;
  confirmPassword?: string;
  staySignedIn?: boolean;
}): Promise<LocalAccount> {
  const email = input.email?.trim() ?? "";
  const emailError = validateOptionalEmail(email);
  if (emailError) throw new Error(emailError);
  const displayNameSource = input.displayName?.trim() || email.split("@")[0];
  const displayNameError = validateDisplayName(displayNameSource);
  if (displayNameError) throw new Error(displayNameError);
  if (input.password) {
    const passwordError = validatePassword(input.password);
    if (passwordError) throw new Error(passwordError);
  }
  if ((input.password ?? "") !== (input.confirmPassword ?? "")) throw new Error("Passwords do not match.");
  const emailNormalized = normalizeEmail(email);
  const displayName = normalizeDisplayName(displayNameSource);

  refuseNewProfile(readStore(), emailNormalized);
  const account: LocalAccount = {
    id: input.id ?? globalThis.crypto.randomUUID(),
    kind: "account",
    email,
    emailNormalized,
    displayName,
    avatar: createInitialAvatar(displayName, email),
    password: input.password ? await hashPassword(input.password) : null,
    recovery: null,
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
  };
  flushActiveAccountProgress();
  const latest = readStore();
  refuseNewProfile(latest, emailNormalized);
  persistStore({
    ...latest,
    activeAccountId: account.id,
    accounts: [...latest.accounts, account],
  });
  rememberAccount(input.password && input.staySignedIn ? account.id : null);
  return cloneAccount(account);
}

const failedAttempts = new Map<string, number>();

async function failureDelay(key: string): Promise<void> {
  const failures = Math.min(7, (failedAttempts.get(key) ?? 0) + 1);
  failedAttempts.set(key, failures);
  await new Promise((resolve) => window.setTimeout(resolve, Math.min(2_000, 300 * failures)));
}

const sameCredential = (left: PasswordCredential | null | undefined, right: PasswordCredential | null | undefined) =>
  left?.salt === right?.salt && left?.hash === right?.hash && left?.iterations === right?.iterations;

/** `failureKey` counts the wrong passwords for this way of signing in. */
async function signInTo(account: LocalAccount | undefined, password: string, failureKey: string, staySignedIn: boolean): Promise<LocalAccount> {
  const credential = account?.password;
  // A profile without a password opens by itself. An unknown account takes as long as a wrong password.
  const matches = account && !credential ? true : await verifyPassword(password, credential ?? DUMMY_CREDENTIAL);
  if (!account || !matches) {
    await failureDelay(failureKey);
    throw new Error(GENERIC_SIGN_IN_ERROR);
  }
  failedAttempts.delete(failureKey);
  const latest = readStore();
  const latestAccount = latest.accounts.find((item) => item.id === account.id && item.kind === "account");
  if (!latestAccount || !sameCredential(latestAccount.password, credential)) throw new Error(GENERIC_SIGN_IN_ERROR);
  return openProfile(latest, latestAccount, staySignedIn);
}

/** Makes `account`, as it should be from now on, the one in use. */
function openProfile(store: AccountsStore, account: LocalAccount, staySignedIn: boolean): LocalAccount {
  if ((store.activeAccountId ?? store.guestAccountId) !== account.id) flushActiveAccountProgress();
  const updated = { ...account, lastLoginAt: Date.now() };
  persistStore({
    ...store,
    activeAccountId: account.id,
    accounts: store.accounts.map((item) => item.id === account.id ? updated : item),
  });
  rememberAccount(staySignedIn && account.password ? account.id : null);
  return cloneAccount(updated);
}

export async function signIn(email: string, password: string, staySignedIn = false): Promise<LocalAccount> {
  const normalized = normalizeEmail(email);
  const account = readStore().accounts.find((item) =>
    normalized !== "" && item.kind === "account" && item.emailNormalized === normalized
  );
  return signInTo(account, password, normalized || "unknown", staySignedIn);
}

/** Sign in to a profile picked from the switch list, without an email form. */
export async function signInToAccount(accountId: string, password = "", staySignedIn = false): Promise<LocalAccount> {
  const account = readStore().accounts.find((item) => item.id === accountId && item.kind === "account");
  return signInTo(account, password, "id:" + accountId, staySignedIn);
}

/**
 * The signed-in profile, once its password has been checked. One without a
 * password needs none.
 */
async function confirmCurrentPassword(password: string, wrong = "Current password is incorrect."): Promise<LocalAccount> {
  const store = readStore();
  const current = store.accounts.find((account) => account.id === store.activeAccountId && account.kind === "account");
  if (!current || (current.password && !(await verifyPassword(password, current.password)))) throw new Error(wrong);
  return current;
}

/** Saves what `changes` says of a profile, unless its password changed or someone else signed in meanwhile. */
function changeConfirmed(current: LocalAccount, changes: Pick<Partial<LocalAccount>, "password" | "recovery">): void {
  const latest = readStore();
  const account = latest.accounts.find((item) => item.id === current.id && item.kind === "account");
  if (latest.activeAccountId !== current.id || !account || !sameCredential(account.password, current.password)) {
    throw new Error("The active profile changed. Try again.");
  }
  persistStore({
    ...latest,
    accounts: latest.accounts.map((item) => item.id === current.id ? { ...item, ...changes } : item),
  });
}

/** Changes the password of the signed-in profile, or gives it its first one. */
export async function changePassword(currentPassword: string, newPassword: string, confirmPassword: string): Promise<void> {
  const passwordError = validatePassword(newPassword);
  if (passwordError) throw new Error(passwordError);
  if (newPassword !== confirmPassword) throw new Error("Passwords do not match.");
  const current = await confirmCurrentPassword(currentPassword);
  changeConfirmed(current, { password: await hashPassword(newPassword) });
}

/** Anyone using this device can open the profile after this. */
export async function removePassword(currentPassword: string): Promise<void> {
  changeConfirmed(await confirmCurrentPassword(currentPassword), { password: null, recovery: null });
  rememberAccount(null);
}

/** Reads a code as it was typed: any case, any spacing, and the letters that look like digits. */
const normalizeRecoveryCode = (code: string) =>
  code.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1").replace(/[^0-9A-Z]/g, "");

async function makeRecoveryCode(): Promise<{ code: string; credential: PasswordCredential }> {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(RECOVERY_LENGTH));
  const code = Array.from(bytes, (byte) => RECOVERY_ALPHABET[byte % RECOVERY_ALPHABET.length]).join("");
  return { code: code.match(/.{5}/g)!.join("-"), credential: await hashPassword(code) };
}

/** A new code for the signed-in profile, in place of any other. This is the only time it can be shown. */
export async function createRecoveryCode(currentPassword: string): Promise<string> {
  const current = await confirmCurrentPassword(currentPassword);
  if (!current.password) throw new Error("Set a password first.");
  const { code, credential } = await makeRecoveryCode();
  changeConfirmed(current, { recovery: credential });
  return code;
}

/** Sets a new password with the recovery code and opens the profile. Returns the code that replaces the used one. */
export async function resetPassword(accountId: string, code: string, newPassword: string, confirmPassword: string): Promise<string> {
  const passwordError = validatePassword(newPassword);
  if (passwordError) throw new Error(passwordError);
  if (newPassword !== confirmPassword) throw new Error("Passwords do not match.");
  const recovery = readStore().accounts.find((account) => account.id === accountId)?.recovery;
  const failureKey = "recovery:" + accountId;
  if (!recovery || !(await verifyPassword(normalizeRecoveryCode(code), recovery))) {
    await failureDelay(failureKey);
    throw new Error("That recovery code is incorrect.");
  }
  failedAttempts.delete(failureKey);
  const password = await hashPassword(newPassword);
  const next = await makeRecoveryCode();
  const latest = readStore();
  const account = latest.accounts.find((item) => item.id === accountId);
  if (!account || !sameCredential(account.recovery, recovery)) throw new Error("This profile changed. Try again.");
  openProfile(latest, { ...account, password, recovery: next.credential }, false);
  return next.code;
}

export function signOut(): void {
  flushActiveAccountProgress();
  rememberAccount(null);
  const store = readStore();
  if (store.activeAccountId === null) return;
  withStore((current) => ({ ...current, activeAccountId: null }));
}

const DELETION_NOT_CONFIRMED = "Confirm that you understand this deletion is permanent.";

export async function deleteCurrentAccount(password: string, confirmed: boolean): Promise<void> {
  if (!confirmed) throw new Error(DELETION_NOT_CONFIRMED);
  if (!readStore().activeAccountId) throw new Error("The guest profile cannot be deleted.");
  const current = await confirmCurrentPassword(password, GENERIC_SIGN_IN_ERROR);
  const latest = readStore();
  if (latest.activeAccountId !== current.id ||
      !sameCredential(latest.accounts.find((account) => account.id === current.id)?.password, current.password)) {
    throw new Error("The active profile changed. Select the account again before deleting it.");
  }
  flushActiveAccountProgress();
  await removeAccount(latest, current.id);
}

/**
 * Removes a profile nobody can open any more, so that it doesn't keep one of
 * the places for good. Its data is never shown, only deleted.
 */
export async function deleteForgottenAccount(accountId: string, typedName: string, confirmed: boolean): Promise<void> {
  if (!confirmed) throw new Error(DELETION_NOT_CONFIRMED);
  const store = readStore();
  const account = store.accounts.find((item) => item.id === accountId && item.kind === "account");
  if (!account) throw new Error("This profile is no longer on this device.");
  if (normalizeDisplayName(typedName) !== account.displayName) throw new Error("Type the profile's name exactly as it is shown.");
  await removeAccount(store, accountId);
}

async function removeAccount(store: AccountsStore, accountId: string): Promise<void> {
  if (isAccountRemembered(accountId)) rememberAccount(null);
  persistStore({
    ...store,
    activeAccountId: store.activeAccountId === accountId ? null : store.activeAccountId,
    accounts: store.accounts.filter((account) => account.id !== accountId),
  });
  const storage = localStorageOrThrow();
  for (const key of keysOfProfile(storage, accountId)) storage.removeItem(key);
  if (keysOfProfile(storage, accountId).length) {
    throw new Error("Some profile data could not be removed. Delete the account again to finish cleanup.");
  }
  deleteRepairBackupsOf(storage, accountId);
  await forgetGoogle(accountId);
  await deleteAvatarAssets(accountId);
  await deleteProfileDownloads(accountId);
  announceAccountChange();
}

function keysOfProfile(storage: Storage, accountId: string): string[] {
  const prefix = PROFILE_STORAGE_PREFIX + accountId + ":";
  return Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => Boolean(key?.startsWith(prefix)));
}

/** The servers the guest chose for titles, by the key each is kept under. */
export function guestPlaybackServerKeys(): string[] {
  const prefix = profileKey(GUEST_ACCOUNT_ID, PLAYBACK_SERVER_PREFIX);
  return keysOfProfile(localStorageOrThrow(), GUEST_ACCOUNT_ID)
    .filter((key) => key.startsWith(prefix))
    .map((key) => PLAYBACK_SERVER_PREFIX + key.slice(prefix.length));
}

/**
 * Saves `value` for the signed-in profile and takes the guest's own away. When
 * the device has no room for both, the guest's is taken first, and put back if
 * that doesn't help either.
 */
export function takeFromGuest(accountId: string, key: string, value: string): void {
  const storage = localStorageOrThrow();
  const guestKey = profileKey(GUEST_ACCOUNT_ID, key);
  const guestValue = storage.getItem(guestKey);
  const own = getAccountStorage(accountId);
  if (guestValue === null || accountId === GUEST_ACCOUNT_ID) return;
  try {
    own.setItem(key, value);
  } catch (error) {
    if (!isStorageFullError(error)) throw error;
    storage.removeItem(guestKey);
    try {
      own.setItem(key, value);
    } catch (again) {
      storage.setItem(guestKey, guestValue);
      throw again;
    }
  }
  storage.removeItem(guestKey);
}

const REPAIR_BACKUP_PREFIX = ACCOUNTS_STORAGE_KEY + ":repair-backup:";

/** Account ids found in preserved repair backups, even when that JSON is broken. */
function accountIdsInRepairBackups(storage: Storage): Set<string> {
  const ids = new Set<string>();
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (!key?.startsWith(REPAIR_BACKUP_PREFIX)) continue;
    const raw = storage.getItem(key) ?? "";
    for (const match of raw.matchAll(/"id"\s*:\s*"([^"\\]{1,128})"/g)) {
      if (isAccountId(match[1])) ids.add(match[1]);
    }
  }
  return ids;
}

/**
 * A repair backup holds every profile's email and password hash. One that
 * names a deleted profile goes too, unless it is all that is left of another.
 */
function deleteRepairBackupsOf(storage: Storage, accountId: string): void {
  const known = new Set(readStore().accounts.map((account) => account.id)).add(accountId);
  if ([...accountIdsInRepairBackups(storage)].some((id) => !known.has(id))) return;
  Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => Boolean(key?.startsWith(REPAIR_BACKUP_PREFIX)) && Boolean(storage.getItem(key!)?.includes(accountId)))
    .forEach((key) => storage.removeItem(key));
}

/**
 * Every profile whose data must stay: those in the index, and those a Repair
 * could not bring back. Null when the index can't be read, so nothing is swept.
 */
export function keptProfileIds(store?: AccountsStore): Set<string> | null {
  try {
    const ids = new Set((store ?? readStore()).accounts.map((account) => account.id));
    for (const id of accountIdsInRepairBackups(localStorageOrThrow())) ids.add(id);
    return ids;
  } catch {
    return null;
  }
}

/**
 * Liked and recent music, and the server chosen for each title, used to be in
 * one place for every profile. Call once at startup. Every profile keeps the
 * likes it could see. What was played or watched can't be told apart, so it
 * stays only where there is nobody else to see it. Copies of damaged data may
 * be all that is left of something, so those are never deleted here.
 */
export function splitSharedProfileData(): void {
  try {
    const storage = localStorageOrThrow();
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key): key is string => key === LIKED_MUSIC_KEY || key === RECENT_MUSIC_KEY ||
        Boolean(key?.startsWith(PLAYBACK_SERVER_PREFIX)) || isCorruptCopyKey(key ?? ""));
    if (!keys.length) return;
    const ids = readStore().accounts.map((account) => account.id);
    for (const key of keys) {
      const value = storage.getItem(key);
      const owners = key === LIKED_MUSIC_KEY || ids.length === 1 ? ids : [];
      for (const id of owners) {
        const target = profileKey(id, key);
        if (value !== null && storage.getItem(target) === null) storage.setItem(target, value);
      }
      if (owners.length || !isCorruptCopyKey(key)) storage.removeItem(key);
    }
  } catch {
    // Damaged accounts or a full device: tried again at the next start.
  }
}

/** Every account in a damaged index that can still be used as is. */
function salvageAccounts(raw: string): LocalAccount[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.accounts)) return [];
  const ids = new Set<string>([GUEST_ACCOUNT_ID]);
  const emails = new Set<string>();
  const salvaged: LocalAccount[] = [];
  for (const candidate of parsed.accounts.map(withSupportedAvatar)) {
    if (!validAccount(candidate) || candidate.kind !== "account") continue;
    if (ids.has(candidate.id) || (candidate.emailNormalized && emails.has(candidate.emailNormalized))) continue;
    ids.add(candidate.id);
    emails.add(candidate.emailNormalized);
    salvaged.push(candidate);
  }
  return salvaged;
}

/** Remove profile keys that belong to an account no longer in the index. */
export function sweepOrphanProfileKeys(store?: AccountsStore): void {
  try {
    const known = keptProfileIds(store);
    if (!known) return;
    const storage = localStorageOrThrow();
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
      .filter((key): key is string => Boolean(key?.startsWith(PROFILE_STORAGE_PREFIX)));
    for (const key of keys) {
      const rest = key.slice(PROFILE_STORAGE_PREFIX.length);
      const separator = rest.indexOf(":");
      const accountId = separator < 0 ? rest : rest.slice(0, separator);
      if (!known.has(accountId)) storage.removeItem(key);
    }
  } catch {
    // Corrupt account data must not break startup; repair stays user-driven.
  }
}

/** Pictures, episodes and songs of profiles that no longer exist. */
export async function sweepOrphanAssets(store?: AccountsStore): Promise<void> {
  const known = keptProfileIds(store);
  if (!known) return;
  await Promise.all([sweepOrphanAvatarAssets([...known]), sweepOrphanDownloads(known)]);
}

export function isProfilePickerRequired(): boolean {
  const status = getAccountsStatus();
  if (status.corrupt) return false;
  return status.accounts.some((account) => account.kind === "account") && status.current.kind === "guest";
}

export function updateCurrentProfile(changes: { displayName?: string; email?: string; avatar?: ProfileAvatar }, expectedAccountId?: string): LocalAccount {
  const store = readStore();
  const id = store.activeAccountId ?? store.guestAccountId;
  if (expectedAccountId !== undefined && expectedAccountId !== id) {
    throw new Error("The active profile changed before this update could be saved.");
  }
  const current = store.accounts.find((account) => account.id === id);
  if (!current) throw new AccountsCorruptError(localStorageOrThrow().getItem(ACCOUNTS_STORAGE_KEY));
  const displayName = changes.displayName !== undefined ? normalizeDisplayName(changes.displayName) : current.displayName;
  if (changes.displayName !== undefined) {
    const displayNameError = validateDisplayName(changes.displayName.trim());
    if (displayNameError) throw new Error(displayNameError);
  }
  const email = (changes.email ?? current.email).trim();
  const emailError = validateOptionalEmail(email);
  if (emailError) throw new Error(emailError);
  const emailNormalized = normalizeEmail(email);
  if (emailNormalized && store.accounts.some((account) => account.id !== id && account.emailNormalized === emailNormalized)) throw emailTaken();
  if (changes.avatar && !validAvatar(changes.avatar)) throw new Error("Choose a supported avatar.");
  const updated = {
    ...current,
    displayName,
    email,
    emailNormalized,
    // Only regenerate the generated initials; a chosen or uploaded avatar must survive a rename.
    avatar: changes.avatar ?? (changes.displayName && current.avatar.kind === "initials"
      ? createInitialAvatar(displayName, email)
      : current.avatar),
  };
  withStore((latest) => ({
    ...latest,
    accounts: latest.accounts.map((item) => item.id === id ? updated : item),
  }));
  return cloneAccount(updated);
}

export function repairCorruptAccounts(): AccountsStore {
  const storage = localStorageOrThrow();
  const raw = storage.getItem(ACCOUNTS_STORAGE_KEY);
  if (raw === null) return initializeAccounts();
  const backupKey = REPAIR_BACKUP_PREFIX + Date.now();
  const guest = makeGuest();
  const store: AccountsStore = {
    version: 1,
    activeAccountId: null,
    guestAccountId: GUEST_ACCOUNT_ID,
    accounts: [guest, ...salvageAccounts(raw)],
    migrationComplete: true,
  };
  try {
    storage.setItem(backupKey, raw);
    if (storage.getItem(backupKey) !== raw) throw new Error("Could not verify the preserved account backup.");
    for (const key of LEGACY_KEYS) {
      const value = storage.getItem(key);
      if (value === null) continue;
      const target = PROFILE_STORAGE_PREFIX + GUEST_ACCOUNT_ID + ":" + key.slice(3);
      // Copy legacy data only into an empty guest slot. Once the guest has
      // its own data, that newer copy wins and must not fail the repair.
      if (storage.getItem(target) === null) {
        storage.setItem(target, value);
        if (storage.getItem(target) !== value) throw new Error("Legacy data could not be verified.");
      }
      if (key === "a3:preferences") {
        const deviceKey = "a3:device:preferences";
        const deviceValue = migrationDevicePreferences(value);
        if (storage.getItem(deviceKey) === null) storage.setItem(deviceKey, deviceValue);
        if (storage.getItem(deviceKey) !== deviceValue) throw new Error("Device preferences could not be verified.");
      }
    }
    persistStore(store);
    return cloneStore(store);
  } catch {
    throw new Error("Repair could not be completed. The original account record and all legacy data were preserved.");
  }
}

export function resetAccountsForTests(): void {
  volatileStore = null;
  failedAttempts.clear();
}

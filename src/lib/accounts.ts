export const ACCOUNTS_STORAGE_KEY = "a3:accounts";
export const ACCOUNT_CHANGE_EVENT = "anime3rb:accounts-change";
export const FLUSH_PROGRESS_EVENT = "anime3rb:flush-progress";
export const GUEST_ACCOUNT_ID = "guest";
export const PROFILE_STORAGE_PREFIX = "a3:account:";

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
const PASSWORD_ITERATIONS = 210_000;
const PASSWORD_SALT_BYTES = 16;
const PASSWORD_HASH_BYTES = 32;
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
  | { kind: "image"; dataUrl: string };

export type PasswordCredential = {
  iterations: number;
  salt: string;
  hash: string;
};

export type LocalAccount = {
  id: string;
  kind: "account" | "guest";
  email: string;
  emailNormalized: string;
  displayName: string;
  avatar: ProfileAvatar;
  password: PasswordCredential | null;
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
  return globalThis.localStorage;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneAccount(account: LocalAccount): LocalAccount {
  return { ...account, avatar: { ...account.avatar }, password: account.password ? { ...account.password } : null };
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

function base64ToBytes(value: string): Uint8Array | null {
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
  if (
    !Number.isSafeInteger(credential.iterations) ||
    credential.iterations < 1 ||
    credential.iterations > 2_000_000
  ) return false;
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
  return value.kind === "image" && typeof value.dataUrl === "string" && isAllowedAvatarDataUrl(value.dataUrl);
}

function validAccount(value: unknown): value is LocalAccount {
  if (!isRecord(value) || typeof value.id !== "string" || !/^[a-z0-9-]{1,64}$/i.test(value.id)) return false;
  if (value.kind !== "account" && value.kind !== "guest") return false;
  if (typeof value.email !== "string" || typeof value.emailNormalized !== "string" ||
      typeof value.displayName !== "string" || !value.displayName.trim() ||
      !validAvatar(value.avatar) || typeof value.createdAt !== "number" ||
      !Number.isFinite(value.createdAt) || typeof value.lastLoginAt !== "number" ||
      !Number.isFinite(value.lastLoginAt)) return false;
  if (value.kind === "guest") return value.id === GUEST_ACCOUNT_ID && value.password === null;
  if (!value.emailNormalized || value.emailNormalized !== normalizeEmail(value.email) || validateEmail(value.email) !== null) return false;
  if (!isRecord(value.password) ||
      Object.keys(value.password).sort().join(",") !== "hash,iterations,salt" ||
      typeof value.password.salt !== "string" || typeof value.password.hash !== "string" ||
      typeof value.password.iterations !== "number" ||
      !Number.isSafeInteger(value.password.iterations) ||
      value.password.iterations !== PASSWORD_ITERATIONS ||
      !base64ToBytes(value.password.salt) || base64ToBytes(value.password.salt)?.length !== PASSWORD_SALT_BYTES ||
      !base64ToBytes(value.password.hash) || base64ToBytes(value.password.hash)?.length !== PASSWORD_HASH_BYTES) return false;
  return true;
}

function decodeStore(raw: string): AccountsStore {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AccountsCorruptError(raw);
  }
  if (!isRecord(parsed) || parsed.version !== 1 || parsed.migrationComplete !== true ||
      parsed.guestAccountId !== GUEST_ACCOUNT_ID || !Array.isArray(parsed.accounts) ||
      (parsed.activeAccountId !== null && typeof parsed.activeAccountId !== "string") ||
      !parsed.accounts.every(validAccount)) {
    throw new AccountsCorruptError(raw);
  }
  const accounts = parsed.accounts as LocalAccount[];
  if (accounts.filter((account) => account.kind === "guest").length !== 1 ||
      new Set(accounts.map((account) => account.id)).size !== accounts.length ||
      new Set(accounts.filter((account) => account.kind === "account").map((account) => account.emailNormalized)).size !==
        accounts.filter((account) => account.kind === "account").length ||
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
  let locale: "en" | "ar" = "en";
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value) && isRecord(value.preferences)) {
      if (value.preferences.theme === "light" || value.preferences.theme === "dark" || value.preferences.theme === "system") {
        theme = value.preferences.theme;
      }
      if (value.preferences.locale === "en" || value.preferences.locale === "ar") locale = value.preferences.locale;
    }
  } catch {
    // The original value is still copied byte-for-byte into the guest profile.
  }
  return JSON.stringify({ schemaVersion: 1, preferences: { theme, locale } });
}

let volatileStore: AccountsStore | null = null;

function emitAccountsChanged(): void {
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
  emitAccountsChanged();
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
      if (!PROFILE_KEYS.has(key)) return storage.getItem(key);
      return storage.getItem(PROFILE_STORAGE_PREFIX + accountId + ":" + key.slice(3));
    },
    setItem(key: string, value: string) {
      if (!PROFILE_KEYS.has(key)) {
        storage.setItem(key, value);
        return;
      }
      const current = readStore();
      const activeId = current.activeAccountId ?? current.guestAccountId;
      if (activeId !== accountId || !current.accounts.some((account) => account.id === accountId)) {
        throw new Error("The active profile changed before this data could be saved.");
      }
      try {
        storage.setItem(PROFILE_STORAGE_PREFIX + accountId + ":" + key.slice(3), value);
      } catch {
        throw new Error("Device storage is full. Free some space before saving profile data.");
      }
    },
    removeItem(key: string) {
      if (!PROFILE_KEYS.has(key)) {
        storage.removeItem(key);
        return;
      }
      const current = readStore();
      const activeId = current.activeAccountId ?? current.guestAccountId;
      if (activeId !== accountId || !current.accounts.some((account) => account.id === accountId)) {
        throw new Error("The active profile changed before this data could be removed.");
      }
      storage.removeItem(PROFILE_STORAGE_PREFIX + accountId + ":" + key.slice(3));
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

export async function createAccount(input: {
  displayName?: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Promise<LocalAccount> {
  const emailError = validateEmail(input.email);
  if (emailError) throw new Error(emailError);
  const passwordError = validatePassword(input.password);
  if (passwordError) throw new Error(passwordError);
  if (input.password !== input.confirmPassword) throw new Error("Passwords do not match.");
  const email = input.email.trim();
  const emailNormalized = normalizeEmail(email);
  const displayName = input.displayName?.trim() || email.split("@")[0];
  if (displayName.length > 60) throw new Error("Display name must be 60 characters or fewer.");

  const initial = readStore();
  const initialActiveId = initial.activeAccountId ?? initial.guestAccountId;
  if (initial.accounts.some((account) => account.kind === "account" && account.emailNormalized === emailNormalized)) {
    throw new Error("An account with this email already exists.");
  }
  flushActiveAccountProgress();
  const password = await hashPassword(input.password);
  const account: LocalAccount = {
    id: globalThis.crypto.randomUUID(),
    kind: "account",
    email,
    emailNormalized,
    displayName,
    avatar: createInitialAvatar(displayName, email),
    password,
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
  };
  try {
    const latest = readStore();
    if (latest.accounts.some((item) => item.kind === "account" && item.emailNormalized === emailNormalized)) {
      throw new Error("An account with this email already exists.");
    }
    if ((latest.activeAccountId ?? latest.guestAccountId) !== initialActiveId) {
      flushActiveAccountProgress();
    }
    persistStore({
      ...latest,
      activeAccountId: account.id,
      accounts: [...latest.accounts, account],
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("already exists")) throw error;
    throw error instanceof Error && error.message.startsWith("Could not save")
      ? error
      : new Error("Could not create the account. Check the device's available storage and try again.");
  }
  return cloneAccount(account);
}

const failedAttempts = new Map<string, number>();

async function failureDelay(key: string): Promise<void> {
  const failures = Math.min(7, (failedAttempts.get(key) ?? 0) + 1);
  failedAttempts.set(key, failures);
  await new Promise((resolve) => window.setTimeout(resolve, Math.min(2_000, 300 * failures)));
}

export async function signIn(email: string, password: string): Promise<LocalAccount> {
  const normalized = normalizeEmail(email);
  const account = readStore().accounts.find((item) =>
    item.kind === "account" && item.emailNormalized === normalized
  );
  const valid = account?.password
    ? await verifyPassword(password, account.password)
    : (await verifyPassword(password, DUMMY_CREDENTIAL), false);
  if (!valid || !account) {
    await failureDelay(normalized || "unknown");
    throw new Error(GENERIC_SIGN_IN_ERROR);
  }
  failedAttempts.delete(normalized);
  const latest = readStore();
  const latestAccount = latest.accounts.find((item) => item.id === account.id && item.kind === "account");
  if (!latestAccount?.password ||
      latestAccount.password.salt !== account.password?.salt ||
      latestAccount.password.hash !== account.password?.hash ||
      latestAccount.password.iterations !== account.password?.iterations) {
    throw new Error(GENERIC_SIGN_IN_ERROR);
  }
  if ((latest.activeAccountId ?? latest.guestAccountId) !== account.id) flushActiveAccountProgress();
  const updated = { ...latestAccount, lastLoginAt: Date.now() };
  persistStore({
    ...latest,
    activeAccountId: account.id,
    accounts: latest.accounts.map((item) => item.id === account.id ? updated : item),
  });
  return cloneAccount(updated);
}

export function signOut(): void {
  flushActiveAccountProgress();
  const store = readStore();
  if (store.activeAccountId === null) return;
  withStore((current) => ({ ...current, activeAccountId: null }));
}

export async function deleteCurrentAccount(password: string, confirmed: boolean): Promise<void> {
  const store = readStore();
  if (!confirmed) throw new Error("Confirm that you understand this deletion is permanent.");
  if (!store.activeAccountId) throw new Error("The guest profile cannot be deleted.");
  const current = store.accounts.find((account) => account.id === store.activeAccountId);
  if (!current?.password || !(await verifyPassword(password, current.password))) {
    throw new Error(GENERIC_SIGN_IN_ERROR);
  }
  const latest = readStore();
  const latestCurrent = latest.accounts.find((account) => account.id === current.id && account.kind === "account");
  if (latest.activeAccountId !== current.id || !latestCurrent?.password ||
      latestCurrent.password.salt !== current.password.salt ||
      latestCurrent.password.hash !== current.password.hash) {
    throw new Error("The active profile changed. Select the account again before deleting it.");
  }
  flushActiveAccountProgress();
  const updated: AccountsStore = {
    ...latest,
    activeAccountId: null,
    accounts: latest.accounts.filter((account) => account.id !== current.id),
  };
  persistStore(updated);
  const prefix = PROFILE_STORAGE_PREFIX + current.id + ":";
  const storage = localStorageOrThrow();
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => Boolean(key?.startsWith(prefix)));
  for (const key of keys) storage.removeItem(key);
  emitAccountsChanged();
}

export function updateCurrentProfile(changes: { displayName?: string; avatar?: ProfileAvatar }, expectedAccountId?: string): LocalAccount {
  const store = readStore();
  const id = store.activeAccountId ?? store.guestAccountId;
  if (expectedAccountId !== undefined && expectedAccountId !== id) {
    throw new Error("The active profile changed before this update could be saved.");
  }
  const current = store.accounts.find((account) => account.id === id);
  if (!current) throw new AccountsCorruptError(localStorageOrThrow().getItem(ACCOUNTS_STORAGE_KEY));
  const displayName = changes.displayName?.trim() ?? current.displayName;
  if (!displayName || displayName.length > 60) throw new Error("Display name must be between 1 and 60 characters.");
  if (changes.avatar && !validAvatar(changes.avatar)) throw new Error("Choose a supported image under 100 KB.");
  const updated = {
    ...current,
    displayName,
    avatar: changes.avatar ?? (changes.displayName ? createInitialAvatar(displayName, current.email) : current.avatar),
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
  const backupKey = ACCOUNTS_STORAGE_KEY + ":repair-backup:" + Date.now();
  const guest = makeGuest();
  const store: AccountsStore = {
    version: 1,
    activeAccountId: null,
    guestAccountId: GUEST_ACCOUNT_ID,
    accounts: [guest],
    migrationComplete: true,
  };
  try {
    storage.setItem(backupKey, raw);
    if (storage.getItem(backupKey) !== raw) throw new Error("Could not verify the preserved account backup.");
    for (const key of LEGACY_KEYS) {
      const value = storage.getItem(key);
      if (value === null) continue;
      const target = PROFILE_STORAGE_PREFIX + GUEST_ACCOUNT_ID + ":" + key.slice(3);
      if (storage.getItem(target) === null) storage.setItem(target, value);
      if (storage.getItem(target) !== value) throw new Error("Legacy data could not be verified.");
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

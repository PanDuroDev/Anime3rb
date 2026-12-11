/**
 * Binary profile assets live in IndexedDB, not localStorage, so account
 * backups stay small and the small synchronous quota is not exhausted.
 */
export const ASSETS_DB_NAME = "a3-assets";
export const ASSETS_STORE_NAME = "assets";
export const AVATAR_ASSET_PREFIX = "avatar:";
export const AVATAR_POSTER_PREFIX = "avatar-poster:";
export const PICKER_BACKGROUND_KEY = "picker-background";
export const PICKER_BACKGROUND_POSTER_KEY = "picker-background-poster";
export const ASSET_CHANGED_EVENT = "anime3rb:asset-changed";

function notifyAssetChanged(key: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ASSET_CHANGED_EVENT, { detail: key }));
}

export type StoredAsset = {
  key: string;
  blob: Blob;
  mime: string;
  width: number;
  height: number;
  animated: boolean;
  updatedAt: number;
};

function indexedDbAvailable(): boolean {
  return typeof globalThis.indexedDB !== "undefined";
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Asset storage request failed."));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("Asset storage transaction failed."));
    transaction.onabort = () => reject(transaction.error ?? new Error("Asset storage transaction was aborted."));
  });
}

let databasePromise: Promise<IDBDatabase> | null = null;

export function openAssetsDatabase(): Promise<IDBDatabase> {
  if (!indexedDbAvailable()) {
    return Promise.reject(new Error("IndexedDB is unavailable on this device."));
  }
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = globalThis.indexedDB.open(ASSETS_DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(ASSETS_STORE_NAME)) {
        database.createObjectStore(ASSETS_STORE_NAME, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      databasePromise = null;
      reject(request.error ?? new Error("Could not open asset storage."));
    };
    request.onblocked = () => {
      databasePromise = null;
      reject(new Error("Asset storage is blocked by another window."));
    };
  });
  return databasePromise;
}

export async function putAsset(asset: StoredAsset): Promise<void> {
  const database = await openAssetsDatabase();
  const transaction = database.transaction(ASSETS_STORE_NAME, "readwrite");
  transaction.objectStore(ASSETS_STORE_NAME).put(asset);
  await transactionDone(transaction);
  notifyAssetChanged(asset.key);
}

export async function getAsset(key: string): Promise<StoredAsset | null> {
  try {
    const database = await openAssetsDatabase();
    const transaction = database.transaction(ASSETS_STORE_NAME, "readonly");
    const value = await requestResult(transaction.objectStore(ASSETS_STORE_NAME).get(key));
    return (value as StoredAsset | undefined) ?? null;
  } catch {
    return null;
  }
}

export async function deleteAsset(key: string): Promise<void> {
  try {
    const database = await openAssetsDatabase();
    const transaction = database.transaction(ASSETS_STORE_NAME, "readwrite");
    transaction.objectStore(ASSETS_STORE_NAME).delete(key);
    await transactionDone(transaction);
    notifyAssetChanged(key);
  } catch {
    // A missing asset must never block sign-out or account deletion.
  }
}

export async function listAssetKeys(): Promise<string[]> {
  try {
    const database = await openAssetsDatabase();
    const transaction = database.transaction(ASSETS_STORE_NAME, "readonly");
    const keys = await requestResult(transaction.objectStore(ASSETS_STORE_NAME).getAllKeys());
    return keys.map(String);
  } catch {
    return [];
  }
}

export function avatarAssetKey(accountId: string): string {
  return AVATAR_ASSET_PREFIX + accountId;
}

export function avatarPosterKey(accountId: string): string {
  return AVATAR_POSTER_PREFIX + accountId;
}

export async function deleteAvatarAssets(accountId: string): Promise<void> {
  await Promise.all([
    deleteAsset(avatarAssetKey(accountId)),
    deleteAsset(avatarPosterKey(accountId)),
  ]);
}

/** Remove avatar/posters whose account record no longer exists. */
export async function sweepOrphanAvatarAssets(accountIds: readonly string[]): Promise<void> {
  const keep = new Set(accountIds);
  const keys = await listAssetKeys();
  await Promise.all(keys
    .filter((key) => key.startsWith(AVATAR_ASSET_PREFIX) || key.startsWith(AVATAR_POSTER_PREFIX))
    .filter((key) => {
      const prefix = key.startsWith(AVATAR_ASSET_PREFIX) ? AVATAR_ASSET_PREFIX : AVATAR_POSTER_PREFIX;
      return !keep.has(key.slice(prefix.length));
    })
    .map((key) => deleteAsset(key)));
}

export async function setPickerBackground(
  asset: Omit<StoredAsset, "key">,
  poster?: Omit<StoredAsset, "key"> | null,
): Promise<void> {
  await putAsset({ ...asset, key: PICKER_BACKGROUND_KEY });
  if (poster) await putAsset({ ...poster, key: PICKER_BACKGROUND_POSTER_KEY });
  else await deleteAsset(PICKER_BACKGROUND_POSTER_KEY);
}

export async function getPickerBackground(): Promise<StoredAsset | null> {
  return getAsset(PICKER_BACKGROUND_KEY);
}

export async function getPickerBackgroundPoster(): Promise<StoredAsset | null> {
  return getAsset(PICKER_BACKGROUND_POSTER_KEY);
}

export async function resetPickerBackground(): Promise<void> {
  await Promise.all([
    deleteAsset(PICKER_BACKGROUND_KEY),
    deleteAsset(PICKER_BACKGROUND_POSTER_KEY),
  ]);
}

export function resetAssetsForTests(): void {
  databasePromise = null;
}

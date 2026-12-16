/**
 * A small IndexedDB store for things kept on this device. Every record has a
 * `keyPath` and the `accountId` of the profile that kept it.
 */
export function deviceStore(name: string, store: string, keyPath = "key") {
  const open = (): Promise<IDBDatabase> =>
    new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        reject(new Error("This device can't keep downloads."));
        return;
      }
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(store, { keyPath }).createIndex("accountId", "accountId");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error("Downloads are unavailable."));
    });

  /** Resolves once the change is really on disk, not only asked for. */
  return async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const change = db.transaction(store, mode);
        const request = run(change.objectStore(store));
        const failed = () => {
          const error = change.error ?? request.error;
          reject(error?.name === "QuotaExceededError"
            ? new Error("There isn't enough space on this device.")
            : error ?? new Error("Downloads are unavailable."));
        };
        change.oncomplete = () => resolve(request.result);
        change.onerror = failed;
        change.onabort = failed;
      });
    } finally {
      db.close();
    }
  };
}

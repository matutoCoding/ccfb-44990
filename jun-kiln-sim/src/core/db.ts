/**
 * IndexedDB 轻量封装：所有库表共用一个 DB，keyPath = id。
 * 纯 promise 接口，写操作即落盘，刷新不丢。
 */
const DB_NAME = 'jun-kiln-sim';
const DB_VERSION = 1;

export const STORES = {
  recipes: 'recipes',
  vessels: 'vessels',
  curves: 'curves',
  slots: 'slots',
  simRuns: 'simRuns',
  reports: 'reports',
  meta: 'meta',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const idb = {
  async getAll<T>(store: string): Promise<T[]> {
    return tx<T[]>(store, 'readonly', (s) => s.getAll());
  },
  async get<T>(store: string, id: string): Promise<T | undefined> {
    return tx<T | undefined>(store, 'readonly', (s) => s.get(id));
  },
  async put<T extends { id: string }>(store: string, value: T): Promise<T> {
    await tx(store, 'readwrite', (s) => s.put(value));
    return value;
  },
  async bulkPut<T extends { id: string }>(store: string, values: T[]): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      for (const v of values) s.put(v);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
  async remove(store: string, id: string): Promise<void> {
    await tx(store, 'readwrite', (s) => s.delete(id));
  },
  async clear(store: string): Promise<void> {
    await tx(store, 'readwrite', (s) => s.clear());
  },
  async count(store: string): Promise<number> {
    return tx<number>(store, 'readonly', (s) => s.count());
  },
};

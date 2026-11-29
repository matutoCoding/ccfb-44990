// ============================================================================
// IndexedDB 轻量 Promise 封装 —— 釉方 / 器型 / 窑炉 / 曲线 / 对比记录
// ============================================================================

import type { StoreName } from './types';

const DB_NAME = 'jun-glaze-sim';
const DB_VERSION = 1;

export const ALL_STORES: StoreName[] = [
  'recipes',
  'shapes',
  'kilns',
  'curves',
  'comparisons',
];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ALL_STORES) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(
  store: StoreName,
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const idb = {
  async put<T extends { id: string }>(store: StoreName, value: T): Promise<void> {
    await tx(store, 'readwrite', (s) => s.put(value));
  },

  async get<T>(store: StoreName, id: string): Promise<T | undefined> {
    return tx<T | undefined>(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
  },

  async getAll<T>(store: StoreName): Promise<T[]> {
    return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
  },

  async delete(store: StoreName, id: string): Promise<void> {
    await tx(store, 'readwrite', (s) => s.delete(id));
  },

  async clear(store: StoreName): Promise<void> {
    await tx(store, 'readwrite', (s) => s.clear());
  },

  async bulkPut<T extends { id: string }>(store: StoreName, items: T[]): Promise<void> {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      for (const item of items) s.put(item);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },
};

export function makeId(prefix: string): string {
  // 不依赖 Math.random：时间戳 + 计数器，足够本地唯一且可复现
  makeId.counter = (makeId.counter + 1) >>> 0;
  return `${prefix}_${Date.now().toString(36)}_${makeId.counter.toString(36)}`;
}
makeId.counter = 0;

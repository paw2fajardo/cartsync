import { describe, it, expect, vi } from 'vitest';
import type { GroceryItem } from '../src/types';

describe('Issue #12: concurrent saveItem dual-writes in idb.ts', () => {
  it('preserves all concurrently saved items in both IndexedDB and localStorage', async () => {
    vi.resetModules();

    // Minimal in-memory IndexedDB mock with async microtask completion
    const stores = new Map<string, Map<string, any>>();
    const ensureStore = (name: string) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return stores.get(name)!;
    };
    ['lists', 'items', 'autoListRules', 'meta', 'device_item_history'].forEach(ensureStore);

    const makeRequest = (exec: () => any) => {
      const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
      queueMicrotask(() => {
        try {
          req.result = exec();
          if (req.onsuccess) req.onsuccess({ target: req });
        } catch (err) {
          req.error = err;
          if (req.onerror) req.onerror({ target: req });
        }
      });
      return req;
    };

    const mockDb = {
      objectStoreNames: { contains: (name: string) => stores.has(name) },
      createObjectStore: (name: string) => {
        ensureStore(name);
        return {
          indexNames: { contains: () => true },
          createIndex: () => {},
        };
      },
      transaction: (storeNames: string | string[]) => {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const tx: any = {
          oncomplete: null,
          onerror: null,
          error: null,
          objectStore: (name: string) => {
            const store = ensureStore(name);
            return {
              put: (val: any) =>
                makeRequest(() => {
                  store.set(val.id, val);
                  return val.id;
                }),
              delete: (id: string) =>
                makeRequest(() => {
                  store.delete(id);
                  return undefined;
                }),
              getAll: () => makeRequest(() => Array.from(store.values())),
            };
          },
        };
        void names;
        queueMicrotask(() => {
          if (tx.oncomplete) tx.oncomplete();
        });
        return tx;
      },
    };

    const mockIndexedDB = {
      open: () => {
        const req: any = { result: mockDb, error: null, onupgradeneeded: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          if (req.onsuccess) req.onsuccess({ target: req });
        });
        return req;
      },
    };

    const origWindow = (globalThis as any).window;
    const origLocalStorage = (globalThis as any).localStorage;
    const lsMap = new Map<string, string>();
    const mockLS = {
      getItem: (k: string) => lsMap.get(k) ?? null,
      setItem: (k: string, v: string) => lsMap.set(k, v),
      removeItem: (k: string) => lsMap.delete(k),
      clear: () => lsMap.clear(),
    };

    (globalThis as any).window = { indexedDB: mockIndexedDB };
    (globalThis as any).localStorage = mockLS;

    try {
      const idb = await import('../src/storage/idb');
      const now = Date.now();
      const itemsToSave: GroceryItem[] = Array.from({ length: 10 }, (_, idx) => ({
        id: `concurrent_${idx}`,
        listId: 'list_supermarket',
        name: `Item ${idx}`,
        quantity: 1,
        category: 'Produce',
        completed: false,
        createdAt: now + idx,
        updatedAt: now + idx,
      }));

      await Promise.all(itemsToSave.map((item) => idb.saveItem(item)));

      const idbItems = await idb.getAllItems();
      const lsItems = idb.getCachedItems();

      expect(idbItems).toHaveLength(10);
      expect(lsItems).toHaveLength(10);
      for (const item of itemsToSave) {
        expect(idbItems.some((i) => i.id === item.id)).toBe(true);
        expect(lsItems.some((i) => i.id === item.id)).toBe(true);
      }
    } finally {
      (globalThis as any).window = origWindow;
      (globalThis as any).localStorage = origLocalStorage;
    }
  });
});

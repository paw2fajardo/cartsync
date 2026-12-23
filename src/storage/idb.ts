import { GroceryItem, GroceryList, AutoListRule, DeviceItemHistory } from '../types';

const DB_NAME = 'cartsync_db';
const DB_VERSION = 3;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      reject(new Error('IndexedDB is not supported'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event: IDBVersionChangeEvent) => {
      const db = (event.target as IDBOpenDBRequest).result;

      if (!db.objectStoreNames.contains('lists')) {
        db.createObjectStore('lists', { keyPath: 'id' });
      }

      let itemStore: IDBObjectStore;
      if (!db.objectStoreNames.contains('items')) {
        itemStore = db.createObjectStore('items', { keyPath: 'id' });
        itemStore.createIndex('listId', 'listId', { unique: false });
        itemStore.createIndex('completed', 'completed', { unique: false });
      } else {
        itemStore = (event.target as IDBOpenDBRequest).transaction!.objectStore('items');
      }

      if (!itemStore.indexNames.contains('status')) {
        itemStore.createIndex('status', 'status', { unique: false });
      }
      if (!itemStore.indexNames.contains('isUnavailableRevert')) {
        itemStore.createIndex('isUnavailableRevert', 'isUnavailableRevert', { unique: false });
      }

      if (!db.objectStoreNames.contains('autoListRules')) {
        db.createObjectStore('autoListRules', { keyPath: 'id' });
      }

      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains('device_item_history')) {
        const histStore = db.createObjectStore('device_item_history', { keyPath: 'id' });
        histStore.createIndex('device_clean_lookup', ['deviceName', 'cleanName'], { unique: true });
        histStore.createIndex('deviceName', 'deviceName', { unique: false });
      }
    };

    request.onsuccess = () => {
      resolve(request.result);
    };

    request.onerror = () => {
      reject(request.error);
    };
  });

  return dbPromise;
}


// Fallback to localStorage if IndexedDB is blocked in some environments
export const LS_LISTS_KEY = 'cartsync_lists_v1';
export const LS_ITEMS_KEY = 'cartsync_items_v1';
export const LS_RULES_KEY = 'cartsync_auto_list_rules_v1';
export const LS_INITIALIZED_KEY = 'cartsync_storage_initialized_v1';

const lsWriteQueues = new Map<string, Promise<void>>();

function enqueueLocalStorageWrite(key: string, updater: () => Promise<void> | void): Promise<void> {
  const prev = lsWriteQueues.get(key) ?? Promise.resolve();
  const next = prev
    .then(() => updater())
    .catch(() => {
      // Keep the per-key queue alive if a write fails
    });
  lsWriteQueues.set(key, next);
  return next;
}

export function getCachedLists(): GroceryList[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LS_LISTS_KEY) : null;
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function getCachedItems(): GroceryItem[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LS_ITEMS_KEY) : null;
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function getCachedRules(): AutoListRule[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LS_RULES_KEY) : null;
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function getAllLists(): Promise<GroceryList[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('lists', 'readonly');
      const store = tx.objectStore('lists');
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for lists:', err);
    const raw = localStorage.getItem(LS_LISTS_KEY);
    return raw ? JSON.parse(raw) : [];
  }
}

export async function saveList(list: GroceryList): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('lists', 'readwrite');
      const store = tx.objectStore('lists');
      const request = store.put(list);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for saveList:', err);
  }

  // Dual-write to localStorage for instant backup & sync consistency
  await enqueueLocalStorageWrite(LS_LISTS_KEY, async () => {
    try {
      const lists = await getAllLists();
      const idx = lists.findIndex((l) => l.id === list.id);
      if (idx >= 0) {
        lists[idx] = list;
      } else {
        lists.push(list);
      }
      localStorage.setItem(LS_LISTS_KEY, JSON.stringify(lists));
    } catch (_) {}
  });
}

export async function deleteListFromStorage(listId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['lists', 'items'], 'readwrite');
      const listStore = tx.objectStore('lists');
      listStore.delete(listId);

      // Also delete associated items
      const itemStore = tx.objectStore('items');
      const index = itemStore.index('listId');
      const request = index.openCursor(IDBKeyRange.only(listId));
      request.onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue>).result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for deleteList:', err);
  }

  try {
    const raw = localStorage.getItem(LS_LISTS_KEY);
    if (raw) {
      const lists: GroceryList[] = JSON.parse(raw);
      localStorage.setItem(LS_LISTS_KEY, JSON.stringify(lists.filter((l) => l.id !== listId)));
    }
    const rawItems = localStorage.getItem(LS_ITEMS_KEY);
    if (rawItems) {
      const items: GroceryItem[] = JSON.parse(rawItems);
      localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(items.filter((i) => i.listId !== listId)));
    }
  } catch (_) {}
}

export async function getAllItems(): Promise<GroceryItem[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('items', 'readonly');
      const store = tx.objectStore('items');
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for items:', err);
    const raw = localStorage.getItem(LS_ITEMS_KEY);
    return raw ? JSON.parse(raw) : [];
  }
}

export async function saveItem(item: GroceryItem): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('items', 'readwrite');
      const store = tx.objectStore('items');
      const request = store.put(item);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for saveItem:', err);
  }

  await enqueueLocalStorageWrite(LS_ITEMS_KEY, async () => {
    try {
      const items = await getAllItems();
      const idx = items.findIndex((i) => i.id === item.id);
      if (idx >= 0) {
        items[idx] = item;
      } else {
        items.push(item);
      }
      localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(items));
    } catch (_) {}
  });
}

export async function deleteItemFromStorage(itemId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('items', 'readwrite');
      const store = tx.objectStore('items');
      const request = store.delete(itemId);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for deleteItem:', err);
  }

  try {
    const raw = localStorage.getItem(LS_ITEMS_KEY);
    if (raw) {
      const items: GroceryItem[] = JSON.parse(raw);
      localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(items.filter((i) => i.id !== itemId)));
    }
  } catch (_) {}
}

export async function getAllAutoListRules(): Promise<AutoListRule[]> {
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('autoListRules', 'readonly');
      const store = tx.objectStore('autoListRules');
      const request = store.getAll();
      request.onsuccess = () => resolve(request.result || []);
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for autoListRules:', err);
    const raw = localStorage.getItem(LS_RULES_KEY);
    return raw ? JSON.parse(raw) : [];
  }
}

export async function saveAutoListRule(rule: AutoListRule): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('autoListRules', 'readwrite');
      const store = tx.objectStore('autoListRules');
      const request = store.put(rule);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for saveAutoListRule:', err);
  }

  await enqueueLocalStorageWrite(LS_RULES_KEY, async () => {
    try {
      const rules = await getAllAutoListRules();
      const idx = rules.findIndex((r) => r.id === rule.id);
      if (idx >= 0) {
        rules[idx] = rule;
      } else {
        rules.push(rule);
      }
      localStorage.setItem(LS_RULES_KEY, JSON.stringify(rules));
    } catch (_) {}
  });
}

export async function deleteAutoListRuleFromStorage(ruleId: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('autoListRules', 'readwrite');
      const store = tx.objectStore('autoListRules');
      const request = store.delete(ruleId);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for deleteAutoListRule:', err);
  }

  try {
    const raw = localStorage.getItem(LS_RULES_KEY);
    if (raw) {
      const rules: AutoListRule[] = JSON.parse(raw);
      localStorage.setItem(LS_RULES_KEY, JSON.stringify(rules.filter((r) => r.id !== ruleId)));
    }
  } catch (_) {}
}

export const LS_HISTORY_KEY = 'cartsync_device_item_history_v1';

export function getCachedHistory(deviceName?: string): DeviceItemHistory[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LS_HISTORY_KEY) : null;
    const all: DeviceItemHistory[] = raw ? JSON.parse(raw) : [];
    if (!deviceName) return all;
    const target = deviceName.trim().toLowerCase();
    return all.filter((h) => (h.deviceName || '').trim().toLowerCase() === target);
  } catch {
    return [];
  }
}

export async function getDeviceHistoryFromStorage(deviceName: string): Promise<DeviceItemHistory[]> {
  if (!deviceName) return [];
  const target = deviceName.trim().toLowerCase();
  try {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('device_item_history', 'readonly');
      const store = tx.objectStore('device_item_history');
      const request = store.getAll();
      request.onsuccess = () => {
        const all: DeviceItemHistory[] = request.result || [];
        const records = all.filter((h) => (h.deviceName || '').trim().toLowerCase() === target);
        records.sort((a, b) => b.lastCompletedAt - a.lastCompletedAt);
        resolve(records);
      };
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for getDeviceHistoryFromStorage:', err);
    return getCachedHistory(deviceName);
  }
}

export async function saveDeviceHistoryItem(item: DeviceItemHistory): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('device_item_history', 'readwrite');
      const store = tx.objectStore('device_item_history');
      const request = store.put(item);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for saveDeviceHistoryItem:', err);
  }

  try {
    const all = getCachedHistory();
    const idx = all.findIndex((h) => h.id === item.id || (h.deviceName === item.deviceName && h.cleanName === item.cleanName));
    if (idx >= 0) {
      all[idx] = item;
    } else {
      all.unshift(item);
    }
    localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(all));
  } catch (_) {}
}

export async function saveDeviceHistoryBatch(items: DeviceItemHistory[]): Promise<void> {
  if (!items || items.length === 0) return;
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('device_item_history', 'readwrite');
      const store = tx.objectStore('device_item_history');
      items.forEach((item) => store.put(item));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for saveDeviceHistoryBatch:', err);
  }

  try {
    const all = getCachedHistory();
    const map = new Map<string, DeviceItemHistory>();
    all.forEach((h) => map.set(`${h.deviceName}:::${h.cleanName}`, h));
    items.forEach((h) => map.set(`${h.deviceName}:::${h.cleanName}`, h));
    localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(Array.from(map.values())));
  } catch (_) {}
}

export async function deleteDeviceHistoryItem(id: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('device_item_history', 'readwrite');
      const store = tx.objectStore('device_item_history');
      const request = store.delete(id);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
    });
  } catch (err) {
    console.warn('IDB fallback to localStorage for deleteDeviceHistoryItem:', err);
  }

  try {
    const all = getCachedHistory();
    const filtered = all.filter((h) => h.id !== id);
    localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(filtered));
  } catch (_) {}
}

export async function bulkSaveData(
  lists: GroceryList[],
  items: GroceryItem[],
  autoListRules?: AutoListRule[],
  deviceItemHistory?: DeviceItemHistory[]
): Promise<void> {
  try {
    const db = await openDB();
    const storeNames: string[] = ['lists', 'items'];
    if (autoListRules) storeNames.push('autoListRules');
    if (deviceItemHistory) storeNames.push('device_item_history');

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      const listStore = tx.objectStore('lists');
      const itemStore = tx.objectStore('items');

      lists.forEach((list) => listStore.put(list));
      items.forEach((item) => itemStore.put(item));

      if (autoListRules) {
        const ruleStore = tx.objectStore('autoListRules');
        autoListRules.forEach((rule) => ruleStore.put(rule));
      }

      if (deviceItemHistory) {
        const histStore = tx.objectStore('device_item_history');
        deviceItemHistory.forEach((h) => histStore.put(h));
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IDB bulkSaveData fallback:', err);
  }

  try {
    localStorage.setItem(LS_LISTS_KEY, JSON.stringify(lists));
    localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(items));
    if (autoListRules) {
      localStorage.setItem(LS_RULES_KEY, JSON.stringify(autoListRules));
    }
    if (deviceItemHistory) {
      localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(deviceItemHistory));
    }
  } catch (_) {}
}

/**
 * Completely purges existing local lists, items, and autoListRules, then replaces
 * them cleanly with the authoritative server state.
 */
export async function purgeAndReplaceLocalData(
  lists: GroceryList[],
  items: GroceryItem[],
  autoListRules?: AutoListRule[],
  deviceItemHistory?: DeviceItemHistory[]
): Promise<void> {
  try {
    const db = await openDB();
    const storeNames: string[] = ['lists', 'items'];
    if (autoListRules) storeNames.push('autoListRules');
    if (deviceItemHistory) storeNames.push('device_item_history');

    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeNames, 'readwrite');
      const listStore = tx.objectStore('lists');
      const itemStore = tx.objectStore('items');

      // Purge current contents completely
      listStore.clear();
      itemStore.clear();
      if (autoListRules) {
        const ruleStore = tx.objectStore('autoListRules');
        ruleStore.clear();
        autoListRules.forEach((rule) => ruleStore.put(rule));
      }

      lists.forEach((list) => listStore.put(list));
      items.forEach((item) => itemStore.put(item));

      if (deviceItemHistory) {
        const histStore = tx.objectStore('device_item_history');
        histStore.clear();
        deviceItemHistory.forEach((h) => histStore.put(h));
      }

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (err) {
    console.warn('IDB purgeAndReplaceLocalData fallback:', err);
  }

  try {
    localStorage.setItem(LS_LISTS_KEY, JSON.stringify(lists));
    localStorage.setItem(LS_ITEMS_KEY, JSON.stringify(items));
    if (autoListRules) {
      localStorage.setItem(LS_RULES_KEY, JSON.stringify(autoListRules));
    }
    if (deviceItemHistory) {
      localStorage.setItem(LS_HISTORY_KEY, JSON.stringify(deviceItemHistory));
    }
  } catch (_) {}
}

// ==========================================
// Persistent Offline Outbox Queue
// ==========================================
export const LS_OUTBOX_KEY = 'cartsync_offline_outbox_v1';

export interface OutboxItem {
  id: string; // unique outbox task id
  type:
    | 'ITEM_UPSERT'
    | 'ITEM_DELETE'
    | 'LIST_UPSERT'
    | 'LIST_DELETE'
    | 'FINISH_SHOPPING_BATCH'
    | 'AUTO_LIST_RULE_UPSERT'
    | 'AUTO_LIST_RULE_DELETE'
    | 'HOUSEHOLD_NAME_UPDATE'
    | 'ADMIN_PIN_UPDATE'
    | 'DEVICE_DELETE';
  payload: any;
  createdAt: number;
}

export type OutboxEntry = OutboxItem;

export function getOutbox(): OutboxItem[] {
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem(LS_OUTBOX_KEY) : null;
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function addToOutbox(item: Omit<OutboxItem, 'id' | 'createdAt'>): OutboxItem {
  const fullItem: OutboxItem = {
    ...item,
    id: `outbox_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
    createdAt: Date.now(),
  };
  try {
    const queue = getOutbox();
    // Cap outbox at 200 actions to avoid unbounded storage
    if (queue.length > 200) {
      queue.shift();
    }
    queue.push(fullItem);
    localStorage.setItem(LS_OUTBOX_KEY, JSON.stringify(queue));
  } catch (_) {}
  return fullItem;
}

export function removeFromOutbox(outboxId: string): void {
  try {
    const queue = getOutbox();
    const filtered = queue.filter((o) => o.id !== outboxId);
    localStorage.setItem(LS_OUTBOX_KEY, JSON.stringify(filtered));
  } catch (_) {}
}

export function clearOutbox(): void {
  try {
    localStorage.removeItem(LS_OUTBOX_KEY);
  } catch (_) {}
}

// ==========================================
// Persistent Delete Tombstones
// ==========================================
export const LS_DELETED_TOMBSTONES_KEY = 'cartsync_deleted_tombstones_v1';
const TOMBSTONE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function readTombstoneMap(): Record<string, number> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = localStorage.getItem(LS_DELETED_TOMBSTONES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const now = Date.now();
      const map: Record<string, number> = {};
      for (const id of parsed) {
        if (typeof id === 'string') map[id] = now;
      }
      return map;
    }
    if (parsed && typeof parsed === 'object') {
      const now = Date.now();
      const map: Record<string, number> = {};
      for (const [id, ts] of Object.entries(parsed)) {
        if (typeof ts === 'number' && now - ts < TOMBSTONE_TTL_MS) {
          map[id] = ts;
        }
      }
      return map;
    }
    return {};
  } catch {
    return {};
  }
}

function writeTombstoneMap(map: Record<string, number>): void {
  try {
    if (typeof window === 'undefined') return;
    if (Object.keys(map).length === 0) {
      localStorage.removeItem(LS_DELETED_TOMBSTONES_KEY);
    } else {
      localStorage.setItem(LS_DELETED_TOMBSTONES_KEY, JSON.stringify(map));
    }
  } catch (_) {}
}

export function getDeletedTombstones(): string[] {
  return Object.keys(readTombstoneMap());
}

export function addDeletedTombstone(itemId: string): void {
  if (!itemId) return;
  const map = readTombstoneMap();
  map[itemId] = Date.now();
  writeTombstoneMap(map);
}

export function removeDeletedTombstone(itemId: string): void {
  if (!itemId) return;
  const map = readTombstoneMap();
  if (itemId in map) {
    delete map[itemId];
    writeTombstoneMap(map);
  }
}

export function pruneDeletedTombstones(confirmedAbsentIds: string[]): void {
  if (!confirmedAbsentIds || confirmedAbsentIds.length === 0) return;
  const map = readTombstoneMap();
  let changed = false;
  for (const id of confirmedAbsentIds) {
    if (id in map) {
      delete map[id];
      changed = true;
    }
  }
  if (changed) {
    writeTombstoneMap(map);
  }
}



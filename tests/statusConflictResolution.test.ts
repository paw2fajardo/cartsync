// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs';
import { resolveItemConflict } from '../src/utils/conflictResolver';
import { CartSyncDatabase } from '../server/db.js';
import { GroceryItem } from '../src/types';

describe('Status & UnavailableBy Timestamp-Based Conflict Resolution', () => {
  const baseTime = 1700000000000;
  const testDbPath = path.resolve(__dirname, '../server/test-status-conflict.db');
  let db: CartSyncDatabase;

  const baseItem: GroceryItem = {
    id: 'item_milk_1',
    listId: 'list_supermarket',
    name: 'Whole Milk',
    quantity: 1,
    unit: 'gal',
    category: 'Dairy',
    note: '',
    completed: false,
    completedAt: null,
    completedBy: null,
    addedBy: {
      deviceId: 'dev_user_a',
      deviceName: 'User A Phone',
      color: '#10b981',
    },
    createdAt: baseTime,
    updatedAt: baseTime,
    status: 'active',
    isUnavailableRevert: false,
    unavailableBy: null,
    unavailableAt: null,
  };

  function cleanupDbFiles() {
    for (const ext of ['', '-wal', '-shm']) {
      const f = testDbPath + ext;
      if (fs.existsSync(f)) {
        try {
          fs.unlinkSync(f);
        } catch (_) {}
      }
    }
  }

  beforeEach(() => {
    cleanupDbFiles();
    db = new CartSyncDatabase(testDbPath);
    db.upsertList({
      id: 'list_supermarket',
      name: 'Supermarket',
      createdAt: baseTime,
      updatedAt: baseTime,
      createdBy: { deviceId: 'dev_user_a', deviceName: 'User A Phone' },
    });
  });

  afterEach(() => {
    if (db) {
      try {
        db.close();
      } catch (_) {}
    }
    cleanupDbFiles();
  });

  function mergeOnServer(existing: GroceryItem, incoming: GroceryItem) {
    db.upsertItem(existing);
    db.upsertItem(incoming);
    return db.getItem(existing.id);
  }

  it('stale status: active payload does NOT overwrite newer status: unavailable', () => {
    const unavailableItem: GroceryItem = {
      ...baseItem,
      status: 'unavailable',
      unavailableBy: 'User B Phone',
      unavailableAt: baseTime + 2000,
      updatedAt: baseTime + 2000,
    };
    const staleActiveItem: GroceryItem = {
      ...baseItem,
      status: 'active',
      unavailableBy: null,
      unavailableAt: null,
      updatedAt: baseTime + 1000,
    };

    const clientMerged = resolveItemConflict(unavailableItem, staleActiveItem);
    const serverMerged = mergeOnServer(unavailableItem, staleActiveItem);

    for (const merged of [clientMerged, serverMerged]) {
      expect(merged.status).toBe('unavailable');
      expect(merged.unavailableBy).toBe('User B Phone');
      expect(merged.unavailableAt).toBe(baseTime + 2000);
    }
  });

  it('newer status: active (restored) payload DOES overwrite older status: unavailable', () => {
    const unavailableItem: GroceryItem = {
      ...baseItem,
      status: 'unavailable',
      unavailableBy: 'User B Phone',
      unavailableAt: baseTime + 1000,
      updatedAt: baseTime + 1000,
    };
    const restoredActiveItem: GroceryItem = {
      ...baseItem,
      status: 'active',
      isUnavailableRevert: true,
      unavailableBy: null,
      unavailableAt: null,
      updatedAt: baseTime + 3000,
    };

    const clientMerged = resolveItemConflict(unavailableItem, restoredActiveItem);
    const serverMerged = mergeOnServer(unavailableItem, restoredActiveItem);

    for (const merged of [clientMerged, serverMerged]) {
      expect(merged.status).toBe('active');
      expect(merged.isUnavailableRevert).toBe(true);
      expect(merged.unavailableBy).toBeNull();
      expect(merged.unavailableAt).toBeNull();
    }
  });

  it('newer status: unavailable wins over older status: active', () => {
    const activeItem: GroceryItem = {
      ...baseItem,
      status: 'active',
      unavailableBy: null,
      unavailableAt: null,
      updatedAt: baseTime + 1000,
    };
    const unavailableItem: GroceryItem = {
      ...baseItem,
      status: 'unavailable',
      unavailableBy: 'User C Phone',
      unavailableAt: baseTime + 2500,
      updatedAt: baseTime + 2500,
    };

    const clientMerged = resolveItemConflict(activeItem, unavailableItem);
    const serverMerged = mergeOnServer(activeItem, unavailableItem);

    for (const merged of [clientMerged, serverMerged]) {
      expect(merged.status).toBe('unavailable');
      expect(merged.unavailableBy).toBe('User C Phone');
      expect(merged.unavailableAt).toBe(baseTime + 2500);
    }
  });

  it('unavailableBy and unavailableAt follow the newer unavailable transition when both are unavailable', () => {
    const olderUnavailable: GroceryItem = {
      ...baseItem,
      status: 'unavailable',
      unavailableBy: 'User A Phone',
      unavailableAt: baseTime + 1000,
      updatedAt: baseTime + 1000,
    };
    const newerUnavailable: GroceryItem = {
      ...baseItem,
      status: 'unavailable',
      unavailableBy: 'User B Phone',
      unavailableAt: baseTime + 3000,
      updatedAt: baseTime + 3000,
    };

    const clientMerged = resolveItemConflict(olderUnavailable, newerUnavailable);
    const serverMerged = mergeOnServer(olderUnavailable, newerUnavailable);

    for (const merged of [clientMerged, serverMerged]) {
      expect(merged.status).toBe('unavailable');
      expect(merged.unavailableBy).toBe('User B Phone');
      expect(merged.unavailableAt).toBe(baseTime + 3000);
    }

    // Reversed order: stale unavailable incoming does not overwrite newer unavailable
    const clientRev = resolveItemConflict(newerUnavailable, olderUnavailable);
    const serverRev = mergeOnServer(newerUnavailable, olderUnavailable);

    for (const merged of [clientRev, serverRev]) {
      expect(merged.status).toBe('unavailable');
      expect(merged.unavailableBy).toBe('User B Phone');
      expect(merged.unavailableAt).toBe(baseTime + 3000);
    }
  });
});

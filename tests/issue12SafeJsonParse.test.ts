// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
// @ts-expect-error server/db.js is ESM JS without type declarations
import { CartSyncDatabase, safeJsonParse } from '../server/db.js';

describe('Issue #12: safeJsonParse & corrupted SQLite JSON columns', () => {
  let tmpDir: string;
  let dbPath: string;
  let db: CartSyncDatabase;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cartsync-issue12-'));
    dbPath = path.join(tmpDir, 'test.db');
    db = new CartSyncDatabase(dbPath);
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('safeJsonParse parses valid JSON and falls back on malformed/empty input', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(safeJsonParse('{"a":1}', null, 'test')).toEqual({ a: 1 });
    expect(safeJsonParse(null, 'fallback', 'test')).toBe('fallback');
    expect(safeJsonParse('', [], 'test')).toEqual([]);
    expect(safeJsonParse('{not-valid-json', { ok: false }, 'item:1.added_by')).toEqual({ ok: false });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toContain('item:1.added_by');
  });

  it('getState, getItem, and getItems survive corrupted JSON columns', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const now = Date.now();
    db.db
      .prepare(
        `INSERT INTO items (id, list_id, name, quantity, category, completed, completed_by, added_by, contributors, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        'corrupt_item',
        'list_supermarket',
        'Corrupted Milk',
        1,
        'Dairy & Eggs',
        1,
        '{bad-completed-by',
        '{bad-added-by',
        '[bad-contributors',
        now,
        now
      );

    const state = db.getState();
    const stateItem = state.items.find((i: any) => i.id === 'corrupt_item');
    expect(stateItem).toBeDefined();
    expect(stateItem.completedBy).toBeNull();
    expect(stateItem.addedBy).toBeUndefined();
    expect(stateItem.contributors).toEqual([]);

    const singleItem = db.getItem('corrupt_item');
    expect(singleItem).toBeDefined();
    expect(singleItem.completedBy).toBeNull();
    expect(singleItem.addedBy).toBeUndefined();
    expect(singleItem.contributors).toEqual([]);

    const filteredItems = db.getItems({ listId: 'list_supermarket' });
    const found = filteredItems.find((i: any) => i.id === 'corrupt_item');
    expect(found).toBeDefined();
    expect(found.completedBy).toBeNull();
    expect(found.addedBy).toBeUndefined();
    expect(found.contributors).toEqual([]);

    expect(warnSpy).toHaveBeenCalled();
  });
});

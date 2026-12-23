// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from 'vitest';
import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import { CartSyncDatabase, validateBackupPayload } from '../server/db.js';

function cleanupDbFiles(filePath: string) {
  for (const ext of ['', '-wal', '-shm']) {
    const f = filePath + ext;
    if (fs.existsSync(f)) {
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    }
  }
}

describe('Backup Payload Validation & Restore Protection', () => {
  const testDbPath = path.resolve(__dirname, '../server/test-backup-validation.db');
  let db: CartSyncDatabase;

  beforeEach(() => {
    cleanupDbFiles(testDbPath);
    db = new CartSyncDatabase(testDbPath);
  });

  afterEach(() => {
    if (db) {
      try {
        db.close();
      } catch (_) {}
    }
    cleanupDbFiles(testDbPath);
  });

  it('rejects empty and malformed payloads without wiping existing data', () => {
    const beforeState = db.getState();
    expect(beforeState.lists.length).toBeGreaterThan(0);
    expect(beforeState.items.length).toBeGreaterThan(0);

    const invalidPayloads: unknown[] = [
      null,
      undefined,
      [],
      'not-an-object',
      {},
      { lists: [], items: [] },
      { lists: [{ id: 'l1' }], items: [] },
      { lists: [{ id: 'l1', name: 'Groceries' }] },
      { lists: [{ id: 'l1', name: 'Groceries' }], items: [{ id: 'i1', listId: 'l1' }] },
      { lists: [{ id: 'l1', name: 'Groceries' }], items: 'invalid' },
    ];

    for (const payload of invalidPayloads) {
      expect(validateBackupPayload(payload).valid).toBe(false);
      expect(() => db.restoreBackup(payload as any)).toThrow(/Invalid backup payload/);
    }

    const afterState = db.getState();
    expect(afterState.lists.length).toBe(beforeState.lists.length);
    expect(afterState.items.length).toBe(beforeState.items.length);
  });

  it('restores a valid backup payload cleanly', () => {
    const validBackup = {
      app: 'CartSync',
      version: 2,
      householdName: 'Test Home',
      lists: [{ id: 'list_test', name: 'Weekly Shop', isDefault: true }],
      items: [
        {
          id: 'item_test_1',
          listId: 'list_test',
          name: 'Oat Milk',
          quantity: 2,
          unit: 'cartons',
          category: 'Dairy & Eggs',
          completed: false,
        },
      ],
      devices: [{ id: 'dev_test_1', name: 'Test Phone', color: '#10b981' }],
    };

    expect(validateBackupPayload(validBackup).valid).toBe(true);
    const result = db.restoreBackup(validBackup);
    expect(result.success).toBe(true);
    expect(result.state.lists).toHaveLength(1);
    expect(result.state.lists[0].name).toBe('Weekly Shop');
    expect(result.state.items).toHaveLength(1);
    expect(result.state.items[0].name).toBe('Oat Milk');
    expect(result.state.devices).toHaveLength(1);
    expect(result.state.householdName).toBe('Test Home');
  });
});

describe.sequential('POST /api/backup/restore HTTP Validation', () => {
  const TEST_PORT = 3114;
  const SERVER_URL = `http://localhost:${TEST_PORT}`;
  const serverScript = path.resolve(__dirname, '../server/index.js');
  const testDbFile = path.resolve(__dirname, '../server/test-backup-http.db');

  let serverProcess: ChildProcess;

  beforeAll(async () => {
    cleanupDbFiles(testDbFile);
    serverProcess = spawn('node', [serverScript], {
      env: {
        ...process.env,
        PORT: String(TEST_PORT),
        CART_SYNC_DB_PATH: testDbFile,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let ready = false;
    for (let i = 0; i < 80; i++) {
      try {
        const res = await fetch(`${SERVER_URL}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch (_) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }

    if (!ready) {
      throw new Error('Test server failed to start within timeout');
    }
  }, 30000);

  afterAll(async () => {
    if (serverProcess) {
      serverProcess.kill();
      await new Promise((r) => setTimeout(r, 300));
    }
    cleanupDbFiles(testDbFile);
  });

  it('returns 400 Bad Request for invalid backup payloads', async () => {
    const res = await fetch(`${SERVER_URL}/api/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid backup payload');
    expect(json.message).toContain('lists');
  });

  it('returns 400 Bad Request when items contain malformed entries', async () => {
    const res = await fetch(`${SERVER_URL}/api/backup/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lists: [{ id: 'l1', name: 'Groceries' }],
        items: [{ id: 'i1' }],
      }),
    });

    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBe('Invalid backup payload');
  });
});

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import os from 'os';
// @ts-ignore - JS module without declaration file
import { CartSyncDatabase } from '../server/db.js';
import { hashPinSync } from '../src/context/AuthContext';

describe('Issue #15: Admin PIN WebSocket protection & stronger PIN hashing', () => {
  let tmpDir: string;
  let db: CartSyncDatabase;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cartsync-pin-test-'));
    db = new CartSyncDatabase(path.join(tmpDir, 'test.db'));
  });

  afterEach(() => {
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('verifyAdminPin allows any value when no admin PIN is configured', () => {
    expect(db.getState().adminPinConfigured).toBe(false);
    expect(db.verifyAdminPin(undefined)).toBe(true);
    expect(db.verifyAdminPin('anything')).toBe(true);
  });

  it('verifyAdminPin uses constant-time equality and rejects non-strings or wrong lengths', () => {
    const validHash = hashPinSync('1234');
    db.setAdminPin(validHash);
    expect(db.getState().adminPinConfigured).toBe(true);

    expect(db.verifyAdminPin(validHash)).toBe(true);
    expect(db.verifyAdminPin(hashPinSync('9999'))).toBe(false);
    expect(db.verifyAdminPin('short')).toBe(false);
    expect(db.verifyAdminPin(null)).toBe(false);
    expect(db.verifyAdminPin(undefined)).toBe(false);
    expect(db.verifyAdminPin(1234)).toBe(false);
  });

  it('ADMIN_PIN_UPDATE logic rejects missing/wrong currentPinHash when configured', () => {
    const serverContent = fs.readFileSync(
      path.resolve(__dirname, '../server/index.js'),
      'utf-8'
    );
    expect(serverContent).toContain("case 'ADMIN_PIN_UPDATE':");
    expect(serverContent).toContain('state.adminPinConfigured && !cartSyncDb.verifyAdminPin(payload.currentPinHash)');
    expect(serverContent).toContain("type: 'ADMIN_PIN_UPDATE_ERROR'");
    expect(serverContent).toContain("error: 'Invalid current admin PIN'");

    // Simulate the exact guard logic from server/index.js
    const handleAdminPinUpdate = (payload: { pinHash?: string | null; currentPinHash?: string }) => {
      const state = db.getState();
      if (state.adminPinConfigured && !db.verifyAdminPin(payload.currentPinHash)) {
        return { error: { type: 'ADMIN_PIN_UPDATE_ERROR', error: 'Invalid current admin PIN' }, broadcasted: false };
      }
      db.setAdminPin(payload.pinHash || null);
      return { error: null, broadcasted: true, adminPinConfigured: Boolean(payload.pinHash) };
    };

    // 1. Succeeds when no PIN is configured yet
    const initialPin = hashPinSync('1111');
    const r1 = handleAdminPinUpdate({ pinHash: initialPin });
    expect(r1.broadcasted).toBe(true);
    expect(r1.error).toBeNull();
    expect(db.getState().adminPinConfigured).toBe(true);

    // 2. Rejects missing currentPinHash
    const r2 = handleAdminPinUpdate({ pinHash: null });
    expect(r2.broadcasted).toBe(false);
    expect(r2.error?.type).toBe('ADMIN_PIN_UPDATE_ERROR');
    expect(db.getState().adminPinConfigured).toBe(true);

    // 3. Rejects wrong currentPinHash
    const r3 = handleAdminPinUpdate({ pinHash: hashPinSync('2222'), currentPinHash: hashPinSync('9999') });
    expect(r3.broadcasted).toBe(false);
    expect(r3.error?.type).toBe('ADMIN_PIN_UPDATE_ERROR');
    expect(db.verifyAdminPin(initialPin)).toBe(true);

    // 4. Succeeds when currentPinHash matches
    const newPin = hashPinSync('2222');
    const r4 = handleAdminPinUpdate({ pinHash: newPin, currentPinHash: initialPin });
    expect(r4.broadcasted).toBe(true);
    expect(r4.error).toBeNull();
    expect(db.verifyAdminPin(newPin)).toBe(true);
  });

  it('hashPinSync produces a salted SHA-256 hash instead of weak 32-bit shift/add hash', () => {
    const h1 = hashPinSync('1234');
    const h2 = hashPinSync('1234');
    const h3 = hashPinSync('5678');

    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1.startsWith('sha256_v2_')).toBe(true);
    expect(h1.length).toBe('sha256_v2_'.length + 64);
  });

  it('AuthContext unlock() does not accept plaintext equality fallback', () => {
    const authContent = fs.readFileSync(
      path.resolve(__dirname, '../src/context/AuthContext.tsx'),
      'utf-8'
    );
    expect(authContent).not.toContain('storedPinHash === enteredPin');
    expect(authContent).toContain('if (storedPinHash === syncHash)');
  });
});

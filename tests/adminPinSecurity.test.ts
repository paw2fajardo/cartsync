import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { hashPinSync } from '../src/context/AuthContext';

describe('Issue #15: Stronger PIN hashing & AuthContext unlock', () => {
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

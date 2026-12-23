import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { verifyBiometrics } from '../src/utils/biometrics';

function toBase64Url(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeClientDataJSON(data: Record<string, unknown>): ArrayBuffer {
  return new TextEncoder().encode(JSON.stringify(data)).buffer;
}

describe('verifyBiometrics assertion validation', () => {
  const originalCredentials = navigator.credentials;
  const originalPublicKeyCredential = window.PublicKeyCredential;

  beforeEach(() => {
    localStorage.setItem('cartsync_biometric_credential_id', btoa('test-cred-id'));
    localStorage.setItem('cartsync_biometric_enabled_v1', 'true');
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: class PublicKeyCredential {},
      configurable: true,
    });
  });

  afterEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, 'credentials', {
      value: originalCredentials,
      configurable: true,
    });
    Object.defineProperty(window, 'PublicKeyCredential', {
      value: originalPublicKeyCredential,
      configurable: true,
    });
    vi.restoreAllMocks();
  });

  function mockCredentialsGet(
    builder: (challenge: Uint8Array) => PublicKeyCredential | null
  ) {
    Object.defineProperty(navigator, 'credentials', {
      value: {
        get: vi.fn(async (options: CredentialRequestOptions) => {
          const challenge = options.publicKey?.challenge as Uint8Array;
          return builder(challenge);
        }),
      },
      configurable: true,
    });
  }

  it('accepts a valid assertion matching challenge, type, origin, and non-empty fields', async () => {
    mockCredentialsGet((challenge) => ({
      id: 'cred-1',
      rawId: new Uint8Array([1, 2, 3]).buffer,
      type: 'public-key',
      authenticatorAttachment: 'platform',
      getClientExtensionResults: () => ({}),
      toJSON: () => ({}),
      response: {
        clientDataJSON: makeClientDataJSON({
          type: 'webauthn.get',
          challenge: toBase64Url(challenge),
          origin: window.location.origin,
        }),
        authenticatorData: new Uint8Array([1, 2, 3, 4]).buffer,
        signature: new Uint8Array([5, 6, 7, 8]).buffer,
        userHandle: null,
      },
    } as unknown as PublicKeyCredential));

    const result = await verifyBiometrics();
    expect(result).toEqual({ success: true });
  });

  it('rejects an assertion with a mismatched challenge', async () => {
    mockCredentialsGet(() => ({
      id: 'cred-1',
      response: {
        clientDataJSON: makeClientDataJSON({
          type: 'webauthn.get',
          challenge: 'wrong-challenge',
          origin: window.location.origin,
        }),
        authenticatorData: new Uint8Array([1, 2]).buffer,
        signature: new Uint8Array([3, 4]).buffer,
      },
    } as unknown as PublicKeyCredential));

    const result = await verifyBiometrics();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/challenge/i);
  });

  it('rejects an assertion with the wrong type', async () => {
    mockCredentialsGet((challenge) => ({
      id: 'cred-1',
      response: {
        clientDataJSON: makeClientDataJSON({
          type: 'webauthn.create',
          challenge: toBase64Url(challenge),
          origin: window.location.origin,
        }),
        authenticatorData: new Uint8Array([1, 2]).buffer,
        signature: new Uint8Array([3, 4]).buffer,
      },
    } as unknown as PublicKeyCredential));

    const result = await verifyBiometrics();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/type/i);
  });

  it('rejects an assertion with the wrong origin', async () => {
    mockCredentialsGet((challenge) => ({
      id: 'cred-1',
      response: {
        clientDataJSON: makeClientDataJSON({
          type: 'webauthn.get',
          challenge: toBase64Url(challenge),
          origin: 'https://evil.example',
        }),
        authenticatorData: new Uint8Array([1, 2]).buffer,
        signature: new Uint8Array([3, 4]).buffer,
      },
    } as unknown as PublicKeyCredential));

    const result = await verifyBiometrics();
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/origin/i);
  });

  it('rejects an assertion with missing or empty signature or authenticatorData', async () => {
    mockCredentialsGet((challenge) => ({
      id: 'cred-1',
      response: {
        clientDataJSON: makeClientDataJSON({
          type: 'webauthn.get',
          challenge: toBase64Url(challenge),
          origin: window.location.origin,
        }),
        authenticatorData: new Uint8Array([]).buffer,
        signature: new Uint8Array([3, 4]).buffer,
      },
    } as unknown as PublicKeyCredential));

    const missingAuthData = await verifyBiometrics();
    expect(missingAuthData.success).toBe(false);

    mockCredentialsGet((challenge) => ({
      id: 'cred-1',
      response: {
        clientDataJSON: makeClientDataJSON({
          type: 'webauthn.get',
          challenge: toBase64Url(challenge),
          origin: window.location.origin,
        }),
        authenticatorData: new Uint8Array([1, 2]).buffer,
        signature: new Uint8Array([]).buffer,
      },
    } as unknown as PublicKeyCredential));

    const missingSig = await verifyBiometrics();
    expect(missingSig.success).toBe(false);
  });
});

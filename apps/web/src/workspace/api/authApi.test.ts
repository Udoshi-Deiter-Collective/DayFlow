import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  b64UrlToBytes,
  bytesToB64Url,
  createAuthApi,
  inferNameFromEmail,
  methodLabel,
  runBrowserPasskeyLogin,
} from './authApi';
import { RelayClient } from './relayClient';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('authApi & WebAuthn helpers', () => {
  it('round-trips base64url encoding without padding or URL-unsafe characters', () => {
    const sample = new Uint8Array([0, 1, 2, 62, 63, 250, 251, 252, 253, 254, 255]);
    const encoded = bytesToB64Url(sample);
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(encoded).not.toContain('=');
    expect(Array.from(b64UrlToBytes(encoded))).toEqual(Array.from(sample));
  });

  it('infers display names and method labels consistently with Alpha', () => {
    expect(inferNameFromEmail('maya.lin@example.com')).toBe('Maya lin');
    expect(inferNameFromEmail('')).toBe('Member');
    expect(methodLabel('passkey', true)).toBe('Passkey');
    expect(methodLabel('email', false)).toBe('Email (local preview)');
    expect(methodLabel('guest', false)).toBe('Local only (no account)');
  });

  it('sends expected Relay paths and JSON bodies for email, device, and TOTP flows', async () => {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    const client = new RelayClient({
      getAccessToken: () => 'tok-123',
      fetchImpl: async (input, init) => {
        calls.push({
          url: String(input),
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
        });
        if (String(input) === '/v1/auth/email/start') {
          return jsonResponse({ challengeId: 'ch-1' });
        }
        return jsonResponse({ ok: true, devices: [], events: [] });
      },
    });
    const api = createAuthApi(client);

    const started = await api.startEmailAuth({
      email: 'alex@example.com',
      intent: 'request-account',
      firstName: 'Alex',
    });
    expect(started.challengeId).toBe('ch-1');
    await api.approveDevice('dev-9', '123-456');
    await api.disableTotp('654321');
    await api.deletePasskey('pk/1');

    expect(calls).toEqual([
      {
        url: '/v1/auth/email/start',
        method: 'POST',
        body: { email: 'alex@example.com', intent: 'request-account', firstName: 'Alex' },
      },
      {
        url: '/v1/devices/approve',
        method: 'POST',
        body: { deviceId: 'dev-9', verificationCode: '123-456' },
      },
      {
        url: '/v1/auth/totp',
        method: 'DELETE',
        body: { code: '654321' },
      },
      {
        url: '/v1/auth/passkeys/pk%2F1',
        method: 'DELETE',
        body: undefined,
      },
    ]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('sends the proof of an identity check only when there is one', async () => {
    const calls: unknown[] = [];
    const api = createAuthApi(
      new RelayClient({
        fetchImpl: async (input, init) => {
          const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
          calls.push([init?.method ?? 'GET', String(input), body]);
          return jsonResponse({});
        },
      }),
    );
    await api.enrollTotp();
    await api.enrollTotp('p1');
    await api.getPasskeyRegisterOptions('p2');
    await api.deletePasskey('pk', 'p3');
    await api.cancelTotpSetup('s1');
    await api.openStepUp('passkey.add');
    await api.sendStepUpEmail('c1');
    await api.verifyStepUp('c1', { method: 'totp', code: '123456' });
    expect(calls).toEqual([
      ['POST', '/v1/auth/totp/enroll', undefined],
      ['POST', '/v1/auth/totp/enroll', { stepUpProof: 'p1' }],
      ['POST', '/v1/auth/passkey/register/options', { stepUpProof: 'p2' }],
      ['DELETE', '/v1/auth/passkeys/pk', { stepUpProof: 'p3' }],
      ['DELETE', '/v1/auth/totp/enroll', { setupId: 's1' }],
      ['POST', '/v1/auth/step-up', { purpose: 'passkey.add' }],
      ['POST', '/v1/auth/step-up/email/start', { checkId: 'c1' }],
      ['POST', '/v1/auth/step-up/verify', { checkId: 'c1', method: 'totp', code: '123456' }],
    ]);
  });

  it('strips empty transports, attaches AbortSignal, and surfaces SecurityError in runBrowserPasskeyLogin', async () => {
    let capturedOptions: CredentialRequestOptions | undefined;
    const origWindow = (globalThis as { window?: unknown }).window;
    const origCredentials = Object.getOwnPropertyDescriptor(navigator, 'credentials');

    try {
      const targetWindow = (origWindow ?? {}) as { PublicKeyCredential?: unknown };
      const origPKC = targetWindow.PublicKeyCredential;
      targetWindow.PublicKeyCredential = function MockPKC() {};
      if (!origWindow) {
        (globalThis as { window?: unknown }).window = targetWindow;
      }
      Object.defineProperty(navigator, 'credentials', {
        configurable: true,
        value: {
          get: async (opts: CredentialRequestOptions) => {
            capturedOptions = opts;
            const err = new Error('Origin mismatch');
            err.name = 'SecurityError';
            throw err;
          },
        },
      });

      const client = new RelayClient({
        fetchImpl: async () =>
          jsonResponse({
            challengeId: 'ch-passkey-1',
            options: {
              rpId: 'www.dayflow.my',
              challenge: 'AQID',
              timeout: 60000,
              userVerification: 'preferred',
              allowCredentials: [{ id: 'BAUG', type: 'public-key', transports: [] }],
            },
          }),
      });
      const api = createAuthApi(client);

      await expect(runBrowserPasskeyLogin(api, 'alex@example.com')).rejects.toThrow(
        /canonical HTTPS address/i,
      );
      expect(capturedOptions?.signal).toBeInstanceOf(AbortSignal);
      const allow = capturedOptions?.publicKey?.allowCredentials;
      expect(allow).toHaveLength(1);
      expect(allow?.[0]).not.toHaveProperty('transports');

      if (origPKC === undefined) {
        delete targetWindow.PublicKeyCredential;
      } else {
        targetWindow.PublicKeyCredential = origPKC;
      }
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      }
      if (origCredentials) {
        Object.defineProperty(navigator, 'credentials', origCredentials);
      }
    }
  });
});

import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  constantTimeEqualHex,
  decryptSecret,
  encryptSecret,
  generateDek,
  hmacDigest,
  unwrapDek,
  wrapDek,
} from './envelope.js';

describe('envelope encryption and keyed HMAC digests', () => {
  it('wraps and unwraps a per-account DEK bound to accountId', () => {
    const masterKey = randomBytes(32);
    const dek = generateDek();
    const wrapped = wrapDek(masterKey, dek, 'acct_01');

    expect(unwrapDek(masterKey, wrapped, 'acct_01')).toEqual(dek);
    // Wrong accountId (AAD mismatch) must fail authentication
    expect(() => unwrapDek(masterKey, wrapped, 'acct_02')).toThrow();
    // Wrong master key must fail authentication
    expect(() => unwrapDek(randomBytes(32), wrapped, 'acct_01')).toThrow();
    // Bit-flip tamper must fail authentication
    const tampered = Buffer.from(wrapped);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff;
    expect(() => unwrapDek(masterKey, tampered, 'acct_01')).toThrow();
  });

  it('encrypts and decrypts secret material bound to accountId and purpose', () => {
    const dek = generateDek();
    const secret = Buffer.from('JBSWY3DPEHPK3PXP', 'utf8');
    const sealed = encryptSecret(dek, secret, 'acct_01', 'totp');

    expect(decryptSecret(dek, sealed, 'acct_01', 'totp')).toEqual(secret);
    expect(() => decryptSecret(dek, sealed, 'acct_01', 'other')).toThrow();
    expect(() => decryptSecret(dek, sealed, 'acct_02', 'totp')).toThrow();
  });

  it('produces deterministic keyed HMAC digests with constant-time comparison', () => {
    const key = randomBytes(32);
    const d1 = hmacDigest(key, 'token-value');
    const d2 = hmacDigest(key, 'token-value');
    const d3 = hmacDigest(key, 'different-token');
    expect(constantTimeEqualHex(d1, d2)).toBe(true);
    expect(constantTimeEqualHex(d1, d3)).toBe(false);
    expect(constantTimeEqualHex(d1, 'short')).toBe(false);
  });
});

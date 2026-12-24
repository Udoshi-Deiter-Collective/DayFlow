import { describe, expect, it } from 'vitest';
import type { AccountProfileResponse } from '../api/authApi';
import { RelayApiError } from '../api/relayClient';
import { addFailure, lastPasskeyQuestion, passkeyDates } from './passkeyTexts';

const browserError = (name: string): Error =>
  new Error('Passkey creation failed.', { cause: new DOMException('', name) });

describe('addFailure', () => {
  it('tells a device that has a passkey, a stopped request and other failures apart', () => {
    const exists = addFailure(browserError('InvalidStateError'));
    expect(exists.kind).toBe('exists');
    expect(exists.text).toContain('This device already has a DayFlow passkey. Nothing was added');
    expect(addFailure(new RelayApiError(409, 'PASSKEY_ALREADY_REGISTERED', 'x')).kind).toBe(
      'exists',
    );
    for (const name of ['NotAllowedError', 'AbortError']) {
      expect(addFailure(browserError(name)).kind).toBe('stopped');
    }
    expect(addFailure(browserError('SecurityError')).kind).toBe('other');
    const limited = addFailure(new RelayApiError(429, 'RATE_LIMITED', 'Wait an hour.'));
    expect(limited).toEqual({ kind: 'other', text: 'No passkey was added. Wait an hour.' });
  });
});

describe('lastPasskeyQuestion', () => {
  const profile = (over: Partial<AccountProfileResponse> = {}): AccountProfileResponse => ({
    account: { id: 'a', email: 'owner@example.com', displayName: 'Owner', emailVerified: true },
    identities: [],
    passkeys: [],
    totpEnabled: false,
    totpRecoveryCodesRemaining: 0,
    ...over,
  });

  it('names every way that is left', () => {
    const text = lastPasskeyQuestion(
      profile({ identities: [{ provider: 'google' }, { provider: 'github' }], totpEnabled: true }),
      { email: true, oauth: { google: true, github: false } },
    );
    expect(text).toContain('a code sent to owner@example.com or your Google account');
    expect(text).not.toContain('GitHub');
    expect(text).toContain('it cannot sign you in by itself');
  });

  it('warns when nothing is left, also with an authenticator', () => {
    const text = lastPasskeyQuestion(profile({ totpEnabled: true }), { email: false });
    expect(text).toContain('Nothing else is left to sign in with');
    expect(text).toContain('Add another passkey first');
  });
});

it('shows when a passkey was added and used', () => {
  const added = { id: '1', label: 'Chrome on Linux', createdAt: '2026-12-24T10:00:00Z' };
  expect(passkeyDates(added)).toMatch(/^Added .*2026/);
  expect(passkeyDates(added)).not.toContain('used');
  expect(passkeyDates({ ...added, lastUsedAt: null })).toContain('Not used yet');
  expect(passkeyDates({ ...added, lastUsedAt: '2026-12-25T10:00:00Z' })).toMatch(
    /Last used .*2026/,
  );
});

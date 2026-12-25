import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RelaySession, SessionResult } from '../contract.js';
import { type FakeRelay, fakeRelay } from '../fakes.test-support.js';
import { isCertainEnd, readSessionAnswer, SIGN_IN_ENDS } from '../local/relay-answer.js';
import { createMatrixFetch } from './matrix-fetch.js';
import { createTokenKeeper, type SessionEnd, type TokenKeeper } from './token-keeper.js';

const MINUTE = 60_000;
const session = (over: Partial<RelaySession> = {}): RelaySession => ({
  homeserverUrl: 'https://matrix.test',
  userId: '@ann:test',
  deviceId: 'd1',
  accessToken: 'a1',
  refreshToken: 'r1',
  expiresAt: new Date(Date.now() + 15 * MINUTE).toISOString(),
  ...over,
});
const renewedTokens = (n: number): Response =>
  Response.json({ access_token: `a${n}`, refresh_token: `r${n}`, expires_in_ms: 15 * MINUTE });
const refused = (): Response => Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 });

const network = vi.fn<typeof fetch>();
let keeper: TokenKeeper;
const ends: SessionEnd[] = [];
const passedOn: string[] = [];

const start = (relay: FakeRelay, first = session()): TokenKeeper => {
  keeper = createTokenKeeper({
    session: first,
    relay,
    now: Date.now,
    onToken: (token) => passedOn.push(token),
    onEnd: (end) => ends.push(end),
  });
  return keeper;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', network);
  network.mockReset();
  ends.length = 0;
  passedOn.length = 0;
});
afterEach(() => {
  keeper?.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('renewal', () => {
  it('happens at two thirds of the lifetime, each time with the newest refresh token', async () => {
    network.mockResolvedValueOnce(renewedTokens(2)).mockResolvedValueOnce(renewedTokens(3));
    start(fakeRelay());
    await vi.advanceTimersByTimeAsync(10 * MINUTE - 1);
    expect(network).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(keeper.accessToken()).toBe('a2');
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(passedOn).toEqual(['a2', 'a3']);
    expect(network.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"refresh_token":"r1"}',
      '{"refresh_token":"r2"}',
    ]);
  });

  it('is not repeated without pause when the clock of the browser is wrong', async () => {
    network.mockImplementation(async () => renewedTokens(2));
    start(fakeRelay(), session({ expiresAt: new Date(0).toISOString() }));
    await vi.advanceTimersByTimeAsync(29_000);
    expect(network).not.toHaveBeenCalled();
  });

  it('happens once for ten requests that fail at the same time', async () => {
    start(fakeRelay());
    network.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/refresh')) return renewedTokens(2);
      const isNew = new Headers(init?.headers).get('Authorization') === 'Bearer a2';
      return isNew ? Response.json({}) : refused();
    });
    const matrixFetch = createMatrixFetch(
      'https://matrix.test',
      keeper,
      new AbortController().signal,
      { check: async () => undefined, answered: () => undefined },
    );
    const answers = await Promise.all(
      Array.from({ length: 10 }, () =>
        matrixFetch('https://matrix.test/_matrix/client/v3/sync', {
          headers: { Authorization: 'Bearer a1' },
        }),
      ),
    );
    expect(answers.every((a) => a.ok)).toBe(true);
    expect(network.mock.calls.filter(([url]) => String(url).endsWith('/refresh'))).toHaveLength(1);
  });

  it('asks the relay for the same device when the server refuses', async () => {
    network.mockResolvedValue(refused());
    const relay = fakeRelay({ kind: 'session', session: session({ accessToken: 'a9' }) });
    expect(await start(relay).renewAfter('a1')).toBe('a9');
    expect(relay.asked).toEqual(['d1']);
    expect(ends).toEqual([]);
  });

  it('does not go on with another device', async () => {
    network.mockResolvedValue(refused());
    start(fakeRelay({ kind: 'session', session: session({ deviceId: 'd2' }) }));
    expect(await keeper.renewAfter('a1')).toBeNull();
    expect(ends).toEqual(['mismatch']);
  });

  it('stops with the keeper, also when an answer is still on its way', async () => {
    let answer: (r: Response) => void = () => undefined;
    network.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const waiting = start(fakeRelay()).renewAfter('a1');
    keeper.stop();
    answer(renewedTokens(2));
    expect(await waiting).toBeNull();
    expect(keeper.accessToken()).toBeNull();
    expect([passedOn, ends]).toEqual([[], []]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('an outage ends nothing', () => {
  const outages: readonly [string, () => Promise<Response>][] = [
    ['503', async () => Response.json({}, { status: 503 })],
    ['429', async () => Response.json({}, { status: 429 })],
    ['a timeout', () => Promise.reject(new DOMException('', 'TimeoutError'))],
    ['being offline', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['a malformed answer', async () => new Response('<html>')],
    ['an answer without a token', async () => Response.json({ access_token: 5 })],
  ];
  it.each(outages)('%s at the homeserver', async (_name, answer) => {
    network.mockImplementation(answer);
    const relay = fakeRelay();
    expect(await start(relay).renewAfter('a1')).toBeNull();
    expect([ends, relay.asked, keeper.accessToken()]).toEqual([[], [], 'a1']);
    // Many requests meanwhile cause no further renewal, and later it works by itself.
    expect(await keeper.renewAfter('a1')).toBeNull();
    expect(network).toHaveBeenCalledTimes(1);
    network.mockImplementation(async () => renewedTokens(2));
    await vi.advanceTimersByTimeAsync(5000);
    expect(keeper.accessToken()).toBe('a2');
  });

  it('at the relay, whose waiting time counts', async () => {
    network.mockResolvedValue(refused());
    const relay = fakeRelay(
      { kind: 'unreachable', retryAfterMs: 20_000 },
      { kind: 'session', session: session({ accessToken: 'a9' }) },
    );
    await start(relay).renewAfter('a1');
    await vi.advanceTimersByTimeAsync(19_000);
    expect(relay.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect([keeper.accessToken(), ends]).toEqual(['a9', []]);
  });

  it('when the call to the relay itself fails', async () => {
    network.mockResolvedValue(refused());
    await start(fakeRelay()).renewAfter('a1');
    expect([ends, keeper.accessToken()]).toEqual([[], 'a1']);
  });
});

/** Status and code of the relay, what they mean, and how the keeper ends (null: it goes on). */
const ANSWERS: readonly [number, string | null, SessionResult['kind'], SessionEnd | null][] = [
  [401, 'DEVICE_REVOKED', 'ended', 'ended'],
  [401, 'SESSION_REUSE_DETECTED', 'signed_out', 'signed_out'],
  [401, 'SESSION_EXPIRED', 'signed_out', 'signed_out'],
  [401, 'INVALID_REFRESH_TOKEN', 'signed_out', 'signed_out'],
  [401, 'MISSING_REFRESH_TOKEN', 'signed_out', 'signed_out'],
  [401, 'MESSENGER_SESSION_ENDED', 'signed_out', 'signed_out'],
  [401, 'A_NEW_CODE', 'signed_out', 'signed_out'],
  [401, 'constructor', 'signed_out', 'signed_out'],
  [401, null, 'signed_out', 'signed_out'],
  [401, 'INVALID_TOKEN', 'unreachable', null],
  [401, 'UNAUTHORIZED', 'unreachable', null],
  [409, 'MESSENGER_DEVICE_MISMATCH', 'mismatch', 'mismatch'],
  [409, 'MESSENGER_SESSION_REPLACED', 'replaced', 'mismatch'],
  [409, 'A_NEW_CODE', 'unreachable', null],
  [403, 'ACCOUNT_SUSPENDED', 'refused', 'refused'],
  [403, 'ACCOUNT_DELETION_SCHEDULED', 'refused', 'refused'],
  [403, 'DEVICE_REVOKED', 'refused', 'refused'],
  [403, null, 'refused', 'refused'],
  [503, 'MESSENGER_UNAVAILABLE', 'unreachable', null],
  [429, null, 'unreachable', null],
  [500, 'DEVICE_REVOKED', 'unreachable', null],
  [200, null, 'unreachable', null],
];

describe('the answers of the relay', () => {
  it.each(ANSWERS)('%i %s is %s', async (status, code, kind, end) => {
    const answer = readSessionAnswer(status, code === null ? null : { error: { code } });
    expect(answer.kind).toBe(kind);
    network.mockResolvedValue(refused());
    const relay = fakeRelay(answer);
    await start(relay).renewAfter('a1');
    expect(ends).toEqual(end === null ? [] : [end]);
    expect(relay.asked).toHaveLength(kind === 'replaced' ? 2 : 1);
  });

  it('reads a session, and the time to wait', () => {
    expect(readSessionAnswer(200, { ...session(), other: 1 })).toEqual({
      kind: 'session',
      session: session(),
    });
    expect(readSessionAnswer(200, { ...session(), expiresAt: 'soon' }).kind).toBe('unreachable');
    expect(readSessionAnswer(503, { error: { code: 'X', retryAfterSeconds: 7 } })).toEqual({
      kind: 'unreachable',
      retryAfterMs: 7000,
    });
  });

  it('are certain for one code only', () => {
    expect(Object.keys(SIGN_IN_ENDS).filter(isCertainEnd)).toEqual(['DEVICE_REVOKED']);
    expect(isCertainEnd('toString')).toBe(false);
  });

  it('hold no 401 code that the table does not know', () => {
    const relay = join(import.meta.dirname, '../../../../services/relay/src');
    const read = (file: string): string => readFileSync(join(relay, file), 'utf8');
    const codes = [
      ...read('auth/sessions.ts').matchAll(/code\(401\)\.send\(\{\s*error: \{\s*code: '(\w+)'/g),
      ...read('messenger/routes.ts').matchAll(/\[\s*401,\s*'(\w+)'/g),
    ].map((m) => m[1] ?? '');
    const sends = read('auth/sessions.ts').match(/code\(401\)/g) ?? [];
    expect(codes).toHaveLength(sends.length + 1);
    expect(new Set(codes)).toEqual(new Set(Object.keys(SIGN_IN_ENDS)));
  });
});

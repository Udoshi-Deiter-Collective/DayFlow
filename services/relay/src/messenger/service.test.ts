import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type MemoryRelayStore,
  type RelayRepository,
} from '../db/repository.js';
import { DEFAULT_SAFETY } from './config.js';
import { createFakeMatrix, FAKE_RETRY_AFTER_MS, type FakeMatrix } from './fake-matrix.js';
import {
  createMatrixClient,
  type MatrixFetch,
  type MatrixSession,
  type MatrixSessions,
} from './matrix-client.js';
import { createMemorySafetyStore } from './memory-safety-store.js';
import { createMemoryMessengerState, createMemoryMessengerStore } from './memory-store.js';
import { createRevocationWorker, type RevocationWorker } from './revocation-worker.js';
import type { SafetyStore } from './safety-store.js';
import {
  createMessengerService,
  type MessengerService,
  type StartSessionResult,
} from './service.js';
import type { MessengerStore } from './store.js';

const ACCOUNT = 'acct_1';
const DEVICE = 'dev_1';
const FAMILY = 'fam_1';
const SECOND = 1000;
const DAY = 86_400_000;
const { privateKey } = generateKeyPairSync('ed25519');
const publicKey = createPublicKey(privateKey);
const config = {
  serverName: 'matrix.example.test',
  publicUrl: 'https://matrix.example.test',
  internalUrl: 'http://synapse:8008',
  jwtPrivateKey: privateKey,
  policySecret: 'unused',
  safety: DEFAULT_SAFETY,
};

type Started = Extract<StartSessionResult, { readonly kind: 'started' }>;

describe('messenger service', () => {
  let time: number;
  let relay: MemoryRelayStore;
  let repo: RelayRepository;
  let store: MessengerStore;
  let safety: SafetyStore;
  let fake: FakeMatrix;
  let worker: RevocationWorker;
  let service: MessengerService;
  let log: { readonly warn: ReturnType<typeof vi.fn>; readonly error: ReturnType<typeof vi.fn> };
  /** Every session Synapse opened, also those the service did not hand out. */
  let opened: MatrixSession[];
  /** Runs once, after the next login succeeded and before the service looks at it. */
  let afterNextLogin: (() => Promise<void>) | null;

  const build = (
    over: { readonly store?: Partial<MessengerStore>; readonly fetch?: MatrixFetch } = {},
  ): MessengerService => {
    const now = (): number => time;
    const client = createMatrixClient({ config, fetch: over.fetch ?? fake.fetch, now });
    const matrix: MatrixSessions = {
      endSession: client.endSession,
      startSession: async (device) => {
        const result = await client.startSession(device);
        if (result.ok) opened.push(result.value);
        const run = afterNextLogin;
        afterNextLogin = null;
        await run?.();
        return result;
      },
    };
    const logger = log as unknown as FastifyBaseLogger;
    const used = { ...store, ...over.store };
    worker = createRevocationWorker({ store: used, matrix, log: logger });
    return createMessengerService({
      repo,
      store: used,
      safety,
      matrix,
      worker,
      log: logger,
      now,
    });
  };
  const start = (resume: string | null = null): Promise<StartSessionResult> =>
    service.startSession(ACCOUNT, DEVICE, FAMILY, resume);
  const started = async (resume: string | null = null): Promise<Started> => {
    const result = await start(resume);
    if (result.kind !== 'started') throw new Error(`expected a session, got ${result.kind}`);
    return result;
  };
  const isLive = (s: Pick<MatrixSession, 'accessToken' | 'refreshToken'>): boolean =>
    fake.isLive(s.accessToken) || fake.isLive(s.refreshToken);

  const setAccount = async (field: 'suspendedAt' | 'deletionScheduledFor'): Promise<void> => {
    const account = await repo.getAccount(ACCOUNT);
    if (!account) throw new Error('no account');
    relay.accounts.set(ACCOUNT, { ...account, [field]: new Date(time).toISOString() });
  };
  const events: readonly (readonly [string, () => Promise<unknown>])[] = [
    ['the device is revoked', () => repo.revokeDevice(ACCOUNT, DEVICE)],
    ['the account is suspended', () => setAccount('suspendedAt')],
    ['deletion is scheduled', () => setAccount('deletionScheduledFor')],
    ['the person signs out', () => repo.revokeRefreshFamily(ACCOUNT, FAMILY, false)],
  ];
  const addSession = (id: string, familyId: string): Promise<void> =>
    repo.createRefreshSession(ACCOUNT, {
      id,
      familyId,
      deviceId: DEVICE,
      tokenHash: `hash_${id}`,
      expiresAt: new Date(time + DAY),
    });

  beforeEach(async () => {
    time = Date.now();
    relay = createMemoryRelayStore();
    repo = createMemoryRepository(relay);
    const state = createMemoryMessengerState(() => time);
    store = createMemoryMessengerStore({ relay, state });
    safety = createMemorySafetyStore({ relay, messenger: state, settings: DEFAULT_SAFETY });
    fake = createFakeMatrix({ serverName: config.serverName, publicKey, now: () => time });
    log = { warn: vi.fn(), error: vi.fn() };
    opened = [];
    afterNextLogin = null;
    service = build();
    await repo.createAccount({
      id: ACCOUNT,
      email: 'person@example.test',
      displayName: 'Person',
      emailVerifiedAt: null,
      wrappedDek: Buffer.alloc(48),
    });
    await safety.setProfile(ACCOUNT, { ageBand: '18+', displayName: 'Pat' });
    await repo.createDevice(ACCOUNT, {
      id: DEVICE,
      label: 'Browser',
      platform: 'web',
      approvalStatus: 'approved',
      approvedAt: null,
    });
    await repo.createRefreshSession(ACCOUNT, {
      id: 'ses_1',
      familyId: 'fam_1',
      deviceId: DEVICE,
      tokenHash: 'hash_1',
      expiresAt: new Date(time + DAY),
    });
  });

  describe('new session', () => {
    it('returns a working session and its expiry', async () => {
      const session = await started();
      expect(session).toEqual({
        kind: 'started',
        userId: expect.stringMatching(/^@u[0-9a-f]{32}:matrix\.example\.test$/),
        deviceId: expect.stringMatching(/^[0-9a-f]{32}$/),
        accessToken: expect.any(String),
        refreshToken: expect.any(String),
        expiresAt: new Date(time + 900_000).toISOString(),
      });
      expect(isLive(session)).toBe(true);
    });

    it('replaces the device of an earlier one, whose tokens stop working', async () => {
      const first = await started();
      const second = await started();
      expect(second.userId).toBe(first.userId);
      expect(second.deviceId).not.toBe(first.deviceId);
      await worker.drainOnce();
      expect(isLive(first)).toBe(false);
      expect(isLive(second)).toBe(true);
    });
  });

  describe('resume', () => {
    it('keeps the current device', async () => {
      const first = await started();
      const second = await started(first.deviceId);
      expect(second.deviceId).toBe(first.deviceId);
      await worker.drainOnce();
      expect(isLive(second)).toBe(true);
    });

    it('refuses another device without calling Synapse or queueing anything', async () => {
      const first = await started();
      const calls = fake.requests.length;
      expect(await start('other')).toEqual({ kind: 'resume_mismatch' });
      await worker.drainOnce();
      expect(fake.requests).toHaveLength(calls);
      expect(isLive(first)).toBe(true);
    });
  });

  describe('refusals before the login', () => {
    it.each([
      ['a missing account', () => relay.accounts.delete(ACCOUNT), 'session_ended'],
      ['a suspended account', () => setAccount('suspendedAt'), 'session_ended'],
      ['a deletion', () => setAccount('deletionScheduledFor'), 'deletion_scheduled'],
      ['a revoked device', () => repo.revokeDevice(ACCOUNT, DEVICE), 'session_ended'],
      ['a sign-out', () => repo.revokeRefreshFamily(ACCOUNT, 'fam_1', false), 'session_ended'],
    ])('after %s, does not call Synapse', async (_name, change, kind) => {
      await change();
      expect(await start()).toEqual({ kind });
      expect(fake.requests).toEqual([]);
    });
  });

  describe('revocation during login', () => {
    it.each(events)('ends the session if %s and its logout overtakes the login', async (_n, ev) => {
      let isDrained = false;
      fake.beforeNextLogin(async () => {
        await ev();
        await service.endSessions(ACCOUNT, DEVICE);
        await worker.drainOnce();
        isDrained = true;
      });
      expect(await start()).toEqual({ kind: 'session_ended' });
      expect(isDrained).toBe(true);
      expect(opened).toHaveLength(1);
      await worker.drainOnce();
      expect(opened.some(isLive)).toBe(false);
    });

    it.each(events)('ends the session if %s just after the login', async (_name, ev) => {
      afterNextLogin = async () => {
        await ev();
      };
      expect(await start()).toEqual({ kind: 'session_ended' });
      expect(opened).toHaveLength(1);
      await worker.drainOnce();
      expect(opened.some(isLive)).toBe(false);
    });

    it('ends the session if the age band is withdrawn just after the login', async () => {
      afterNextLogin = async () => {
        await safety.setProfile(ACCOUNT, { ageBand: '16-17', displayName: 'Pat' });
      };
      expect(await start()).toEqual({ kind: 'not_available' });
      expect(opened).toHaveLength(1);
      await worker.drainOnce();
      expect(opened.some(isLive)).toBe(false);
      expect(await start()).toEqual({ kind: 'not_available' });
      expect(opened).toHaveLength(1);
    });

    it('leaves the session of a newer sign-in alone', async () => {
      await addSession('ses_2', 'fam_2');
      let newer: StartSessionResult | null = null;
      afterNextLogin = async () => {
        await repo.revokeRefreshFamily(ACCOUNT, FAMILY, false);
        await service.endSessions(ACCOUNT, DEVICE);
        newer = await service.startSession(ACCOUNT, DEVICE, 'fam_2', null);
      };
      expect(await start()).toEqual({ kind: 'session_ended' });
      await worker.drainOnce();
      if ((newer as StartSessionResult | null)?.kind !== 'started') throw new Error('no session');
      expect(opened.map(isLive)).toEqual([false, true]);
      // Its mapping is still there, so it can go on.
      const { deviceId } = newer as unknown as Started;
      expect((await service.startSession(ACCOUNT, DEVICE, 'fam_2', deviceId)).kind).toBe('started');
    });

    it('queues the device again even if the answer to the login was lost', async () => {
      const lossy: MatrixFetch = async (input, init) => {
        const res = await fake.fetch(input, init);
        if (String(init?.body).includes('"refresh_token":true')) {
          opened.push(toSession(await res.json()));
          throw new TypeError('fetch failed');
        }
        return res;
      };
      service = build({ fetch: lossy });
      fake.beforeNextLogin(async () => {
        await repo.revokeDevice(ACCOUNT, DEVICE);
        await service.endSessions(ACCOUNT, DEVICE);
        await worker.drainOnce();
      });
      expect(await start()).toEqual({ kind: 'session_ended' });
      expect(opened).toHaveLength(1);
      await worker.drainOnce();
      expect(opened.some(isLive)).toBe(false);
    });
  });

  it('treats a token without a refresh family like an ended session', async () => {
    const asUnnamed = () => service.startSession(ACCOUNT, DEVICE, null, null);
    expect(await asUnnamed()).toEqual({ kind: 'session_ended' });
    await setAccount('deletionScheduledFor');
    expect(await asUnnamed()).toEqual({ kind: 'deletion_scheduled' });
    expect(fake.requests).toEqual([]);
  });

  it('starts one of two sessions requested at once and ends the other', async () => {
    const results = await Promise.all([start(), start()]);
    expect(results.map((r) => r.kind).sort()).toEqual(['replaced', 'started']);
    await worker.drainOnce();
    expect(opened).toHaveLength(2);
    const winner = results.find((r): r is Started => r.kind === 'started');
    expect(opened.filter(isLive).map((s) => s.deviceId)).toEqual([winner?.deviceId]);
  });

  it('a late retry of an old revocation leaves the next session alone', async () => {
    const first = await started();
    fake.setMode('down');
    await service.endSessions(ACCOUNT, DEVICE);
    await worker.drainOnce();
    expect(isLive(first)).toBe(true);

    fake.setMode('up');
    const second = await started();
    time += 30 * SECOND;
    await worker.drainOnce();
    expect(isLive(first)).toBe(false);
    expect(isLive(second)).toBe(true);
  });

  it('ends the session once the sign-in has expired', async () => {
    const session = await started();
    time += DAY - SECOND;
    await worker.expireOnce();
    await worker.drainOnce();
    expect(fake.requests).toHaveLength(1);
    // Synapse's refresh token would go on for longer.
    expect(fake.isLive(session.refreshToken)).toBe(true);
    time += SECOND;
    await worker.expireOnce();
    await worker.drainOnce();
    expect(fake.isLive(session.refreshToken)).toBe(false);
    expect(await start()).toEqual({ kind: 'session_ended' });
  });

  describe('Synapse not available', () => {
    it('reports unavailable, and works again after it returns', async () => {
      fake.setMode('down');
      expect(await start()).toEqual({ kind: 'unavailable', retryAfterMs: null });
      fake.setMode('up');
      expect(isLive(await started())).toBe(true);
    });

    it('passes on the delay of a rate limit', async () => {
      fake.setMode('rate_limited');
      expect(await start()).toEqual({ kind: 'unavailable', retryAfterMs: FAKE_RETRY_AFTER_MS });
    });

    it('logs the failure without the user', async () => {
      fake.setMode('rate_limited');
      await start();
      expect(log.warn.mock.calls).toEqual([
        [{ reason: 'rate_limited', status: 429, errcode: 'M_LIMIT_EXCEEDED' }, expect.any(String)],
      ]);
    });
  });

  it('hands out no tokens if the check after the login fails', async () => {
    service = build({ store: { isCurrent: () => Promise.reject(new Error('database gone')) } });
    await expect(start()).rejects.toThrow('database gone');
  });

  describe('endSessions', () => {
    it('ends one device, or all of them', async () => {
      await repo.createDevice(ACCOUNT, {
        id: 'dev_2',
        label: 'Phone',
        platform: 'web',
        approvalStatus: 'approved',
        approvedAt: null,
      });
      await repo.createRefreshSession(ACCOUNT, {
        id: 'ses_2',
        familyId: 'fam_2',
        deviceId: 'dev_2',
        tokenHash: 'hash_2',
        expiresAt: new Date(time + DAY),
      });
      const first = await started();
      const second = await service.startSession(ACCOUNT, 'dev_2', 'fam_2', null);
      if (second.kind !== 'started') throw new Error(second.kind);

      await service.endSessions(ACCOUNT, DEVICE);
      await worker.drainOnce();
      expect([isLive(first), isLive(second)]).toEqual([false, true]);
      await service.endSessions(ACCOUNT);
      await worker.drainOnce();
      expect(isLive(second)).toBe(false);
    });

    it('does not wait for Synapse', async () => {
      const first = await started();
      let answer = (): void => {};
      const slow: MatrixFetch = async (input, init) => {
        await new Promise<void>((resolve) => {
          answer = resolve;
        });
        return fake.fetch(input, init);
      };
      service = build({ fetch: slow });
      await service.endSessions(ACCOUNT, DEVICE);
      expect(isLive(first)).toBe(true);
      await vi.waitFor(() => {
        answer();
        expect(isLive(first)).toBe(false);
      });
    });

    it.each([new Error('person@example.test'), 'person@example.test'])(
      'never rejects, and logs no detail of the error',
      async (error) => {
        service = build({ store: { endSessions: () => Promise.reject(error) } });
        await expect(service.endSessions(ACCOUNT, DEVICE)).resolves.toBeUndefined();
        expect(log.error.mock.calls).toEqual([
          [{ error: error instanceof Error ? 'Error' : 'unknown' }, expect.any(String)],
        ]);
      },
    );
  });
});

function toSession(raw: unknown): MatrixSession {
  const body = raw as Readonly<Record<string, string>>;
  return {
    userId: body['user_id'] ?? '',
    deviceId: body['device_id'] ?? '',
    accessToken: body['access_token'] ?? '',
    refreshToken: body['refresh_token'] ?? '',
    expiresInMs: Number(body['expires_in_ms']),
  };
}

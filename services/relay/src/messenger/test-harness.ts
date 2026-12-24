import { createPublicKey } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { ADMIN_SESSION_COOKIE } from '../admin/auth.js';
import { loadConfig, type RelayConfig } from '../config.js';
import { createMemoryAdminRepository } from '../db/admin-repository.js';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type RelayRepository,
} from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { type BuildServerOptions, buildServer } from '../server.js';
import { makeMessengerTestEnv, makeValidTestEnv } from '../test-helpers.js';
import { createFakeMatrix, type FakeMatrix } from './fake-matrix.js';
import { createMatrixClient, type MatrixFetch } from './matrix-client.js';
import { createMemoryMessengerStore } from './memory-store.js';
import { createRevocationWorker } from './revocation-worker.js';
import type { MessengerStore } from './store.js';

/** A signed-in DayFlow device. */
export interface SignedIn {
  readonly accountId: string;
  readonly deviceId: string;
  readonly accessToken: string;
  readonly refreshCookie: string;
  /** Makes the next sign-in in the same browser reuse this device. Empty while it is pending. */
  readonly deviceCookie: string;
}

/** What `POST /v1/messenger/session` returns. */
export interface SessionBody {
  readonly homeserverUrl: string;
  readonly userId: string;
  readonly deviceId: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresAt: string;
}

export interface MessengerHarness {
  readonly app: FastifyInstance;
  readonly config: RelayConfig;
  readonly repo: RelayRepository;
  readonly fake: FakeMatrix;
  /** Sign in on a new device. A second device of an account stays pending, as for real users. */
  signIn(
    email: string,
    options?: { readonly approve?: boolean; readonly cookie?: string },
  ): Promise<SignedIn>;
  /** The cookie header of a signed-in administrator. */
  signInAdmin(): Promise<string>;
  requestSession(who: SignedIn, body?: unknown): Promise<LightMyRequestResponse>;
  /** Open a Matrix session, or fail the test. */
  openSession(who: SignedIn): Promise<SessionBody>;
  /** Do what the relay's timer would do a minute from now. */
  drainLater(): Promise<void>;
}

/** As a `cookie` header, or empty if the device is not remembered. */
export function deviceCookieFrom(response: LightMyRequestResponse, accountId: string): string {
  const name = `df_device_${accountId}`;
  const value = cookieFrom(response, name);
  return value === '' ? '' : `${name}=${value}`;
}

export function cookieFrom(response: LightMyRequestResponse, name: string): string {
  return response.cookies.find((c) => c.name === name)?.value ?? '';
}

/** The whole relay with memory stores and a fake Synapse. */
export async function createMessengerHarness({
  isEnabled = true,
  env = {},
  wrapFetch = (fetch) => fetch,
  wrapStore = (store) => store,
  options = {},
}: {
  readonly isEnabled?: boolean;
  readonly env?: Record<string, string>;
  readonly wrapFetch?: (fetch: MatrixFetch) => MatrixFetch;
  readonly wrapStore?: (store: MessengerStore) => MessengerStore;
  readonly options?: Partial<BuildServerOptions>;
} = {}): Promise<MessengerHarness> {
  const config = loadConfig(isEnabled ? makeMessengerTestEnv(env) : makeValidTestEnv(env));
  const relay = createMemoryRelayStore();
  const repo = createMemoryRepository(relay);
  const mailer = createMemoryMailer();
  let skewMs = 0;
  const store = wrapStore(createMemoryMessengerStore({ relay, now: () => Date.now() + skewMs }));
  // With the flag off nothing signs in, so any key will do.
  const messenger = config.messenger ?? loadConfig(makeMessengerTestEnv()).messenger;
  if (!messenger) throw new Error('no messenger configuration');
  const fake = createFakeMatrix({
    serverName: messenger.serverName,
    publicKey: createPublicKey(messenger.jwtPrivateKey),
  });
  const matrixFetch = wrapFetch(fake.fetch);
  const app = await buildServer({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo,
    adminRepo: createMemoryAdminRepository(relay),
    mailer,
    messengerStore: store,
    matrixFetch,
    ...options,
  });

  let logins = 0;
  const signIn: MessengerHarness['signIn'] = async (email, { approve = false, cookie } = {}) => {
    logins += 1;
    const remoteAddress = `10.1.0.${logins}`; // the sign-in routes are limited by address
    const start = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/start',
      remoteAddress,
      payload: { email },
    });
    const verify = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      remoteAddress,
      ...(cookie ? { headers: { cookie } } : {}),
      payload: {
        challengeId: start.json().challengeId,
        code: mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code,
      },
    });
    if (verify.statusCode !== 200) throw new Error(`sign-in failed: ${verify.statusCode}`);
    const { accessToken, account, device } = verify.json();
    if (approve) await repo.approveDevice(account.id, device.id, null);
    return {
      accountId: account.id,
      deviceId: device.id,
      accessToken,
      refreshCookie: `df_refresh=${cookieFrom(verify, 'df_refresh')}`,
      deviceCookie: deviceCookieFrom(verify, account.id),
    };
  };
  const requestSession: MessengerHarness['requestSession'] = (who, body) =>
    app.inject({
      method: 'POST',
      url: '/v1/messenger/session',
      headers: { authorization: `Bearer ${who.accessToken}` },
      ...(body === undefined ? {} : { payload: body as object }),
    });

  return {
    app,
    config,
    repo,
    fake,
    signIn,
    signInAdmin: async () => {
      const login = await app.inject({
        method: 'POST',
        url: '/v1/admin/auth/login',
        payload: { username: 'admin', password: 'sysadmin' },
      });
      return `${ADMIN_SESSION_COOKIE}=${cookieFrom(login, ADMIN_SESSION_COOKIE)}`;
    },
    requestSession,
    openSession: async (who) => {
      const res = await requestSession(who);
      if (res.statusCode !== 200) throw new Error(`no session: ${res.statusCode} ${res.body}`);
      return res.json();
    },
    drainLater: async () => {
      skewMs += 60_000;
      const matrix = createMatrixClient({ config: messenger, fetch: matrixFetch, now: Date.now });
      const worker = createRevocationWorker({ store, matrix, log: app.log });
      await worker.expireOnce();
      await worker.drainOnce();
    },
  };
}

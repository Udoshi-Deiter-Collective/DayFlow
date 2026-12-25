import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import type { Pool } from 'pg';
import { ADMIN_SESSION_COOKIE } from '../src/admin/auth.js';
import { loadConfig } from '../src/config.js';
import { type AdminRepository, createPostgresAdminRepository } from '../src/db/admin-repository.js';
import { runMigrations } from '../src/db/migrate.js';
import { checkDbHealth, createDbPool } from '../src/db/pool.js';
import { createPostgresRepository, type RelayRepository } from '../src/db/repository.js';
import { createMemoryMailer, type MemoryMailer } from '../src/mail/mailer.js';
import type { MatrixFetch } from '../src/messenger/matrix-client.js';
import { createPostgresResetStore } from '../src/messenger/postgres-reset-store.js';
import { createPostgresSafetyStore } from '../src/messenger/postgres-safety-store.js';
import { createPostgresMessengerStore } from '../src/messenger/postgres-store.js';
import { createPostgresReportStore } from '../src/messenger/report-store.js';
import type { SafetyStore } from '../src/messenger/safety-store.js';
import type { MessengerStore } from '../src/messenger/store.js';
import {
  cookieFrom,
  deviceCookieFrom,
  giveBand,
  type SessionBody,
  type SignedIn,
  type SignInOptions,
} from '../src/messenger/test-harness.js';
import { createMemoryChallengeStore } from '../src/redis/stores.js';
import { buildServer } from '../src/server.js';
import { makeMessengerTestEnv } from '../src/test-helpers.js';
import { matrix, POLICY_SECRET, required, SYNAPSE_URL, text } from './support.js';

const V3 = '/_matrix/client/v3';

/** A signed-in DayFlow device. Its address keeps it clear of the other tests' rate limits. */
export interface Person extends SignedIn {
  readonly email: string;
  readonly remoteAddress: string;
}

export interface LiveRelay {
  readonly app: FastifyInstance;
  readonly repo: RelayRepository;
  readonly adminRepo: AdminRepository;
  readonly safety: SafetyStore;
  readonly mailer: MemoryMailer;
  /** What the relay encrypts reports with. */
  readonly masterKey: Buffer;
  /** The runtime role, as in production. */
  readonly pool: Pool;
  /** The owner role, which can also read the revocation queue. */
  readonly owner: Pool;
  readonly logText: () => string;
  /** Tokens and Matrix identifiers that went between the relay and Synapse. */
  readonly exchanged: ReadonlySet<string>;
  /** Sign in on a new device. A second device of an account stays pending, as for real users. */
  signIn(email?: string, options?: SignInOptions): Promise<Person>;
  /** Run `hook` once, after Synapse has answered the next login for a session. */
  duringNextLogin(hook: () => Promise<void>): void;
  /** The cookie header of a signed-in administrator. */
  signInAdmin(): Promise<string>;
  requestSession(who: Person, body?: object): Promise<LightMyRequestResponse>;
  /** Open a Matrix session, or fail the test. */
  openSession(who: Person): Promise<SessionBody>;
  close(): Promise<void>;
}

export const newEmail = (): string => `kimono-${randomBytes(6).toString('hex')}@example.test`;

let addresses = 0;
function newAddress(): string {
  addresses += 1;
  return `10.2.${Math.floor(addresses / 250)}.${(addresses % 250) + 1}`;
}

/** The global `fetch`, with a record of what must stay out of the log. */
function recordingFetch(
  exchanged: Set<string>,
  afterSessionLogin: () => Promise<void>,
): MatrixFetch {
  const keep = (...values: readonly unknown[]): void => {
    for (const value of values) if (typeof value === 'string' && value) exchanged.add(value);
  };
  return async (input, init) => {
    // The room jobs also read, without a body.
    const sent = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    keep(sent['token'], sent['device_id']);
    const res = await fetch(input, init);
    const answer = (await res
      .clone()
      .json()
      .catch(() => ({}))) as Record<string, unknown>;
    keep(answer['access_token'], answer['refresh_token'], answer['user_id']);
    keep(String(answer['user_id'] ?? '').match(/^@([^:]+):/)?.[1]);
    const rooms = (answer['rooms'] ?? {}) as Record<string, object>;
    keep(...Object.values(rooms).flatMap((list) => Object.keys(list)));
    // The relay asks for a refresh token only when it opens a session, not when it ends one.
    if (sent['refresh_token'] === true) await afterSessionLogin();
    return res;
  };
}

/** The queues look empty to this relay, whatever starts a drain, so another one must do the work. */
const withoutJobs = (
  store: MessengerStore,
  safety: SafetyStore,
): readonly [MessengerStore, SafetyStore] => [
  { ...store, claimDue: async () => [] },
  { ...safety, claimRoomJobs: async () => [] },
];

/**
 * The relay as `index.ts` builds it, on the real database and the real Synapse. With `claimsJobs`
 * false it leaves both queues to the relay container.
 */
export async function createLiveRelay(
  env: Record<string, string> = {},
  { claimsJobs = true }: { readonly claimsJobs?: boolean } = {},
): Promise<LiveRelay> {
  const owner = createDbPool(required('TEST_DATABASE_MIGRATE_URL'));
  await runMigrations(owner);
  const pool = createDbPool(required('TEST_DATABASE_APP_URL'));
  const repo = createPostgresRepository(pool);
  const adminRepo = createPostgresAdminRepository(pool);
  const mailer = createMemoryMailer();
  const log: string[] = [];
  const exchanged = new Set<string>();
  const config = loadConfig(
    makeMessengerTestEnv({
      LOG_LEVEL: 'debug',
      DAYFLOW_MATRIX_PUBLIC_URL: SYNAPSE_URL,
      DAYFLOW_MATRIX_INTERNAL_URL: SYNAPSE_URL,
      DAYFLOW_MATRIX_JWT_PRIVATE_KEY: required('DAYFLOW_MATRIX_JWT_PRIVATE_KEY'),
      DAYFLOW_MATRIX_POLICY_SECRET: POLICY_SECRET,
      ...env,
    }),
  );
  if (!config.messenger) throw new Error('no messenger configuration');
  const stores = [
    createPostgresMessengerStore(pool),
    createPostgresSafetyStore(pool, config.messenger.safety),
  ] as const;
  const [messengerStore, safety] = claimsJobs ? stores : withoutJobs(...stores);
  let loginHook: (() => Promise<void>) | null = null;
  const app = await buildServer({
    config,
    checkDb: () => checkDbHealth(pool),
    checkRedis: async () => true,
    repo,
    adminRepo,
    challenges: createMemoryChallengeStore(),
    mailer,
    messengerStore,
    safetyStore: safety,
    reportStore: createPostgresReportStore(pool, config.messenger.safety),
    resetStore: createPostgresResetStore(pool),
    matrixFetch: recordingFetch(exchanged, async () => {
      const run = loginHook;
      loginHook = null;
      await run?.();
    }),
    enableMessengerWorker: claimsJobs,
    logDestination: new Writable({
      write(chunk, _encoding, done) {
        log.push(String(chunk));
        done();
      },
    }),
  });

  const requestSession: LiveRelay['requestSession'] = (who, body) =>
    app.inject({
      method: 'POST',
      url: '/v1/messenger/session',
      remoteAddress: who.remoteAddress,
      headers: { authorization: `Bearer ${who.accessToken}` },
      ...(body ? { payload: body } : {}),
    });

  return {
    app,
    repo,
    adminRepo,
    safety,
    mailer,
    masterKey: config.masterKey,
    pool,
    owner,
    logText: () => log.join(''),
    exchanged,
    duringNextLogin: (hook) => {
      loginHook = hook;
    },
    signIn: async (email = newEmail(), options = {}) => {
      const { approve = false, cookie } = options;
      const remoteAddress = newAddress();
      const start = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/start',
        remoteAddress,
        payload: { email },
      });
      const mail = mailer.sent.filter((m) => m.kind === 'challenge' && m.to === email).at(-1);
      const verify = await app.inject({
        method: 'POST',
        url: '/v1/auth/email/verify',
        remoteAddress,
        ...(cookie ? { headers: { cookie } } : {}),
        payload: {
          challengeId: start.json().challengeId,
          code: mail?.code ?? '',
        },
      });
      if (verify.statusCode !== 200) throw new Error(`Sign-in failed: ${verify.statusCode}`);
      const { accessToken, account, device } = verify.json();
      if (approve) await repo.approveDevice(account.id, device.id, null);
      await giveBand(safety, account.id, options);
      return {
        accountId: account.id,
        deviceId: device.id,
        accessToken,
        refreshCookie: `df_refresh=${cookieFrom(verify, 'df_refresh')}`,
        deviceCookie: deviceCookieFrom(verify, account.id),
        email,
        remoteAddress,
      };
    },
    signInAdmin: async () => {
      const login = await app.inject({
        method: 'POST',
        url: '/v1/admin/auth/login',
        payload: { username: 'admin', password: 'sysadmin' },
      });
      if (login.statusCode !== 200) throw new Error(`Admin sign-in failed: ${login.statusCode}`);
      return `${ADMIN_SESSION_COOKIE}=${cookieFrom(login, ADMIN_SESSION_COOKIE)}`;
    },
    requestSession,
    openSession: async (who) => {
      const res = await requestSession(who);
      if (res.statusCode !== 200) throw new Error(`No session: ${res.statusCode}`);
      return res.json();
    },
    close: async () => {
      await app.close();
      await Promise.all([pool.end(), owner.end()]);
    },
  };
}

/**
 * Repeats `check` until it holds, and returns the milliseconds since `since`. The default limit is
 * the requirement itself (MSG-152).
 */
export async function eventually(
  check: () => Promise<boolean>,
  { timeoutMs = 60_000, everyMs = 250, since = performance.now() } = {},
): Promise<number> {
  for (;;) {
    const holds = await check();
    const elapsed = performance.now() - since;
    if (elapsed > timeoutMs) throw new Error(`Not within ${timeoutMs} ms`);
    if (holds) return Math.round(elapsed);
    await sleep(everyMs);
  }
}

export interface TokenPair {
  readonly accessToken: string;
  readonly refreshToken: string;
}

export const whoami = (accessToken: string) =>
  matrix('GET', `${V3}/account/whoami`, { token: accessToken });
export const refresh = (refreshToken: string) =>
  matrix('POST', `${V3}/refresh`, { body: { refresh_token: refreshToken } });

/** Uses the refresh token, as a browser would, and returns the new pair after checking it. */
export async function renew({ refreshToken }: TokenPair): Promise<TokenPair> {
  const { status, json } = await refresh(refreshToken);
  if (status !== 200) throw new Error(`Refresh failed: ${status}`);
  const next = {
    accessToken: text(json['access_token']),
    refreshToken: text(json['refresh_token']),
  };
  if ((await whoami(next.accessToken)).status !== 200) throw new Error('The new token is dead');
  return next;
}

/**
 * A check for `eventually`: do both tokens answer 401? A refresh token works once, so if one still
 * worked, the check goes on with the pair it gave.
 */
export function bothEnded(pair: TokenPair): () => Promise<boolean> {
  let latest = pair;
  return async () => {
    if ((await whoami(latest.accessToken)).status !== 401) return false;
    const { status, json } = await refresh(latest.refreshToken);
    if (status === 200) {
      latest = {
        accessToken: text(json['access_token']),
        refreshToken: text(json['refresh_token']),
      };
    }
    return status === 401;
  };
}

export interface QueuedRow {
  readonly matrixDeviceId: string;
  readonly attempts: number;
}

export async function queuedRows(
  owner: Pool,
  matrixDeviceIds: readonly string[],
): Promise<readonly QueuedRow[]> {
  const res = await owner.query<QueuedRow>(
    `SELECT matrix_device_id AS "matrixDeviceId", attempts
     FROM matrix_revocations WHERE matrix_device_id = ANY($1)`,
    [matrixDeviceIds],
  );
  return res.rows;
}

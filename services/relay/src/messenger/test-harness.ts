import { createPublicKey } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { ADMIN_SESSION_COOKIE } from '../admin/auth.js';
import { loadConfig, type RelayConfig } from '../config.js';
import { type AdminRepository, createMemoryAdminRepository } from '../db/admin-repository.js';
import {
  createMemoryRelayStore,
  createMemoryRepository,
  type MemoryRelayStore,
  type RelayRepository,
} from '../db/repository.js';
import { createMemoryMailer, type MemoryMailer } from '../mail/mailer.js';
import { type BuildServerOptions, buildServer } from '../server.js';
import { makeMessengerTestEnv, makeValidTestEnv } from '../test-helpers.js';
import type { MessengerConfig } from './config.js';
import { createFakeMatrix, type FakeMatrix } from './fake-matrix.js';
import { createMatrixClient, type MatrixFetch } from './matrix-client.js';
import {
  createMemoryResetData,
  createMemoryResetStore,
  type MemoryResetData,
} from './memory-reset-store.js';
import {
  type BandChange,
  createMemorySafetyData,
  createMemorySafetyStore,
  type MemorySafetyData,
} from './memory-safety-store.js';
import {
  createMemoryMessengerState,
  createMemoryMessengerStore,
  type MemoryMessengerState,
} from './memory-store.js';
import { createMemoryOpenDirectory } from './open-directory.js';
import type { AgeBand } from './pair-rules.js';
import {
  createMemoryReportData,
  createMemoryReportStore,
  type MemoryReportData,
  type ReportStore,
} from './report-store.js';
import type { ResetStore } from './reset-store.js';
import { createRevocationWorker } from './revocation-worker.js';
import type { SafetyStore } from './safety-store.js';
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

export interface SignInOptions {
  readonly approve?: boolean;
  readonly cookie?: string;
  /** For an account that has no band yet. Adult by default; null leaves it without one. */
  readonly ageBand?: AgeBand | null;
  readonly messagingName?: string;
}

/** Gives a person a band and a name, unless they have them already. */
export async function giveBand(
  safety: SafetyStore,
  accountId: string,
  { ageBand = '18+', messagingName = 'Someone' }: SignInOptions,
): Promise<void> {
  if (ageBand === null || (await safety.getProfile(accountId))) return;
  const result = await safety.setProfile(accountId, { ageBand, displayName: messagingName });
  if (result !== 'set') throw new Error(`no band: ${result}`);
}

export interface MessengerHarness {
  /** The accounts and devices behind `repo`, for a state that it has no method for. */
  readonly relayData: MemoryRelayStore;
  readonly app: FastifyInstance;
  readonly config: RelayConfig;
  readonly repo: RelayRepository;
  readonly adminRepo: AdminRepository;
  readonly safety: SafetyStore;
  /** The history of bands, oldest first. */
  bandChanges(): readonly BandChange[];
  /** The report tables. */
  readonly reportData: MemoryReportData;
  /** The permissions to start again. */
  readonly resetData: MemoryResetData;
  /** The store over them, as the relay has it, without what a test wrapped around it. */
  readonly reset: ResetStore;
  /** Every email the relay sent, oldest first. */
  readonly mailer: MemoryMailer;
  readonly fake: FakeMatrix;
  /** Sign in on a new device. A second device of an account stays pending, as for real users. */
  signIn(email: string, options?: SignInOptions): Promise<SignedIn>;
  /** The cookie header of a signed-in administrator. */
  signInAdmin(): Promise<string>;
  requestSession(who: SignedIn, body?: unknown): Promise<LightMyRequestResponse>;
  /** Open a Matrix session, or fail the test. */
  openSession(who: SignedIn): Promise<SessionBody>;
  /** Do what the relay's timer would do a minute from now. */
  drainLater(): Promise<void>;
  /** Let time pass for the messenger, but not for access tokens. */
  letTimePass(ms: number): void;
  /** Close the relay and start it again with other settings, on the same data and Synapse. */
  restart(env: Record<string, string>): Promise<MessengerHarness>;
}

/** What outlives a restart of the relay. */
interface World {
  readonly env: Record<string, string | undefined>;
  readonly relay: MemoryRelayStore;
  readonly repo: RelayRepository;
  readonly adminRepo: AdminRepository;
  readonly state: MemoryMessengerState;
  readonly safetyData: MemorySafetyData;
  readonly reportData: MemoryReportData;
  readonly resetData: MemoryResetData;
  readonly fake: FakeMatrix;
  /** Let time pass for the messenger stores. */
  advance(ms: number): void;
}

function createWorld(isEnabled: boolean, overrides: Record<string, string>): World {
  const env = isEnabled ? makeMessengerTestEnv(overrides) : makeValidTestEnv(overrides);
  const relay = createMemoryRelayStore();
  let skewMs = 0;
  const config = messengerConfig(loadConfig(env));
  return {
    env,
    relay,
    repo: createMemoryRepository(relay),
    adminRepo: createMemoryAdminRepository(relay),
    state: createMemoryMessengerState(() => Date.now() + skewMs),
    safetyData: createMemorySafetyData(),
    reportData: createMemoryReportData(),
    resetData: createMemoryResetData(),
    fake: createFakeMatrix({ ...config, publicKey: createPublicKey(config.jwtPrivateKey) }),
    advance: (ms) => {
      skewMs += ms;
    },
  };
}

/** With the flag off nothing signs in, so any key will do. */
function messengerConfig(config: RelayConfig): MessengerConfig {
  const messenger = config.messenger ?? loadConfig(makeMessengerTestEnv()).messenger;
  if (!messenger) throw new Error('no messenger configuration');
  return messenger;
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

interface HarnessOptions {
  readonly wrapFetch?: (fetch: MatrixFetch) => MatrixFetch;
  readonly wrapStore?: (store: MessengerStore) => MessengerStore;
  readonly wrapSafety?: (store: SafetyStore) => SafetyStore;
  readonly wrapReports?: (store: ReportStore) => ReportStore;
  readonly wrapReset?: (store: ResetStore) => ResetStore;
  readonly options?: Partial<BuildServerOptions>;
}

/** The whole relay with memory stores and a fake Synapse. */
export function createMessengerHarness({
  isEnabled = true,
  env = {},
  ...rest
}: HarnessOptions & {
  readonly isEnabled?: boolean;
  readonly env?: Record<string, string>;
} = {}): Promise<MessengerHarness> {
  return startHarness(createWorld(isEnabled, env), rest);
}

async function startHarness(
  world: World,
  harnessOptions: HarnessOptions,
): Promise<MessengerHarness> {
  const {
    wrapFetch = (fetch) => fetch,
    wrapStore = (store) => store,
    wrapSafety = (store) => store,
    wrapReports = (store) => store,
    wrapReset = (store) => store,
    options = {},
  } = harnessOptions;
  const { relay, repo, adminRepo, state, fake } = world;
  const config = loadConfig(world.env);
  const messenger = messengerConfig(config);
  const mailer = createMemoryMailer();
  const store = wrapStore(createMemoryMessengerStore({ relay, state }));
  const safety = createMemorySafetyStore({
    relay,
    messenger: state,
    settings: messenger.safety,
    data: world.safetyData,
  });
  const matrixFetch = wrapFetch(fake.fetch);
  const reset = createMemoryResetStore({ relay, state, data: world.resetData, admin: adminRepo });
  const app = await buildServer({
    config,
    checkDb: async () => true,
    checkRedis: async () => true,
    repo,
    adminRepo,
    mailer,
    messengerStore: store,
    openDirectory: createMemoryOpenDirectory({ relay, state }),
    safetyStore: wrapSafety(safety),
    reportStore: wrapReports(
      createMemoryReportStore({ state, settings: messenger.safety, data: world.reportData }),
    ),
    resetStore: wrapReset(reset),
    matrixFetch,
    ...options,
  });

  let logins = 0;
  const signIn: MessengerHarness['signIn'] = async (email, signInOptions = {}) => {
    const { approve = false, cookie } = signInOptions;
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
    if (config.messenger) await giveBand(safety, account.id, signInOptions);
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
    relayData: relay,
    repo,
    adminRepo,
    safety,
    bandChanges: () => world.safetyData.bandChanges,
    reportData: world.reportData,
    resetData: world.resetData,
    reset,
    mailer,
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
      world.advance(60_000);
      const matrix = createMatrixClient({ config: messenger, fetch: matrixFetch, now: Date.now });
      const worker = createRevocationWorker({ store, matrix, log: app.log });
      await worker.expireOnce();
      await worker.drainOnce();
    },
    letTimePass: world.advance,
    restart: async (env) => {
      await app.close();
      return startHarness({ ...world, env: { ...world.env, ...env } }, harnessOptions);
    },
  };
}

import { readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../config.js';
import { buildServer } from '../server.js';
import { makeMessengerTestEnv, makeValidTestEnv } from '../test-helpers.js';
import { MESSENGER_ADMIN_ROUTES } from './admin-routes.js';
import { CONTACT_ROUTES } from './contact-routes.js';
import { DEVICE_ROUTES } from './device-routes.js';
import { IDENTITY_CHECK_ROUTES } from './identity-check-routes.js';
import { createMemoryResetStore } from './memory-reset-store.js';
import { createMemorySafetyStore } from './memory-safety-store.js';
import { PEOPLE_ROUTES } from './people-routes.js';
import { createMemoryReportStore, type ReportStore } from './report-store.js';
import type { ResetStore } from './reset-store.js';
import { RESET_WAIT_ROUTES } from './reset-wait-routes.js';
import type { SafetyStore } from './safety-store.js';
import type { MessengerStore } from './store.js';
import {
  cookieFrom,
  createMessengerHarness,
  type MessengerHarness,
  type SignedIn,
} from './test-harness.js';

vi.mock('./memory-safety-store.js', { spy: true });
vi.mock('./report-store.js', { spy: true });
vi.mock('./memory-reset-store.js', { spy: true });

const EMAIL = 'person@example.test';
const ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';

/** Every route that Phase 2 added. Written out, so that a lost entry in the code is noticed. */
const PHASE_2_ROUTES = [
  ['GET', '/v1/messenger/profile'],
  ['PUT', '/v1/messenger/profile'],
  ['POST', '/v1/messenger/invites'],
  ['GET', '/v1/messenger/invites'],
  ['DELETE', '/v1/messenger/invites/:id'],
  ['POST', '/v1/messenger/invites/redeem'],
  ['GET', '/v1/messenger/contacts'],
  ['POST', '/v1/messenger/contacts/:id/accept'],
  ['POST', '/v1/messenger/contacts/:id/decline'],
  ['DELETE', '/v1/messenger/contacts/:id'],
  ['GET', '/v1/messenger/blocks'],
  ['POST', '/v1/messenger/blocks'],
  ['DELETE', '/v1/messenger/blocks/:id'],
  ['POST', '/v1/messenger/reports'],
  ['GET', '/v1/admin/messenger/age-band-reviews'],
  ['PUT', '/v1/admin/messenger/accounts/:accountId/age-band'],
  ['GET', '/v1/admin/messenger/reports'],
  ['POST', '/v1/admin/messenger/reports/:id/read'],
  ['POST', '/v1/admin/messenger/reports/:id/close'],
  ['PUT', '/v1/admin/messenger/reports/:id/hold'],
  ['POST', '/v1/admin/messenger/accounts/:accountId/messaging-off'],
  ['GET', '/v1/admin/messenger/health'],
] as const;
/** Phase 6. Listed apart only so that each phase can be read by itself. */
const CALL_ROUTES = [
  ['GET', '/v1/messenger/calls'],
  ['POST', '/v1/messenger/calls/token'],
  ['POST', '/v1/messenger/calls/state'],
] as const;
const NAMES_PATH = '/v1/messenger/names';
/** Every route that Phase 3 added, written out for the same reason. */
const PHASE_3_ROUTES = [
  ['GET', '/v1/messenger/identity-check'],
  ['POST', '/v1/messenger/identity-check'],
  ['POST', '/v1/messenger/reset-permissions'],
  ['PUT', '/v1/messenger/reset-permissions/:id/key'],
  ['GET', '/v1/messenger/devices'],
  ['GET', '/v1/messenger/restart-mark'],
  ['PUT', '/v1/messenger/restart-mark/:id/answer'],
  ['POST', '/v1/messenger/reset-waits/check'],
  ['POST', '/v1/messenger/reset-waits'],
  ['POST', '/v1/messenger/reset-waits/stop'],
  ['PUT', '/v1/messenger/reset-waits/:id/shown'],
  ['DELETE', '/v1/messenger/reset-waits/:id'],
] as const;
const PEOPLE_LIST_ROUTES = [
  ['GET', '/v1/messenger/people'],
  ['POST', '/v1/messenger/people/listing'],
  ['DELETE', '/v1/messenger/people/listing'],
  ['POST', '/v1/messenger/people/requests'],
  ['POST', '/v1/messenger/presence'],
] as const;
const PHASE_1_PATHS = [
  '/v1/messenger/status',
  '/v1/messenger/session',
  '/v1/internal/messenger/policy',
];

/** A value that each setting of Phase 2 refuses while the messenger is on. */
const INVALID_SETTINGS = {
  DAYFLOW_MESSENGER_MINORS_ENABLED: 'yes',
  DAYFLOW_MESSENGER_INVITES_PER_DAY: '0',
  DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY: '-1',
  DAYFLOW_MESSENGER_NEW_ACCOUNT_DAYS: 'seven',
  DAYFLOW_MESSENGER_PENDING_REQUESTS_MAX: '1001',
  DAYFLOW_MESSENGER_WRONG_CODES_PER_HOUR: '1.5',
  DAYFLOW_MESSENGER_REPORTS_PER_DAY: 'none',
  DAYFLOW_MESSENGER_ACCOUNTS: 'someone',
};

const open: MessengerHarness[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(open.splice(0).map((h) => h.app.close()));
});

/** Stores and a Matrix connection that note every use and fail. */
function forbidden() {
  const used: string[] = [];
  const fail = (what: string): never => {
    used.push(what);
    throw new Error(`${what} was used`);
  };
  const store = <T extends object>(name: string): T =>
    new Proxy({} as T, { get: (_target, key) => () => fail(`${name}.${String(key)}`) });
  return {
    used,
    options: {
      messengerStore: store<MessengerStore>('messengerStore'),
      safetyStore: store<SafetyStore>('safetyStore'),
      reportStore: store<ReportStore>('reportStore'),
      resetStore: store<ResetStore>('resetStore'),
      matrixFetch: async () => fail('matrixFetch'),
      enableMessengerWorker: true,
    },
  };
}

describe('the relay with the messenger off', () => {
  it('has a complete list of the routes of Phases 2 and 3', () => {
    const files = readdirSync(import.meta.dirname).filter(
      (name) => name.endsWith('.ts') && !name.endsWith('.test.ts'),
    );
    const paths = files.flatMap((name) =>
      [...readFileSync(`${import.meta.dirname}/${name}`, 'utf8').matchAll(/'(\/v1\/[^']+)'/g)].map(
        (match) => match[1],
      ),
    );
    expect(new Set(paths.filter((path) => path?.includes('messenger')))).toEqual(
      new Set([
        ...PHASE_1_PATHS,
        NAMES_PATH,
        // The open directory (024). Its own tests cover both switches.
        '/v1/messenger/directory',
        // Phase 5. Its rooms route is under the same address.
        '/v1/messenger/push',
        ...[...PHASE_2_ROUTES, ...PHASE_3_ROUTES, ...CALL_ROUTES, ...PEOPLE_LIST_ROUTES].map(
          ([, path]) => path,
        ),
      ]),
    );
    expect(PEOPLE_LIST_ROUTES).toEqual(PEOPLE_ROUTES);
    expect(PHASE_3_ROUTES).toEqual([
      ...IDENTITY_CHECK_ROUTES,
      ...DEVICE_ROUTES,
      ...RESET_WAIT_ROUTES,
    ]);
    expect(PHASE_2_ROUTES).toEqual([
      ...CONTACT_ROUTES,
      ['POST', '/v1/messenger/reports'],
      ...MESSENGER_ADMIN_ROUTES,
    ]);
  });

  it('hides every route of Phases 2 and 3 in the same way as those of Phase 1', async () => {
    const { used, options } = forbidden();
    const h = await createMessengerHarness({ isEnabled: false, options });
    open.push(h);
    const who = await h.signIn(EMAIL);
    const callers = {
      nobody: {},
      person: { authorization: `Bearer ${who.accessToken}` },
      admin: { cookie: await h.signInAdmin() },
    };
    // The admin cookie is a real one: it opens the pages that exist.
    const adminPage = await h.app.inject({ url: '/v1/admin/users', headers: callers.admin });
    expect(adminPage.statusCode).toBe(200);

    for (const [name, headers] of Object.entries(callers)) {
      const ask = async (method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string) => {
        const res = await h.app.inject({
          method,
          url: path.replace(/:\w+/, ID),
          headers,
          ...(method === 'POST' || method === 'PUT' ? { payload: {} } : {}),
        });
        return {
          status: res.statusCode,
          body: res.body,
          type: res.headers['content-type'],
          cache: res.headers['cache-control'],
        };
      };
      const phase1 = await ask('POST', '/v1/messenger/session');
      expect(phase1).toEqual({
        status: 404,
        body: '{"error":{"code":"NOT_FOUND","message":"Not found."}}',
        type: 'application/json; charset=utf-8',
        cache: 'no-store',
      });
      const later = [
        ...PHASE_2_ROUTES,
        ...PHASE_3_ROUTES,
        ...PEOPLE_LIST_ROUTES,
        ['POST', NAMES_PATH] as const,
      ];
      for (const [method, path] of later) {
        expect(await ask(method, path), `${method} ${path} as ${name}`).toEqual(phase1);
      }
    }
    expect(used).toEqual([]);
  });

  it('builds no store of its own', async () => {
    const checks = { checkDb: async () => true, checkRedis: async () => true };
    const built = [
      vi.mocked(createMemorySafetyStore),
      vi.mocked(createMemoryReportStore),
      vi.mocked(createMemoryResetStore),
    ];
    for (const create of built) create.mockClear();

    const off = await buildServer({ config: loadConfig(makeValidTestEnv()), ...checks });
    await off.close();
    for (const create of built) expect(create).not.toHaveBeenCalled();

    // With the flag on it does, so the spies work.
    const on = await buildServer({ config: loadConfig(makeMessengerTestEnv()), ...checks });
    await on.close();
    for (const create of built) expect(create).toHaveBeenCalledOnce();
  });

  it('signs people in and out and deletes accounts without stores, timers or Matrix', async () => {
    const timers = vi.spyOn(globalThis, 'setInterval');
    const { used, options } = forbidden();
    const h = await createMessengerHarness({ isEnabled: false, options });
    open.push(h);
    const cookie = await h.signInAdmin();
    const phone = await h.signIn(EMAIL);
    const laptop = await h.signIn(EMAIL, { approve: true });
    const other = await h.signIn('other@example.test');
    const third = await h.signIn('third@example.test');

    const bearer = (who: SignedIn) => ({ authorization: `Bearer ${who.accessToken}` });
    const user = (who: SignedIn, path: string) => `/v1/admin/users/${who.accountId}${path}`;
    const steps = [
      ['POST', '/v1/auth/refresh', { cookie: laptop.refreshCookie }],
      ['DELETE', `/v1/devices/${laptop.deviceId}`, bearer(phone)],
      ['DELETE', '/v1/account', bearer(phone)],
      ['POST', '/v1/account/delete/cancel', bearer(phone)],
      ['POST', '/v1/auth/logout', { cookie: phone.refreshCookie }],
      ['DELETE', user(other, `/devices/${other.deviceId}`), { cookie }],
      ['POST', user(other, '/revoke-sessions'), { cookie }],
      ['PATCH', user(other, ''), { cookie }, { suspend: true }],
      ['POST', user(other, '/deletion'), { cookie }, { action: 'schedule' }],
      ['POST', user(third, '/deletion'), { cookie }, { action: 'purge' }],
    ] as const;
    for (const [method, url, headers, payload] of steps) {
      const res = await h.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
      expect(res.statusCode, `${method} ${url}: ${res.body}`).toBe(200);
    }

    expect(used).toEqual([]);
    expect(timers).not.toHaveBeenCalled();
  });

  it('answers a refresh with the fields of before, and a removed device hears only that its session ended', async () => {
    const { used, options } = forbidden();
    const h = await createMessengerHarness({ isEnabled: false, options });
    open.push(h);
    const phone = await h.signIn(EMAIL);
    const laptop = await h.signIn(EMAIL, { approve: true });
    const refresh = (cookie: string) =>
      h.app.inject({ method: 'POST', url: '/v1/auth/refresh', headers: { cookie } });

    const renewed = await refresh(laptop.refreshCookie);
    expect(renewed.statusCode).toBe(200);
    // Nothing of a wait or of messages started again, which the messenger adds when it has to.
    expect(Object.keys(renewed.json()).sort()).toEqual([
      ...['accessToken', 'account', 'device', 'deviceStatus', 'expiresInSeconds'],
    ]);

    const removed = await h.app.inject({
      method: 'DELETE',
      url: `/v1/devices/${laptop.deviceId}`,
      headers: { authorization: `Bearer ${phone.accessToken}` },
    });
    expect(removed.statusCode).toBe(200);
    const ended = await refresh(`df_refresh=${cookieFrom(renewed, 'df_refresh')}`);
    // DEVICE_REVOKED lets a browser delete its messages (D-33). With the messenger off nobody is told.
    expect([ended.statusCode, ended.json().error.code]).toEqual([401, 'SESSION_EXPIRED']);
    expect(used).toEqual([]);
  });

  it('would notice a use: with the messenger on, the same stores stop the start', async () => {
    const { used, options } = forbidden();
    await expect(createMessengerHarness({ options })).rejects.toThrow('was used');
    expect(used).toEqual(['safetyStore.endDisallowedSessions']);
  });

  it('starts with settings that are invalid', async () => {
    const h = await createMessengerHarness({ isEnabled: false, env: INVALID_SETTINGS });
    open.push(h);
    expect(h.config.messenger).toBeNull();
    const who = await h.signIn(EMAIL);
    const status = await h.app.inject({
      url: '/v1/messenger/status',
      headers: { authorization: `Bearer ${who.accessToken}` },
    });
    expect(status.json()).toEqual({ available: false });
  });

  it.each(Object.entries(INVALID_SETTINGS))('refuses %s=%s only when on', (name, value) => {
    expect(() => loadConfig(makeMessengerTestEnv({ [name]: value }))).toThrow(name);
    expect(loadConfig(makeValidTestEnv({ [name]: value })).messenger).toBeNull();
  });
});

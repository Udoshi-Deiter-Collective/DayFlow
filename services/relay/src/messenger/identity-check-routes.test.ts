import { Writable } from 'node:stream';
import type { InjectOptions } from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StepUpResult } from '../auth/step-up.js';
import { codeOf, wrongCodeFor } from '../auth/step-up-harness.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import type { FactorFacts } from './factors.js';
import { isUnrecordedPath } from './http.js';
import { isWithin, limitsFor, maskEmail, viewOf, waysAfterLoss } from './identity-check.js';
import {
  CHECK,
  createIdentityHarness,
  HOUR,
  type IdentityHarness,
  MINUTE,
  NOW,
  PERMISSIONS,
  type Who,
} from './identity-check-harness.js';
import { IDENTITY_CHECK_ROUTES } from './identity-check-routes.js';
import { RESET_PERMISSION_TTL_MS, type ResetStore } from './reset-store.js';
import { newMasterKey } from './reset-store-cases.js';

const EMAIL = 'ann@example.test';
const REFUSED = { status: 403, code: 'STEP_UP_REQUIRED' };
const NOT_OPEN = { status: 409, code: 'WAY_NOT_OPEN' };
const WAIT_EMAIL = { kind: 'after_wait', method: 'email', why: 'lost' };

let h: IdentityHarness;
const open: IdentityHarness[] = [];
const harness = async (
  options?: Parameters<typeof createIdentityHarness>[0],
): Promise<IdentityHarness> => {
  const made = await createIdentityHarness(options);
  open.push(made);
  return made;
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  h = await harness();
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((made) => made.app.close()));
  vi.useRealTimers();
});

const checksSent = (): number => h.mailer.sent.filter((m) => m.kind === 'identity_check').length;
const seedPasskey = (who: Who) =>
  h.repo.insertPasskey(who.accountId, {
    id: 'seeded-passkey-0000',
    credentialId: 'seeded',
    publicKey: Buffer.from('unused'),
    counter: 0,
    deviceType: 'singleDevice',
    backedUp: false,
    transports: [],
    label: 'Seeded',
  });

describe('with a passkey', () => {
  it('gives a permission of 10 minutes for the right proof', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    expect(await h.choice(who)).toEqual({ kind: 'now', method: 'passkey' });
    const check = await h.start(who);
    expect(check.body).toEqual({
      checkId: expect.any(String),
      methods: ['passkey'],
      expiresInSeconds: 600,
    });
    const proof = (await h.answerWithPasskey(who, check.body['checkId'], passkey)).body['proof'];
    const permission = await h.permit(who, proof as string);
    expect(permission.status).toBe(200);
    expect(permission.body).toEqual({
      permissionId: expect.any(String),
      expiresAt: new Date(Date.now() + RESET_PERMISSION_TTL_MS).toISOString(),
    });
    expect([...h.resetData.permissions.values()]).toMatchObject([
      { deviceId: who.deviceId, method: 'passkey', state: 'granted', masterKey: null },
    ]);
    expect(await h.audits(who)).toEqual(['messenger.identity_check_passed']);
  });

  it('gives the one refusal for anything else, and says nothing about the cause', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const proof = await h.proveWithPasskey(who, passkey);
    const refusals = [
      await h.permit(who, 'x'.repeat(43)),
      await h.permit(who, `${proof.slice(0, -1)}${proof.endsWith('A') ? 'B' : 'A'}`),
      await h.permit(await h.enterAgain(who), proof),
    ];
    for (const refusal of refusals) expect(refusal).toMatchObject(REFUSED);
    expect(new Set(refusals.map((r) => JSON.stringify(r.body))).size).toBe(1);
    expect(h.permissionCount()).toBe(0);
    expect(await h.audits(who)).toContain('messenger.identity_check_failed');
    // The right one still works once, and then never again.
    expect((await h.permit(who, proof)).status).toBe(200);
    expect(await h.permit(who, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(1);
  });

  it('opens the check for the passkeys that count only', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    // A second passkey, added just now in this sign-in.
    const added = await h.addPasskey(who);
    expect(await h.choice(who)).toEqual({ kind: 'now', method: 'passkey' });
    const fresh = await h.answerWithPasskey(
      who,
      (await h.start(who)).body['checkId'],
      added.passkey,
    );
    expect(fresh).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
    expect((await h.permit(who, await h.proveWithPasskey(who, passkey))).status).toBe(200);
  });

  it('is not replaced by a sign-in with that passkey a moment ago', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const fresh = await h.enterWithPasskey(who, passkey);
    expect(await h.choice(fresh)).toEqual({ kind: 'now', method: 'passkey' });
    // The same sign-in is enough to add another passkey.
    await h.addPasskey(fresh);
    expect((await h.call(fresh, 'POST', PERMISSIONS, NOW)).status).toBe(400);
    expect(await h.permit(fresh, 'x'.repeat(43))).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
  });
});

describe('with an authenticator', () => {
  it('gives a permission for a code, and offers no other method', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    expect(await h.choice(who)).toEqual({ kind: 'now', method: 'totp' });
    const check = await h.start(who);
    expect(check.body['methods']).toEqual(['totp', 'recovery_code']);
    const { checkId } = check.body;
    const wrong = await h.answerWithCode(who, checkId, 'totp', wrongCodeFor(codeOf(secret)));
    expect(wrong).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
    const email = await h.call(who, 'POST', '/v1/auth/step-up/email/start', { checkId });
    expect(email).toMatchObject({ status: 400, code: 'STEP_UP_METHOD_NOT_ALLOWED' });
    expect(checksSent()).toBe(0);

    const right = await h.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect((await h.permit(who, right.body['proof'] as string)).status).toBe(200);
    expect([...h.resetData.permissions.values()]).toMatchObject([{ method: 'totp' }]);
  });

  it('accepts a recovery code where the shared check does, and uses it up', async () => {
    const { who, recoveryCodes } = await h.settledAuthenticator(EMAIL);
    const code = recoveryCodes[0] ?? '';
    const answer = async () =>
      h.answerWithCode(who, (await h.start(who)).body['checkId'], 'recovery_code', code);
    const first = await answer();
    expect(first.status).toBe(200);
    expect((await h.permit(who, first.body['proof'] as string)).status).toBe(200);
    expect([...h.resetData.permissions.values()]).toMatchObject([{ method: 'totp' }]);
    expect(await answer()).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
  });
});

describe('the method is chosen again when the proof arrives', () => {
  it('refuses the proof when the way has closed, and uses it up', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const proof = await h.proveWithCode(who, secret);
    // A passkey appears: the strongest method is now another, and too new.
    const seeded = await seedPasskey(who);
    expect((await h.choice(who))['kind']).toBe('settling');
    expect(await h.permit(who, proof)).toMatchObject(REFUSED);
    // Undoing the change does not bring the proof back.
    await h.repo.deletePasskey(who.accountId, seeded.id);
    expect(await h.choice(who)).toEqual({ kind: 'now', method: 'totp' });
    expect(await h.permit(who, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    expect(await h.audits(who)).toEqual([
      'messenger.identity_check_failed',
      'messenger.identity_check_failed',
    ]);
  });

  it('opens nothing when the method at the start is gone a moment later', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { checkId } = (await h.start(who)).body;
    await seedPasskey(who);
    // The check that was opened for the authenticator still takes its code, but no permission follows.
    const answer = await h.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect(await h.permit(who, answer.body['proof'] as string)).toMatchObject(REFUSED);
    expect(await h.start(who)).toMatchObject(NOT_OPEN);
    expect(h.permissionCount()).toBe(0);
  });
});

describe('a way that is not open', () => {
  const closed: readonly (readonly [string, () => Promise<Who>])[] = [
    ['after_wait', () => h.enter(EMAIL)],
    [
      'settling',
      async () => {
        const who = await h.enter(EMAIL);
        await h.addPasskey(who);
        return who;
      },
    ],
    [
      'sign_in_again',
      async () => {
        const who = await h.enter(EMAIL);
        await h.addPasskey(who);
        h.later(25 * HOUR);
        return h.renew(who);
      },
    ],
  ];

  it.each(closed)('%s: no check can be started, and no email goes out', async (kind, make) => {
    const who = await make();
    expect((await h.choice(who))['kind']).toBe(kind);
    const sent = h.mailer.sent.length;
    expect(await h.start(who)).toMatchObject(NOT_OPEN);
    expect(await h.permit(who, 'x'.repeat(43))).toMatchObject(REFUSED);
    expect(h.mailer.sent).toHaveLength(sent);
    expect(h.permissionCount()).toBe(0);
  });

  it('none: the same, for a sign-in that the store does not know', async () => {
    const unknown = await harness({
      wrapReset: (store): ResetStore => ({ ...store, readFacts: async () => null }),
    });
    const who = await unknown.enter(EMAIL);
    const read = await unknown.call(who, 'GET', CHECK);
    expect(read.body).toEqual({
      choice: { kind: 'none' },
      maskedEmail: 'a•••@example.test',
      afterLoss: [],
      starts: { left: 3, oneFrom: null, twoFrom: null },
      wait: null,
      firstSetupRefused: false,
    });
    expect(await unknown.start(who)).toMatchObject(NOT_OPEN);
    expect(await unknown.permit(who, 'x'.repeat(43))).toMatchObject(REFUSED);
    expect(unknown.permissionCount()).toBe(0);
  });

  it('refuses a way that the schema does not know, and fields that do not belong', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const stepUpProof = await h.proveWithPasskey(who, passkey);
    const bodies = [
      {},
      { way: 'later' },
      { way: 'after_wait' },
      { way: 'first_setup' },
      { way: 'now', lost: ['passkey'] },
      { way: 'now', waitId: '01ARZ3NDEKTSV4RRFFQ69G5FAV' },
      { way: ['now'] },
    ];
    for (const body of bodies) {
      const at = JSON.stringify(body);
      expect(await h.call(who, 'POST', CHECK, body), at).toMatchObject({
        status: 400,
        code: 'INVALID_REQUEST',
      });
      expect(await h.call(who, 'POST', PERMISSIONS, { ...body, stepUpProof }), at).toMatchObject({
        status: 400,
        code: 'INVALID_REQUEST',
      });
    }
    expect((await h.call(who, 'POST', PERMISSIONS, NOW)).status).toBe(400);
    expect((await h.call(who, 'POST', PERMISSIONS, { ...NOW, stepUpProof: 'short' })).status).toBe(
      400,
    );
    // None of them used the proof up.
    expect((await h.permit(who, stepUpProof)).status).toBe(200);
  });
});

describe('reading the choice', () => {
  it('names the way and what would follow a loss, and starts nothing', async () => {
    const who = await h.enter(EMAIL);
    const sent = h.mailer.sent.length;
    const read = await h.call(who, 'GET', CHECK);
    expect(read.body).toEqual({
      choice: { kind: 'after_wait', method: 'email', why: 'only_email' },
      maskedEmail: 'a•••@example.test',
      afterLoss: [],
      starts: { left: 3, oneFrom: null, twoFrom: null },
      wait: null,
      firstSetupRefused: false,
    });
    expect(h.mailer.sent).toHaveLength(sent);
    expect(await h.audits(who)).toEqual([]);
  });

  it('gives the end of the 24 hours for a factor that is too new', async () => {
    const who = await h.enter(EMAIL);
    const addedAt = Date.now();
    await h.addPasskey(who);
    expect(await h.choice(who)).toEqual({
      kind: 'settling',
      until: new Date(addedAt + 24 * HOUR).toISOString(),
    });
    h.later(24 * HOUR - MINUTE);
    expect((await h.choice(await h.renew(who)))['kind']).toBe('settling');
    h.later(MINUTE);
    expect(await h.choice(await h.renew(who))).toEqual({
      kind: 'sign_in_again',
      method: 'passkey',
    });
  });

  it('has one way after a loss for one strong factor', async () => {
    const { who } = await h.settledPasskey(EMAIL);
    expect((await h.call(who, 'GET', CHECK)).body['afterLoss']).toEqual([
      { lost: ['passkey'], choice: WAIT_EMAIL },
    ]);
    const other = await h.settledAuthenticator('ben@example.test');
    expect((await h.call(other.who, 'GET', CHECK)).body['afterLoss']).toEqual([
      { lost: ['totp'], choice: WAIT_EMAIL },
    ]);
  });

  it('has two ways after a loss for two, also if the next one is too new or too late', async () => {
    const { who } = await h.settledPasskey(EMAIL);
    const addedAt = Date.now();
    await h.addAuthenticator(who);
    const read = async (as: Who) => (await h.call(as, 'GET', CHECK)).body;
    expect(await read(who)).toMatchObject({
      choice: { kind: 'now', method: 'passkey' },
      afterLoss: [
        {
          lost: ['passkey'],
          choice: { kind: 'settling', until: new Date(addedAt + 24 * HOUR).toISOString() },
        },
        { lost: ['passkey', 'totp'], choice: WAIT_EMAIL },
      ],
    });
    h.later(25 * HOUR);
    const renewed = await h.renew(who);
    expect((await read(renewed))['afterLoss']).toEqual([
      { lost: ['passkey'], choice: { kind: 'sign_in_again', method: 'totp' } },
      { lost: ['passkey', 'totp'], choice: WAIT_EMAIL },
    ]);
    expect((await read(await h.enterAgain(renewed)))['afterLoss']).toEqual([
      { lost: ['passkey'], choice: { kind: 'after_wait', method: 'totp', why: 'lost' } },
      { lost: ['passkey', 'totp'], choice: WAIT_EMAIL },
    ]);
    expect(checksSent()).toBe(0);
  });
});

describe('the shared check', () => {
  it('does not let a browser open the purpose itself', async () => {
    const { who } = await h.settledPasskey(EMAIL);
    const opened = await h.call(who, 'POST', '/v1/auth/step-up', {
      purpose: 'messenger.start_again',
    });
    expect(opened).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
    expect((await h.call(who, 'POST', '/v1/auth/step-up', { purpose: 'passkey.add' })).status).toBe(
      200,
    );
  });
});

describe('the permission and its key', () => {
  const permitted = async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const permission = await h.permit(who, await h.proveWithPasskey(who, passkey));
    return { who, id: permission.body['permissionId'], body: permission.body };
  };

  it('is tied to the new public key, and answers the same for the same key again', async () => {
    const { who, id, body } = await permitted();
    const key = newMasterKey();
    const tied = await h.tie(who, id, key);
    expect(tied).toMatchObject({ status: 200, body });
    expect(await h.tie(who, id, key)).toEqual(tied);
    expect(await h.tie(who, id, newMasterKey())).toMatchObject(REFUSED);
    expect([...h.resetData.permissions.values()]).toMatchObject([{ masterKey: key }]);
  });

  it('refuses what is no public key, before the store is asked', async () => {
    const { who, id } = await permitted();
    const bodies = [
      {},
      { masterKey: 'short' },
      { masterKey: `${newMasterKey()}=` },
      { masterKey: newMasterKey().replace(/.$/, '-') },
      { masterKey: newMasterKey(), userId: '@someone:localhost' },
    ];
    for (const body of bodies) {
      const res = await h.call(who, 'PUT', `${PERMISSIONS}/${String(id)}/key`, body);
      expect(res, JSON.stringify(body)).toMatchObject({ status: 400, code: 'INVALID_REQUEST' });
    }
    const odd = await h.call(who, 'PUT', `${PERMISSIONS}/a%00b/key`, { masterKey: newMasterKey() });
    expect(odd.status).toBe(400);
    expect([...h.resetData.permissions.values()]).toMatchObject([{ masterKey: null }]);
  });

  it('gives the one refusal for a permission that is unknown, ended or of somebody else', async () => {
    const { who, id } = await permitted();
    const stranger = await h.enter('mallory@example.test');
    const refusals = [await h.tie(stranger, id), await h.tie(who, '01ARZ3NDEKTSV4RRFFQ69G5FAV')];
    h.later(RESET_PERMISSION_TTL_MS + MINUTE);
    refusals.push(await h.tie(await h.renew(who), id));
    for (const refusal of refusals) expect(refusal).toMatchObject(REFUSED);
    expect(new Set(refusals.map((r) => JSON.stringify(r.body))).size).toBe(1);
  });
});

describe('when a store is down', () => {
  it('grants nothing without Redis', async () => {
    let isDown = false;
    const memory = createMemoryChallengeStore();
    const challenges = new Proxy(memory, {
      get: (target, key: keyof typeof memory) =>
        isDown
          ? async () => {
              throw new Error('redis is down');
            }
          : target[key],
    });
    const broken = await harness({ options: { challenges } });
    const { who, passkey } = await broken.settledPasskey(EMAIL);
    const proof = await broken.proveWithPasskey(who, passkey);
    isDown = true;
    expect((await broken.start(who)).status).toBe(500);
    expect((await broken.permit(who, proof)).status).toBe(500);
    expect(broken.permissionCount()).toBe(0);
  });

  it('grants nothing without the database', async () => {
    let isDown = false;
    const failing = (store: ResetStore): ResetStore =>
      new Proxy(store, {
        get: (target, key: keyof ResetStore) =>
          isDown
            ? async () => {
                throw new Error('postgres is down');
              }
            : target[key],
      });
    const broken = await harness({ wrapReset: failing });
    const { who, passkey } = await broken.settledPasskey(EMAIL);
    const proof = await broken.proveWithPasskey(who, passkey);
    isDown = true;
    for (const res of [
      await broken.call(who, 'GET', CHECK),
      await broken.start(who),
      await broken.permit(who, proof),
      await broken.tie(who, '01ARZ3NDEKTSV4RRFFQ69G5FAV'),
    ]) {
      expect(res).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
    }
    expect(broken.permissionCount()).toBe(0);
  });

  it('grants nothing when the store refuses the device at the last moment', async () => {
    const refusing = await harness({
      wrapReset: (store): ResetStore => ({ ...store, grantPermission: async () => null }),
    });
    const { who, passkey } = await refusing.settledPasskey(EMAIL);
    const proof = await refusing.proveWithPasskey(who, passkey);
    expect(await refusing.permit(who, proof)).toMatchObject(REFUSED);
    expect(await refusing.audits(who)).toEqual(['messenger.identity_check_failed']);
  });
});

// Path, status and time of these requests would show who lost their keys, and when.
describe('the logs of requests', () => {
  const PRIVATE = /dentity-check|eset-permissions/;
  const recorded = async (isEnabled: boolean) => {
    const lines: string[] = [];
    const logged = await harness({
      isEnabled,
      env: { LOG_LEVEL: 'trace' },
      options: {
        logDestination: new Writable({
          write(chunk, _encoding, done) {
            lines.push(String(chunk));
            done();
          },
        }),
      },
    });
    const who = await logged.enter(EMAIL);
    const headers = { authorization: `Bearer ${who.accessToken}` };
    const requests: InjectOptions[] = IDENTITY_CHECK_ROUTES.flatMap(([method, route]) => {
      const url = route.replace(':id', '01ARZ3NDEKTSV4RRFFQ69G5FAV');
      const write = method === 'GET' ? {} : { payload: NOW };
      return [
        { method, url, headers, ...write },
        { method, url: `${url}?x=1`, ...write },
        {
          method,
          url: url.replace(
            /messenger\/(.)/,
            (_, c: string) => `messenger/%${c.charCodeAt(0).toString(16)}`,
          ),
          ...write,
        },
        { method, url, headers: { ...headers, 'content-type': 'application/json' }, payload: '{' },
        {
          method: 'OPTIONS' as const,
          url,
          headers: { origin: 'https://app.example.test', 'access-control-request-method': method },
        },
        { method: 'PATCH' as const, url, headers },
        { method: 'GET' as const, url: `${url}/more`, headers },
      ];
    });
    for (const request of requests) await logged.app.inject(request);
    const status = await logged.app.inject({ url: '/v1/messenger/status', headers });
    expect(status.statusCode).toBe(200);
    await logged.app.close(); // writes the request records
    const { items } = await logged.adminRepo.queryHttpLogs({ limit: 500 });
    return { log: lines.join(''), records: JSON.stringify(items) };
  };

  it('hold none of these paths, whatever the request and the answer', async () => {
    const { log, records } = await recorded(true);
    for (const text of [log, records]) expect(text).toContain('/v1/messenger/status');
    for (const text of [log, records]) expect(text).not.toMatch(PRIVATE);
  });

  it('are as they were while the messenger is off', async () => {
    const { log, records } = await recorded(false);
    for (const text of [log, records]) expect(text).toMatch(PRIVATE);
  });

  it('know the paths by any spelling', () => {
    for (const [, route] of IDENTITY_CHECK_ROUTES) {
      for (const url of [route, route.toUpperCase(), `${route}?x=1`, `${route}/more`]) {
        expect(isUnrecordedPath(url), url).toBe(true);
      }
    }
    expect(isUnrecordedPath('/v1/messenger/identity-checks')).toBe(false);
    expect(isUnrecordedPath('/v1/messenger/status')).toBe(false);
  });
});

describe('the rules between the routes and the shared check', () => {
  const NOW_MS = 1_800_000_000_000;
  const facts = (changes: Partial<FactorFacts> = {}): FactorFacts => ({
    now: NOW_MS,
    sessionStartedAt: NOW_MS - HOUR,
    passkeys: [],
    totpVerifiedAt: null,
    emailSince: 0,
    lostFactors: [],
    ...changes,
  });
  const result = (changes: Partial<StepUpResult>): StepUpResult => ({
    accountId: 'acct',
    familyId: 'fam',
    purpose: 'messenger.start_again',
    source: 'check',
    method: 'passkey',
    credentialId: 'a',
    basis: null,
    ...changes,
  });
  const passkeyNow = { kind: 'now', method: 'passkey', passkeyIds: ['a', 'b'] } as const;
  const totpNow = { kind: 'now', method: 'totp', passkeyIds: [] } as const;

  it('lets only the one method answer, and nothing while the way is closed', () => {
    expect(limitsFor(passkeyNow)).toEqual({ methods: ['passkey'], credentialIds: ['a', 'b'] });
    expect(limitsFor(totpNow)).toEqual({ methods: ['totp', 'recovery_code'], credentialIds: [] });
    for (const closed of [
      { kind: 'none' },
      { kind: 'settling', until: 5 },
      { kind: 'sign_in_again', method: 'passkey' },
      { kind: 'after_wait', method: 'email', why: 'only_email' },
    ] as const) {
      expect(limitsFor(closed)).toEqual({ methods: [], credentialIds: [] });
    }
  });

  it('accepts a passed check only for that method, and a passkey only if it counts', () => {
    const passkeys = limitsFor(passkeyNow);
    expect(isWithin(result({}), passkeys)).toBe(true);
    expect(isWithin(result({ credentialId: 'c' }), passkeys)).toBe(false);
    expect(isWithin(result({ credentialId: null }), passkeys)).toBe(false);
    expect(isWithin(result({ method: 'totp', credentialId: null }), passkeys)).toBe(false);
    expect(isWithin(result({ source: 'recent_sign_in' }), passkeys)).toBe(false);
    const codes = limitsFor(totpNow);
    expect(isWithin(result({ method: 'totp', credentialId: null }), codes)).toBe(true);
    expect(isWithin(result({ method: 'recovery_code', credentialId: null }), codes)).toBe(true);
    for (const method of ['passkey', 'email', 'oauth'] as const) {
      expect(isWithin(result({ method }), codes)).toBe(false);
      expect(isWithin(result({ method }), limitsFor({ kind: 'none' }))).toBe(false);
    }
  });

  it('shows the browser no credential ID, and times as text', () => {
    expect(viewOf(passkeyNow)).toEqual({ kind: 'now', method: 'passkey' });
    expect(viewOf({ kind: 'settling', until: NOW_MS })).toEqual({
      kind: 'settling',
      until: '2027-01-15T08:00:00.000Z',
    });
    expect(viewOf({ kind: 'none' })).toEqual({ kind: 'none' });
  });

  it('lists nothing after a loss without facts, or while the strongest factor does not count', () => {
    expect(waysAfterLoss(null)).toEqual([]);
    expect(waysAfterLoss(facts())).toEqual([]);
    const fresh = facts({ passkeys: [{ id: 'a', createdAt: NOW_MS - MINUTE }] });
    expect(waysAfterLoss(fresh)).toEqual([]);
  });

  it('masks an address to its first letter and its domain', () => {
    expect(maskEmail('person@example.test')).toBe('p•••@example.test');
    expect(maskEmail('p@example.test')).toBe('p•••@example.test');
    expect(maskEmail('"odd@name"@example.test')).toBe('"•••@example.test');
    expect(maskEmail('@example.test')).toBe('•••');
    expect(maskEmail('nothing')).toBe('•••');
  });
});

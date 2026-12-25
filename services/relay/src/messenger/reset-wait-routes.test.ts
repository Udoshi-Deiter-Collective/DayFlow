import { Writable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeOf } from '../auth/step-up-harness.js';
import { newUlid } from '../crypto/ulid.js';
import { isUnrecordedPath } from './http.js';
import {
  type Answer,
  CHECK,
  createIdentityHarness,
  HOUR,
  type IdentityHarness,
  MINUTE,
  PERMISSIONS,
  type Who,
} from './identity-check-harness.js';
import type { LostFactor, ResetStore } from './reset-store.js';
import { announcementEmail } from './reset-wait-email.js';
import { RESET_WAIT_ROUTES, STOP_PAGE } from './reset-wait-routes.js';
import type { SignedIn } from './test-harness.js';

const EMAIL = 'ann@example.test';
const WAITS = '/v1/messenger/reset-waits';
const DAY = 24 * HOUR;
const REFUSED = { status: 403, code: 'STEP_UP_REQUIRED' };
const NOT_OPEN = { status: 409, code: 'WAY_NOT_OPEN' };
const FREE = { left: 3, oneFrom: null, twoFrom: null };
const BOTH: LostFactor[] = ['passkey', 'totp'];
const notStarted = (reason: string, possibleAt: string | null = null) => ({
  status: 409,
  body: {
    error: { code: 'WAIT_NOT_STARTED', message: 'The wait has not begun.' },
    details: { reason, possibleAt },
  },
});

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
  vi.setSystemTime(Date.UTC(2026, 11, 24, 20, 40));
  h = await harness();
});
afterEach(async () => {
  await Promise.all(open.splice(0).map((made) => made.app.close()));
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Caller = Pick<SignedIn, 'accessToken' | 'accountId' | 'deviceId'>;
const iso = (at: number): string => new Date(at).toISOString();
const announcements = () => h.mailer.sent.filter((mail) => mail.kind === 'timed_notice');
const codes = () => h.mailer.sent.filter((mail) => mail.kind === 'identity_check');
const tokenOf = (text = announcements().at(-1)?.summary ?? ''): string =>
  text.match(/#(\S+)/)?.[1] ?? '';
const read = async (who: Caller) => (await h.call(who, 'GET', CHECK)).body;
const waitOf = async (who: Caller) => (await read(who))['wait'] as Record<string, unknown> | null;
const openCheck = (who: Caller, lost: readonly LostFactor[]) =>
  h.call(who, 'POST', `${WAITS}/check`, { lost });
const start = (who: Caller, lost: readonly LostFactor[], stepUpProof: string) =>
  h.call(who, 'POST', WAITS, { lost, stepUpProof });
const stopByLink = (token: string) => h.call(null, 'POST', `${WAITS}/stop`, { token });
const stopHere = (who: Caller, id: unknown) => h.call(who, 'DELETE', `${WAITS}/${String(id)}`);
const shown = (who: Caller, id: unknown) => h.call(who, 'PUT', `${WAITS}/${String(id)}/shown`);
const waitEvents = async (who: Caller) =>
  (await h.repo.listAuditEvents(who.accountId, 200))
    .filter((event) => event.eventType.startsWith('messenger.wait'))
    .map(({ eventType, deviceId, metadata }) => ({ eventType, deviceId, metadata }))
    .reverse();

/** Signed in a minute ago: the address is older than anything that follows. */
async function entered(email = EMAIL): Promise<Who> {
  const who = await h.enter(email);
  h.later(MINUTE);
  return who;
}
/** The proof that starts a wait: a code by email, or one of the app. */
async function proofFor(who: Caller, lost: readonly LostFactor[], secret?: string) {
  const check = await openCheck(who, lost);
  expect(check, JSON.stringify(check.body)).toMatchObject({
    status: 200,
    body: { methods: secret ? ['totp', 'recovery_code'] : ['email'], expiresInSeconds: 600 },
  });
  const { checkId } = check.body;
  if (!secret) {
    const sent = await h.call(who, 'POST', '/v1/auth/step-up/email/start', { checkId });
    expect(sent, JSON.stringify(sent.body)).toMatchObject({ status: 202 });
  }
  const passed = secret
    ? await h.answerWithCode(who as Who, checkId, 'totp', codeOf(secret))
    : await h.answerWithCode(who as Who, checkId, 'email', codes().at(-1)?.code ?? '');
  expect(passed, JSON.stringify(passed.body)).toMatchObject({ status: 200 });
  return String(passed.body['proof']);
}
/** The whole way to a wait that runs, or the test fails. */
async function begun(who: Caller, lost: readonly LostFactor[] = [], secret?: string) {
  const answer = await start(who, lost, await proofFor(who, lost, secret));
  expect(answer, JSON.stringify(answer.body)).toMatchObject({
    status: 200,
    body: { wait: { state: 'waiting' } },
  });
  return answer.body['wait'] as Record<string, unknown> & { readonly id: string };
}
/** A start by the store alone, for what needs many of them: no proof and no email. */
async function stored(who: Caller, changes: Partial<Parameters<ResetStore['createWait']>[1]> = {}) {
  const id = newUlid();
  const wait = { id, deviceId: who.deviceId, method: 'email', lost: [], steps: 1 } as const;
  const made = { ...wait, previousId: null, tokenHash: `hash-${id}`, ...changes };
  expect(await h.reset.createWait(who.accountId, made)).toBe('created');
  expect(await h.reset.beginWait(who.accountId, made.id)).toBe('begun');
  return made.id;
}
/** Someone with a passkey and an authenticator that both count. */
async function withBoth() {
  const first = await h.enter(EMAIL);
  const { passkey } = await h.addPasskey(first);
  const { secret } = await h.addAuthenticator(first);
  h.later(25 * HOUR);
  return { who: await h.enterAgain(first), passkey, secret };
}

describe('starting the wait', () => {
  it('needs a code by email for an account with email only, announces it, and then waits', async () => {
    const who = await entered();
    const tablet = await h.signIn(EMAIL, { approve: true });
    expect(await read(who)).toMatchObject({ starts: FREE, wait: null, firstSetupRefused: false });
    const at = Date.now();

    const proof = await proofFor(who, []);
    expect(codes().at(-1)).toMatchObject({
      to: EMAIL,
      summary: 'ask to start your messages again',
    });
    // The proof alone begins nothing.
    expect(await waitOf(who)).toBeNull();
    expect(announcements()).toEqual([]);

    const answer = await start(who, [], proof);
    expect(answer.status).toBe(200);
    const wait = {
      id: expect.any(String),
      state: 'waiting',
      method: 'email',
      lost: [],
      step: { at: 1, of: 1 },
      startedAt: iso(at),
      endsAt: iso(at + DAY),
      usableUntil: iso(at + 8 * DAY),
      earliestAt: iso(at + DAY),
      startedHere: true,
      used: false,
      reason: null,
    };
    expect(answer.body).toEqual({ wait });
    expect(await read(who)).toMatchObject({
      wait,
      starts: { left: 2, oneFrom: null, twoFrom: null },
    });
    expect(await waitOf(tablet)).toEqual({ ...wait, startedHere: false });

    const token = tokenOf();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(announcements()).toEqual(
      [
        {
          kind: 'timed_notice',
          to: EMAIL,
          ...announcementEmail({
            kind: 'one',
            at: iso(at),
            confirmedBy: 'email',
            link: `${h.config.webOrigin}${STOP_PAGE}#${token}`,
          }),
        },
      ].map(({ text, ...mail }) => ({ ...mail, summary: text })),
    );
    expect(announcements()[0]?.summary).toContain('On 24 December at 20:41 UTC, someone confirmed');
    expect(await waitEvents(who)).toEqual([
      {
        eventType: 'messenger.wait_started',
        deviceId: who.deviceId,
        metadata: { method: 'email', step: 1, of: 1 },
      },
    ]);
    // No permission came of it.
    expect(h.permissionCount()).toBe(0);
    // The token is stored only as a keyed hash.
    expect(JSON.stringify([...h.resetData.waits.values()])).not.toContain(token);
  });

  it('is ready after 24 hours, and over after 7 days more', async () => {
    const who = await entered();
    const { id } = await begun(who);
    h.later(DAY - MINUTE);
    expect(await waitOf(await h.renew(who))).toMatchObject({ id, state: 'waiting' });
    h.later(MINUTE);
    expect(await waitOf(await h.renew(who))).toMatchObject({ id, state: 'ready', reason: null });
    h.later(7 * DAY);
    expect(await waitOf(await h.renew(who))).toMatchObject({
      id,
      state: 'over',
      reason: 'expired',
    });
  });

  it('takes the authenticator for a lost passkey, and announces that', async () => {
    const { who, secret } = await withBoth();
    expect((await openCheck(who, [])).code).toBe('WAY_NOT_OPEN');
    const wait = await begun(who, ['passkey'], secret);
    expect(wait).toMatchObject({ method: 'totp', lost: ['passkey'], step: { at: 1, of: 1 } });
    expect(announcements().at(-1)?.summary).toContain('someone confirmed your authenticator app');
    expect(codes()).toEqual([]);
  });

  it('takes a code by email for a lost passkey without an authenticator', async () => {
    const { who } = await h.settledPasskey(EMAIL);
    const wait = await begun(who, ['passkey']);
    expect(wait).toMatchObject({ method: 'email', lost: ['passkey'], step: { at: 1, of: 1 } });
  });

  it('takes a code by email for a lost authenticator, although the account has one', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const wait = await begun(who, ['totp']);
    expect(wait).toMatchObject({ method: 'email', lost: ['totp'], step: { at: 1, of: 1 } });
    expect(announcements().at(-1)?.summary).toContain('a code sent to this address');

    // Email beside the authenticator counts for nothing else. Not for starting again at once:
    const check = await h.start(await h.renew(who));
    expect(check.body['methods']).toEqual(['totp', 'recovery_code']);
    const sent = await h.call(who, 'POST', '/v1/auth/step-up/email/start', {
      checkId: check.body['checkId'],
    });
    expect(sent).toMatchObject({ status: 400, code: 'STEP_UP_METHOD_NOT_ALLOWED' });
    // And the proof for a wait is worth nothing for a permission, also beside one that is.
    await stopHere(who, wait.id);
    const forWait = await proofFor(who, ['totp']);
    expect(await h.permit(who, forWait)).toMatchObject(REFUSED);
    h.later(MINUTE);
    expect(await h.permit(who, await h.proveWithCode(who, secret))).toMatchObject({ status: 200 });
    // Nor for the shared purposes, which the browser opens itself.
    for (const purpose of ['passkey.add', 'passkey.remove', 'totp.enroll']) {
      const opened = await h.call(who, 'POST', '/v1/auth/step-up', { purpose });
      expect(opened.body['methods'], purpose).toEqual(['totp', 'recovery_code']);
    }
    const options = await h.call(who, 'POST', '/v1/auth/passkey/register/options', {
      stepUpProof: forWait,
    });
    expect(options).toMatchObject(REFUSED);
  });

  it('goes two steps down for a lost passkey and authenticator, each with its own email and proof', async () => {
    const { who } = await withBoth();
    const at = Date.now();
    const first = await begun(who, BOTH);
    expect(first).toMatchObject({
      method: 'totp',
      lost: BOTH,
      step: { at: 1, of: 2 },
      endsAt: iso(at + DAY),
      // 48 hours at the earliest: the second wait does not begin by itself.
      earliestAt: iso(at + 2 * DAY),
    });
    expect(announcements().at(-1)).toMatchObject({
      subject: 'someone asked to start your messages again',
      summary: expect.stringContaining('They said that your passkey and your authenticator app'),
    });
    // Two of the three are taken at once, so that the second step is never refused for the limit.
    expect((await read(who))['starts']).toEqual({
      left: 1,
      oneFrom: null,
      twoFrom: iso(at + 30 * DAY),
    });

    // Not before the first is ready: the same wait comes back, and nothing is sent.
    const early = await openCheck(who, BOTH);
    expect(early).toMatchObject({ status: 200, body: { wait: { id: first.id } } });
    h.later(DAY + HOUR);
    const later = await h.renew(who);
    expect(await waitOf(later)).toMatchObject({ id: first.id, state: 'ready' });
    const second = await begun(later, BOTH);
    expect(second).toMatchObject({
      method: 'email',
      lost: BOTH,
      step: { at: 2, of: 2 },
      startedAt: iso(at + DAY + HOUR),
      earliestAt: iso(at + 2 * DAY + HOUR),
    });
    expect(second.id).not.toBe(first.id);
    expect(announcements()).toHaveLength(2);
    expect(announcements().at(-1)).toMatchObject({
      subject: 'someone asked again to start your messages again',
      summary: expect.stringContaining('started the second and last wait'),
    });
    // The second step took no further start.
    expect((await read(later))['starts']).toMatchObject({ left: 1 });
    expect(
      (await waitEvents(later)).map(({ eventType, metadata }) => [eventType, metadata]),
    ).toEqual([
      ['messenger.wait_started', { method: 'totp', step: 1, of: 2 }],
      ['messenger.wait_ended', { reason: 'continued' }],
      ['messenger.wait_started', { method: 'email', step: 2, of: 2 }],
    ]);
  });

  it('gives no wait to an account whose passkey counts and is not reported lost', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    expect(await openCheck(who, [])).toMatchObject(NOT_OPEN);
    // Not with a proof for something else either, and not with one that looks right.
    for (const proof of [await h.proveWithPasskey(who, passkey), 'x'.repeat(43)]) {
      expect(await start(who, [], proof)).toMatchObject(REFUSED);
    }
    expect(await waitOf(who)).toBeNull();
    expect(announcements()).toEqual([]);
    expect((await read(who))['starts']).toEqual(FREE);
  });

  it('refuses a body that is not exactly as agreed', async () => {
    const who = await entered();
    const stepUpProof = await proofFor(who, []);
    for (const body of [
      {},
      { lost: ['email'] },
      { lost: ['totp', 'passkey'] },
      { lost: ['passkey', 'passkey'] },
      { lost: 'passkey' },
      { lost: [], way: 'after_wait' },
    ]) {
      expect(await h.call(who, 'POST', `${WAITS}/check`, body), JSON.stringify(body)).toMatchObject(
        { status: 400, code: 'INVALID_REQUEST' },
      );
      expect(await h.call(who, 'POST', WAITS, { ...body, stepUpProof })).toMatchObject({
        status: 400,
      });
    }
    expect(await h.call(who, 'POST', WAITS, { lost: [] })).toMatchObject({ status: 400 });
    expect(await start(who, [], stepUpProof)).toMatchObject({ status: 200 });
  });

  it('needs a session on an approved device of an account that may use messages', async () => {
    const who = await entered();
    const pending = await h.signIn(EMAIL);
    const proof = await proofFor(who, []);
    for (const [method, path] of RESET_WAIT_ROUTES) {
      if (path.endsWith('/stop')) continue;
      const url = path.replace(':id', newUlid());
      expect((await h.call(null, method, url, { lost: [] })).status, url).toBe(401);
      expect((await h.call(pending, method, url, { lost: [] })).status, url).toBe(403);
    }
    await h.repo.requestAccountDeletion(who.accountId, new Date(Date.now() + 7 * DAY));
    expect((await openCheck(who, [])).code).toBe('ACCOUNT_DELETION_SCHEDULED');
    expect((await start(who, [], proof)).code).toBe('ACCOUNT_DELETION_SCHEDULED');
    expect(announcements()).toEqual([]);
  });
});

describe('a second start', () => {
  it('returns the wait unchanged from any session, and sends nothing', async () => {
    const who = await entered();
    const tablet = await h.signIn(EMAIL, { approve: true });
    const proof = await proofFor(who, []);
    const spare = await proofFor(who, []);
    const first = (await start(who, [], proof)).body['wait'];
    const mails = h.mailer.sent.length;
    for (const pass of [HOUR, DAY]) {
      h.later(pass);
      const [here, there] = [await h.renew(who), await h.renew({ ...tablet, email: EMAIL })];
      const state = pass === HOUR ? 'waiting' : 'ready';
      for (const caller of [here, there]) {
        const startedHere = caller === here;
        const same = { status: 200, body: { wait: { ...(first as object), state, startedHere } } };
        expect(await openCheck(caller, [])).toEqual({ ...same, code: '' });
        expect(await start(caller, [], spare)).toEqual({ ...same, code: '' });
      }
    }
    expect(h.mailer.sent).toHaveLength(mails);
    expect(h.resetData.waits.size).toBe(1);
  });

  it('makes one wait and one email of two starts that arrive together', async () => {
    const who = await entered();
    const proofs = [await proofFor(who, []), await proofFor(who, [])];
    const answers = await Promise.all(proofs.map((proof) => start(who, [], proof)));
    for (const answer of answers) expect(answer.status).toBe(200);
    expect(announcements()).toHaveLength(1);
    expect(h.resetData.waits.size).toBe(1);
    expect(await waitOf(who)).toMatchObject({ state: 'waiting' });
  });
});

describe('between the proof and the start', () => {
  it('refuses the proof of an authenticator that was replaced or removed since', async () => {
    const { who, secret } = await withBoth();
    const proof = await proofFor(who, ['passkey'], secret);
    const factor = await h.repo.getTotpFactor(who.accountId);
    await h.repo.deleteTotpFactor(who.accountId, factor?.encryptedSecret ?? Buffer.alloc(0));
    expect(await start(who, ['passkey'], proof)).toMatchObject(REFUSED);
    expect(await waitOf(who)).toBeNull();
    expect(announcements()).toEqual([]);
    expect((await read(who))['starts']).toEqual(FREE);
  });

  it('refuses a code by email after a factor was added', async () => {
    const who = await entered();
    const proof = await proofFor(who, []);
    await h.addPasskey(who);
    expect(await start(who, [], proof)).toMatchObject(REFUSED);
    expect(await waitOf(who)).toBeNull();
    expect(announcements()).toEqual([]);
    expect(await h.audits(who)).toContain('messenger.identity_check_failed');
  });

  it('begins no wait if a factor changes while the email is being sent, and counts the start', async () => {
    const who = await entered();
    const proof = await proofFor(who, []);
    const send = h.mailer.sendTimedNotice.bind(h.mailer);
    vi.spyOn(h.mailer, 'sendTimedNotice').mockImplementation(async (mail) => {
      await h.adminRepo.appendAdminAudit({
        id: newUlid(),
        adminUsername: 'admin',
        sessionId: null,
        action: 'user.force_verified',
        targetType: 'account',
        targetId: who.accountId,
        details: {},
        ipHash: null,
      });
      await send(mail);
    });
    expect(await start(who, [], proof)).toEqual({
      ...notStarted('refused'),
      code: 'WAIT_NOT_STARTED',
    });
    expect(await waitOf(who)).toBeNull();
    expect(await waitEvents(who)).toEqual([]);
    // The email is out, so this start counts.
    expect(announcements()).toHaveLength(1);
    expect((await read(who))['starts']).toMatchObject({ left: 2 });
    // And its link stops nothing, because there is nothing.
    expect((await stopByLink(tokenOf())).body).toEqual({ result: 'nothing' });
  });

  it.each([
    ['is down', new Error('ECONNREFUSED')],
    ['takes longer than 10 seconds', new Error('The mail server took too long')],
    [`refuses the address`, new Error(`550 no such user <${EMAIL}>`)],
  ])('begins no wait if the mail server %s, and counts nothing', async (_what, error) => {
    const lines: string[] = [];
    h = await harness({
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
    const who = await entered();
    const proof = await proofFor(who, []);
    const failing = vi.spyOn(h.mailer, 'sendTimedNotice').mockRejectedValue(error);
    expect(await start(who, [], proof)).toEqual({
      ...notStarted('email'),
      code: 'WAIT_NOT_STARTED',
    });
    expect(failing).toHaveBeenCalledTimes(1);
    expect(await read(who)).toMatchObject({ wait: null, starts: FREE });
    expect(await waitEvents(who)).toEqual([]);
    expect(h.resetData.waits.size).toBe(0);
    // The log says that it failed, without the address and without the error of the mail server.
    const log = lines.join('');
    expect(log).toContain('The announcement of a wait could not be sent');
    expect(log).not.toContain(error.message);
    expect(log).not.toContain(EMAIL);

    // The same proof is used up; with a new one it works.
    failing.mockRestore();
    expect(await start(who, [], proof)).toMatchObject(REFUSED);
    expect(await waitOf(who)).toBeNull();
    expect(await start(who, [], await proofFor(who, []))).toMatchObject({
      status: 200,
      body: { wait: { state: 'waiting' } },
    });
    expect((await read(who))['starts']).toMatchObject({ left: 2 });
  });

  it('says starting while the email is on its way, also if the browser has gone', async () => {
    const who = await entered();
    const tablet = await h.signIn(EMAIL, { approve: true });
    const proof = await proofFor(who, []);
    const seen: unknown[] = [];
    const send = h.mailer.sendTimedNotice.bind(h.mailer);
    vi.spyOn(h.mailer, 'sendTimedNotice').mockImplementation(async (mail) => {
      seen.push(await waitOf(who), await waitOf(tablet), (await read(who))['starts']);
      // A second start in this moment changes nothing either.
      seen.push((await openCheck(tablet, [])).body);
      await send(mail);
    });
    const answer = await start(who, [], proof);
    expect(seen).toEqual([
      { state: 'starting' },
      { state: 'starting' },
      FREE,
      { wait: { state: 'starting' } },
    ]);
    expect(answer.body).toMatchObject({ wait: { state: 'waiting' } });
    expect(await waitOf(tablet)).toMatchObject({ state: 'waiting', startedHere: false });
  });

  it('says starting for 30 seconds after the relay died there, and then never begins', async () => {
    const who = await entered();
    const id = newUlid();
    const wait = { id, deviceId: who.deviceId, method: 'email', lost: [], steps: 1 } as const;
    await h.reset.createWait(who.accountId, { ...wait, previousId: null, tokenHash: 'hash' });
    const again = await h.restartRelay();
    open.push(again);
    expect((await again.call(who, 'GET', CHECK)).body['wait']).toEqual({ state: 'starting' });
    h.later(29_000);
    expect((await again.call(who, 'GET', CHECK)).body['wait']).toEqual({ state: 'starting' });
    h.later(2_000);
    expect((await again.call(who, 'GET', CHECK)).body).toMatchObject({ wait: null, starts: FREE });
    expect(await again.reset.beginWait(who.accountId, id)).toBe('gone');
    expect((await again.call(who, 'GET', CHECK)).body['wait']).toBeNull();
  });
});

describe('the limit of three starts in 30 days', () => {
  it('tells how many are free, without sending a code', async () => {
    const who = await entered();
    const at = Date.now();
    for (let used = 0; used < 3; used += 1) {
      expect(((await read(who))['starts'] as { left: number }).left).toBe(3 - used);
      await stopHere(who, await stored(who));
      h.later(MINUTE);
    }
    expect((await read(await h.renew(who)))['starts']).toEqual({
      left: 0,
      oneFrom: iso(at + 30 * DAY),
      twoFrom: iso(at + 30 * DAY + MINUTE),
    });
    expect(codes()).toEqual([]);
    expect(announcements()).toEqual([]);
  });

  it('refuses the fourth before anything is opened or sent, with the time from which one is free', async () => {
    const who = await entered();
    const proof = await proofFor(who, []);
    const at = Date.now();
    for (let used = 0; used < 3; used += 1) await stopHere(who, await stored(who));
    const limit = { ...notStarted('limit', iso(at + 30 * DAY)), code: 'WAIT_NOT_STARTED' };
    const sent = h.mailer.sent.length;
    expect(await openCheck(who, [])).toEqual(limit);
    expect(await start(who, [], proof)).toEqual(limit);
    expect(h.mailer.sent).toHaveLength(sent);
    h.later(30 * DAY + MINUTE);
    const later = await h.enterAgain(who);
    expect(await begun(later)).toMatchObject({ state: 'waiting' });
  });

  it('wants two free starts for two lost factors', async () => {
    const { who } = await withBoth();
    const at = Date.now();
    for (let used = 0; used < 2; used += 1) await stopHere(who, await stored(who));
    expect(await openCheck(who, BOTH)).toEqual({
      ...notStarted('limit', iso(at + 30 * DAY)),
      code: 'WAIT_NOT_STARTED',
    });
    // One step is still possible.
    expect((await openCheck(who, ['passkey'])).status).toBe(200);
  });

  it.each([
    [2, { left: 1, oneFrom: null }],
    [3, { left: 0, oneFrom: expect.any(String) }],
  ])(
    'says after a stop in the second step, with %i starts used, from when two are free',
    async (used, rest) => {
      const { who } = await withBoth();
      if (used === 3) await stopHere(who, await stored(who));
      const first = await stored(who, { method: 'totp', lost: BOTH, steps: 2 });
      const firstAt = Date.now();
      h.later(DAY);
      const later = await h.renew(who);
      const second = await stored(later, { lost: BOTH, steps: 2, previousId: first });

      const stopped = await stopHere(later, second);
      const starts = { ...rest, twoFrom: iso(firstAt + 30 * DAY) };
      expect(stopped.body).toEqual({ result: 'stopped', used: false, starts });
      expect((await read(later))['starts']).toEqual(stopped.body['starts']);
    },
  );
});

describe('what a device is told', () => {
  it('tells a wait that is over to the device that started it, until that has seen it', async () => {
    const who = await entered();
    const tablet = await h.signIn(EMAIL, { approve: true });
    const { id } = await begun(who);
    // Not while it runs, and never for another device or account.
    expect((await shown(who, id)).body).toEqual({ shown: false });
    expect((await stopHere(tablet, id)).body).toMatchObject({ result: 'stopped' });
    expect(await waitOf(tablet)).toBeNull();
    expect(await waitOf(who)).toMatchObject({ id, state: 'over', reason: 'stopped' });
    const ben = await h.enter('ben@example.test');
    for (const other of [tablet, ben])
      expect((await shown(other, id)).body).toEqual({ shown: false });
    expect(await waitOf(who)).toMatchObject({ id, state: 'over' });

    expect(await shown(who, id)).toMatchObject({ status: 200, body: { shown: true } });
    expect((await shown(who, id)).body).toEqual({ shown: false });
    expect(await waitOf(who)).toBeNull();
    expect((await shown(who, 'not an id')).status).toBe(400);
  });

  it.each([
    ['factor_changed', async (who: Who) => void (await h.addPasskey(who))],
    [
      'account',
      async (who: Who) => {
        await h.repo.requestAccountDeletion(who.accountId, new Date(Date.now() + 7 * DAY));
        // The route that asks for the deletion leaves this entry; the wait is over for good.
        await h.repo.appendAuditEvent(who.accountId, {
          id: newUlid(),
          deviceId: who.deviceId,
          eventType: 'account.deletion_requested',
          ipHash: null,
          metadata: {},
        });
        await h.repo.cancelAccountDeletion(who.accountId);
      },
    ],
    ['expired', async () => h.later(8 * DAY)],
  ])('names %s as the reason of an early end', async (reason, change) => {
    const who = await entered();
    const tablet = await h.signIn(EMAIL, { approve: true });
    const { id } = await begun(who);
    await change(who);
    const later = await h.renew(who);
    expect(await waitOf(later)).toMatchObject({ id, state: 'over', reason, startedHere: true });
    expect(await waitOf(await h.renew({ ...tablet, email: EMAIL }))).toBeNull();
    // Nothing is left to stop.
    expect((await stopHere(later, id)).body).toMatchObject({ result: 'nothing', used: false });
    expect((await stopByLink(tokenOf())).body).toEqual({ result: 'nothing' });
  });

  it('ends a wait when messages are started again with a stronger factor', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { id } = await begun(who, ['totp']);
    h.later(MINUTE);
    expect(await h.permit(who, await h.proveWithCode(who, secret))).toMatchObject({ status: 200 });
    expect(await waitOf(who)).toMatchObject({ id, state: 'over', reason: 'stronger_used' });
  });
});

describe('stopping', () => {
  it('is open to every approved device, without a proof, and to no other account', async () => {
    const who = await entered();
    const tablet = await h.signIn(EMAIL, { approve: true });
    const ben = await h.enter('ben@example.test');
    const { id } = await begun(who);
    const starts = (await read(who))['starts'];
    const nothing = { result: 'nothing', used: false };
    expect((await stopHere(ben, id)).body).toEqual({ ...nothing, starts: FREE });
    expect((await stopHere(tablet, newUlid())).body).toEqual({ ...nothing, starts });
    expect((await stopHere(tablet, 'not an id')).status).toBe(400);
    expect(await waitOf(who)).toMatchObject({ state: 'waiting' });

    expect(await stopHere(tablet, id)).toEqual({
      status: 200,
      code: '',
      body: { result: 'stopped', used: false, starts },
    });
    expect((await stopHere(tablet, id)).body).toEqual({ ...nothing, starts });
    expect((await waitEvents(who)).at(-1)).toEqual({
      eventType: 'messenger.wait_stopped',
      deviceId: tablet.deviceId,
      metadata: { by: 'device' },
    });
    // A stopped start still counts.
    expect(starts).toMatchObject({ left: 2 });
  });

  it('works where messages are not allowed for the account', async () => {
    const who = await entered();
    const { id } = await begun(who);
    const closed = await h.restart({ DAYFLOW_MESSENGER_ACCOUNTS: newUlid() });
    open.push(closed as IdentityHarness);
    const call = async (method: 'DELETE' | 'POST', url: string, payload?: object) =>
      closed.app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${who.accessToken}` },
        ...(payload ? { payload } : {}),
      });
    expect((await call('POST', `${WAITS}/check`, { lost: [] })).json()).toMatchObject({
      error: { code: 'MESSENGER_NOT_AVAILABLE' },
    });
    expect((await call('DELETE', `${WAITS}/${id}`)).json()).toMatchObject({ result: 'stopped' });
  });

  it('works once with the token of the email, and tells nothing else', async () => {
    const who = await entered();
    await begun(who);
    const token = tokenOf();
    h.later(DAY + HOUR); // also when it is ready
    const before = h.mailer.sent.length;

    const wrong = await stopByLink(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`);
    const stopped = await h.app.inject({
      method: 'POST',
      url: `${WAITS}/stop`,
      payload: { token },
    });
    // The whole answer: no account, no time, no method, no starts.
    expect(stopped.json()).toEqual({ result: 'stopped', used: false });
    expect(stopped.headers['cache-control']).toBe('no-store');
    expect(stopped.headers['set-cookie']).toBeUndefined();

    // Unknown, old and used tokens, and any other text, get the same bytes.
    const used = await h.app.inject({ method: 'POST', url: `${WAITS}/stop`, payload: { token } });
    const unknown = await h.app.inject({
      method: 'POST',
      url: `${WAITS}/stop`,
      payload: { token: 'x'.repeat(43) },
    });
    const text = await h.app.inject({
      method: 'POST',
      url: `${WAITS}/stop`,
      payload: { token: 'a' },
    });
    expect(wrong.body).toEqual({ result: 'nothing' });
    for (const answer of [used, unknown, text]) {
      expect(answer.statusCode).toBe(200);
      expect(answer.body).toBe('{"result":"nothing"}');
    }
    for (const payload of [{}, { token: '' }, { token, id: 'x' }, { token: 'x'.repeat(300) }]) {
      const bad = await h.app.inject({ method: 'POST', url: `${WAITS}/stop`, payload });
      expect(bad.statusCode, JSON.stringify(payload)).toBe(400);
    }

    const later = await h.renew(who);
    expect(await waitOf(later)).toMatchObject({ state: 'over', reason: 'stopped' });
    expect((await waitEvents(later)).at(-1)).toEqual({
      eventType: 'messenger.wait_stopped',
      deviceId: null,
      metadata: { by: 'link' },
    });
    // It opened nothing: no session, no email, and the token of another wait still works alone.
    expect(h.mailer.sent).toHaveLength(before);
    expect((await h.call({ accessToken: token }, 'GET', CHECK)).status).toBe(401);
  });

  it('changes nothing by GET or HEAD, with or without the token in the address', async () => {
    const who = await entered();
    const { id } = await begun(who);
    const token = tokenOf();
    const headers = { authorization: `Bearer ${who.accessToken}` };
    const paths = RESET_WAIT_ROUTES.map(([, path]) => path.replace(':id', id));
    for (const path of [...paths, STOP_PAGE]) {
      for (const url of [path, `${path}?token=${token}`, `${path}/${token}`]) {
        for (const method of ['GET', 'HEAD'] as const) {
          const res = await h.app.inject({ method, url, headers });
          expect(res.statusCode, `${method} ${url}`).toBe(404);
          expect(res.body).not.toMatch(/waiting|endsAt|stopped/);
        }
      }
    }
    expect(await waitOf(who)).toMatchObject({ id, state: 'waiting' });
    expect((await stopByLink(token)).body).toEqual({ result: 'stopped', used: false });
  });
});

describe('the logs', () => {
  it('hold neither the routes nor the token, beside a control that they do hold', async () => {
    const lines: string[] = [];
    h = await harness({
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
    const cookie = await h.signInAdmin();
    const who = await entered();
    const { id } = await begun(who);
    const token = tokenOf();
    await h.app.inject({ url: `${WAITS}/stop?token=${token}` });
    await h.app.inject({ method: 'OPTIONS', url: `${WAITS}/stop` });
    expect((await stopByLink(`wrong-${token}`)).body).toEqual({ result: 'nothing' });
    expect((await shown(who, id)).status).toBe(200);
    expect((await stopByLink(token)).body).toMatchObject({ result: 'stopped' });
    expect((await stopHere(who, id)).status).toBe(200);
    expect((await h.app.inject({ url: '/v1/messenger/status' })).statusCode).toBe(401);

    const logged = await h.app.inject({
      url: '/v1/admin/logs/http?limit=200',
      headers: { cookie },
    });
    const live = await h.app.inject({ url: '/v1/admin/overview', headers: { cookie } });
    const audits = JSON.stringify(await h.repo.listAuditEvents(who.accountId, 200));
    const log = lines.join('');
    expect(log).toContain('/v1/messenger/status');
    expect(logged.body).toContain('/v1/messenger/status');
    for (const text of [log, logged.body, live.body, audits]) {
      expect(text).not.toContain('reset-waits');
      expect(text).not.toContain(token);
      expect(text).not.toContain(STOP_PAGE);
    }
    expect(audits).toContain('messenger.wait_stopped');
    expect(audits).not.toContain(id);
  });

  it('cover every route of the wait, which no browser keeps', async () => {
    for (const [, path] of RESET_WAIT_ROUTES) {
      expect(isUnrecordedPath(path.replace(':id', newUlid())), path).toBe(true);
    }
    expect(isUnrecordedPath('/v1/messenger/reset-waits-of-others')).toBe(false);
    const res = await h.app.inject({ method: 'POST', url: `${WAITS}/stop`, payload: {} });
    expect(res.headers['cache-control']).toBe('no-store');
    const answer: Answer = await h.call(null, 'POST', `${WAITS}/check`, { lost: [] });
    expect(answer.status).toBe(401);
    expect(PERMISSIONS).not.toContain('waits');
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newUlid } from '../crypto/ulid.js';
import { createRefreshWarnings } from './device-routes.js';
import {
  CHECK,
  createIdentityHarness,
  HOUR,
  type IdentityHarness,
  MINUTE,
  type Who,
} from './identity-check-harness.js';
import type { LostFactor } from './reset-store.js';
import {
  type Caller,
  DAY,
  JUNK,
  NOT_OPEN,
  REFUSED,
  WAITS,
  waitActorsOf,
} from './reset-wait-harness.js';

/**
 * Attacks on the wait of 24 hours (D-40, D-41, D-44) and on what a finished wait opens (D-14).
 * One `describe` per attack, through HTTP. The same races run against Postgres in
 * reset-store.pg.test.ts.
 */

const EMAIL = 'ann@example.test';
const SOME_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const BOTH: LostFactor[] = ['passkey', 'totp'];
const LIMIT = { status: 409, code: 'WAIT_NOT_STARTED', body: { details: { reason: 'limit' } } };
const iso = (at: number): string => new Date(at).toISOString();

let h: IdentityHarness;
let a: ReturnType<typeof waitActorsOf>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  h = await createIdentityHarness();
  a = waitActorsOf(h);
});
afterEach(async () => {
  await h.app.close();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const renewed = (who: Caller): Promise<Who> => h.renew({ ...(who as Who), email: EMAIL });
const afterWait = (waitId: unknown) => ({ way: 'after_wait', waitId }) as const;
const otherDevice = () => h.signIn(EMAIL, { approve: true });
const seedPasskey = (who: Caller) =>
  h.repo.insertPasskey(who.accountId, {
    id: `seeded-${newUlid()}`,
    credentialId: `seeded-${newUlid()}`,
    publicKey: Buffer.from('unused'),
    counter: 0,
    deviceType: 'singleDevice',
    backedUp: false,
    transports: [],
    label: 'Seeded',
  });
/** A wait that is ready, and the same person a day later. */
async function readyWait(who: Caller, lost: readonly LostFactor[] = [], by?: string) {
  const wait = await a.begun(who, lost, by);
  h.later(DAY);
  return { wait, who: await renewed(who) };
}

describe('a session alone, also one minute after its sign-in', () => {
  it('starts no wait by any order of requests', async () => {
    const who = await a.entered(EMAIL);
    // A proof for something else, which this session could have: it opens no wait.
    const forPasskey = await h.proveByEmail(who, 'passkey.add');
    let checkId: unknown = SOME_ID;
    const steps: readonly (() => Promise<unknown>)[] = [
      async () => {
        checkId = (await a.openWait(who, [])).body['checkId'] ?? checkId;
      },
      () => h.call(who, 'POST', '/v1/auth/step-up', { purpose: 'messenger.start_wait' }),
      () => h.answerWithCode(who, checkId, 'email', '000000'),
      () => a.startWait(who, [], JUNK),
      () => a.startWait(who, [], String(checkId).padEnd(20, 'x')),
      () => a.startWait(who, [], forPasskey),
      () => h.call(who, 'POST', WAITS, { lost: [] }),
      () => a.openWay(who, afterWait(SOME_ID)),
      () => a.permitWay(who, afterWait(SOME_ID), JUNK),
      () => a.stopHere(who, SOME_ID),
      () => h.call(who, 'PUT', `${WAITS}/${SOME_ID}/shown`),
      () => a.read(who),
    ];
    const orders = [steps, [...steps].reverse(), [...steps.slice(5), ...steps.slice(0, 5)]];
    for (const order of orders) for (const step of order) await step();
    expect(h.resetData.waits.size).toBe(0);
    expect(a.announcements()).toEqual([]);
    expect(h.permissionCount()).toBe(0);
    expect((await a.read(who))['starts']).toMatchObject({ left: 3 });
    // The browser cannot open the check of the wait itself.
    const opened = await h.call(who, 'POST', '/v1/auth/step-up', {
      purpose: 'messenger.start_wait',
    });
    expect(opened.status).toBe(400);
  });

  it('shortens no wait that runs, and uses none that is not over', async () => {
    const who = await a.entered(EMAIL);
    const wait = await a.begun(who);
    h.later(DAY - MINUTE);
    const thief = await renewed(who);
    const codes = a.codes().length;
    expect(await a.openWay(thief, afterWait(wait.id))).toMatchObject(NOT_OPEN);
    expect(await a.permitWay(thief, afterWait(wait.id), JUNK)).toMatchObject(REFUSED);
    expect((await a.openWait(thief, [])).body).toMatchObject({ wait: { endsAt: wait['endsAt'] } });
    expect((await a.startWait(thief, [], JUNK)).body).toMatchObject({ wait: { id: wait.id } });
    expect(await a.waitOf(thief)).toMatchObject({ state: 'waiting', endsAt: wait['endsAt'] });
    // No code was sent for a wait that still runs.
    expect(a.codes()).toHaveLength(codes);
    expect(h.permissionCount()).toBe(0);
  });
});

describe('someone in the mailbox deletes the email', () => {
  it('still tells every other signed-in device, which can stop it', async () => {
    const who = await a.entered(EMAIL);
    const tablet = await otherDevice();
    const wait = await a.begun(who);
    h.mailer.sent.length = 0;
    // What the answer to a sign-in refresh carries (plan 20), read through the store.
    const warnings = createRefreshWarnings({ reset: h.reset, log: { warn: () => {} } });
    expect(await warnings(tablet.accountId, tablet.deviceId)).toEqual({
      startAgainWait: { id: wait.id, endsAt: wait['endsAt'], state: 'waiting', used: false },
    });
    expect(await warnings(who.accountId, who.deviceId)).toEqual({});
    expect(await a.waitOf(tablet)).toMatchObject({ id: wait.id, startedHere: false });
    expect((await a.stopHere(tablet, wait.id)).body).toMatchObject({ result: 'stopped' });
    expect(await warnings(tablet.accountId, tablet.deviceId)).toEqual({});
    expect(await a.waitOf(who)).toMatchObject({ state: 'over', reason: 'stopped' });
  });
});

describe('passkey and authenticator lost', () => {
  it('gets no permission by email after the first wait, and saves no step and no hour', async () => {
    const { who } = await a.withBoth(EMAIL);
    const tablet = await otherDevice();
    const startedAt = Date.now();
    const first = await a.begun(who, BOTH);

    h.later(DAY - MINUTE);
    let now = await renewed(who);
    expect(await a.openWay(now, afterWait(first.id))).toMatchObject(NOT_OPEN);
    expect((await a.openWait(now, BOTH)).body).toMatchObject({ wait: { id: first.id } });
    h.later(MINUTE);
    now = await renewed(who);

    // After the first wait only the authenticator counts. A code by email cannot even be asked for.
    const check = await a.openWay(now, afterWait(first.id));
    expect(check.body['methods']).toEqual(['totp', 'recovery_code']);
    const sent = await h.call(now, 'POST', '/v1/auth/step-up/email/start', {
      checkId: check.body['checkId'],
    });
    expect(sent).toMatchObject({ status: 400, code: 'STEP_UP_METHOD_NOT_ALLOWED' });
    // The code by email that starts the second wait is no permission either.
    const forSecond = await a.waitProof(now, BOTH);
    expect(await a.permitWay(now, afterWait(first.id), forSecond)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);

    const started = await a.startWait(now, BOTH, forSecond);
    expect(started.body).toMatchObject({ wait: { state: 'waiting', step: { at: 2, of: 2 } } });
    const second = started.body['wait'] as { readonly id: string };
    expect(a.announcements()).toHaveLength(2);
    // The first wait is used up by that, for this and for every other session.
    for (const caller of [now, await renewed(tablet)]) {
      expect(await a.openWay(caller, afterWait(first.id))).toMatchObject(NOT_OPEN);
      expect(await a.permitWay(caller, afterWait(first.id), JUNK)).toMatchObject(REFUSED);
      expect(await a.openWay(caller, afterWait(second.id))).toMatchObject(NOT_OPEN);
    }
    // A third wait behind the second does not exist.
    expect((await a.openWait(now, BOTH)).body).toMatchObject({ wait: { id: second.id } });

    h.later(DAY - MINUTE);
    expect(await a.openWay(await renewed(who), afterWait(second.id))).toMatchObject(NOT_OPEN);
    h.later(MINUTE);
    const last = await renewed(who);
    const id = await a.permitted(last, afterWait(second.id));
    expect(Date.now() - startedAt).toBeGreaterThanOrEqual(2 * DAY);
    expect(await a.upload(last, id)).toMatchObject({ allow: true });
  });
});

describe('someone in the mailbox claims that both are lost', () => {
  it('needs two emails and 48 hours, and the passkey of the owner ends it at once', async () => {
    const { who, passkey } = await a.withBoth(EMAIL);
    await a.begun(who, BOTH);
    const firstToken = a.tokenOf();
    h.later(DAY);
    const thief = await renewed(who);
    const second = await a.begun(thief, BOTH);
    const secondToken = a.tokenOf();
    expect(a.announcements()).toHaveLength(2);
    expect(secondToken).not.toBe(firstToken);
    // The link of the first email belongs to a wait that is over.
    expect((await a.stopByLink(firstToken)).body).toEqual({ result: 'nothing' });

    const id = await a.permitted(thief, { way: 'now' }, passkey);
    expect(await a.waitOf(thief)).toMatchObject({
      id: second.id,
      state: 'over',
      reason: 'stronger_used',
    });
    expect(await a.upload(thief, id)).toMatchObject({ allow: true });
    h.later(DAY);
    const later = await renewed(who);
    expect(await a.openWay(later, afterWait(second.id))).toMatchObject(NOT_OPEN);
    expect((await a.stopByLink(secondToken)).body).toEqual({ result: 'nothing' });
  });

  it.each([1, 2])(
    'can be stopped by the link of email %i, and then lacks the starts to go on',
    async (email) => {
      const { who } = await a.withBoth(EMAIL);
      await a.begun(who, BOTH);
      let thief = who;
      if (email === 2) {
        h.later(DAY);
        thief = await renewed(who);
        await a.begun(thief, BOTH);
      }
      expect((await a.stopByLink(a.tokenOf())).body).toEqual({ result: 'stopped', used: false });
      expect(await a.waitOf(thief)).toMatchObject({ state: 'over', reason: 'stopped' });
      // Back to the first step, which wants two free starts: one is left.
      expect(await a.openWait(thief, BOTH)).toMatchObject(LIMIT);
      expect(h.permissionCount()).toBe(0);
    },
  );
});

describe('many waits in a row', () => {
  it('holds the limit across sessions, devices and stops, with an email for every start', async () => {
    const who = await a.entered(EMAIL);
    const tablet = await otherDevice();
    for (let round = 0; round < 3; round += 1) {
      const caller = await renewed(round === 1 ? tablet : who);
      const wait = await a.begun(caller);
      expect(a.announcements()).toHaveLength(round + 1);
      const stopped =
        round === 2 ? await a.stopByLink(a.tokenOf()) : await a.stopHere(caller, wait.id);
      expect(stopped.body).toMatchObject({ result: 'stopped' });
      h.later(HOUR);
    }
    const sent = h.mailer.sent.length;
    const again = await h.enterAgain(who);
    for (const caller of [await renewed(who), await renewed(tablet), again]) {
      expect(await a.openWait(caller, [])).toMatchObject(LIMIT);
      expect(await a.startWait(caller, [], JUNK)).toMatchObject(REFUSED);
    }
    // Only the sign-in sent something.
    expect(h.mailer.sent.filter((mail) => mail.kind !== 'challenge')).toHaveLength(
      sent - h.mailer.sent.slice(0, sent).filter((mail) => mail.kind === 'challenge').length,
    );
    expect(a.announcements()).toHaveLength(3);
  });

  it('begins no wait without its email', async () => {
    const who = await a.entered(EMAIL);
    vi.spyOn(h.mailer, 'sendTimedNotice').mockRejectedValue(new Error('down'));
    for (let round = 0; round < 4; round += 1) {
      const answer = await a.startWait(who, [], await a.waitProof(who, []));
      expect(answer.body).toMatchObject({ details: { reason: 'email' } });
    }
    expect(await a.read(who)).toMatchObject({ wait: null, starts: { left: 3 } });
    expect(h.resetData.waits.size).toBe(0);
  });
});

describe('a factor is added, or a stronger one used, while the wait runs', () => {
  it('is over when the owner adds a passkey', async () => {
    const who = await a.entered(EMAIL);
    const wait = await a.begun(who);
    await h.addPasskey(who);
    expect(await a.waitOf(who)).toMatchObject({ state: 'over', reason: 'factor_changed' });
    h.later(DAY);
    const later = await renewed(who);
    expect(await a.openWay(later, afterWait(wait.id))).toMatchObject(NOT_OPEN);
    expect(await a.permitWay(later, afterWait(wait.id), JUNK)).toMatchObject(REFUSED);
  });

  it('lets the passkey of the owner work at once, which ends the wait of the attacker', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const wait = await a.begun(who, ['passkey']);
    const id = await a.permitted(who, { way: 'now' }, passkey);
    expect(await a.waitOf(who)).toMatchObject({
      id: wait.id,
      state: 'over',
      reason: 'stronger_used',
    });
    expect(await a.upload(who, id)).toMatchObject({ allow: true });
  });
});

describe('a factor change that is undone', () => {
  it('leaves the wait over, also 24 hours later', async () => {
    const who = await a.entered(EMAIL);
    const wait = await a.begun(who);
    const { id } = await h.addPasskey(who);
    const removed = await h.call(who, 'DELETE', `/v1/auth/passkeys/${id}`);
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    h.later(DAY);
    const later = await renewed(who);
    expect(await a.waitOf(later)).toMatchObject({
      id: wait.id,
      state: 'over',
      reason: 'factor_changed',
    });
    expect(await a.openWay(later, afterWait(wait.id))).toMatchObject(NOT_OPEN);
  });
});

describe('two sessions', () => {
  it('are treated alike: one starts, the other proves, and the wait never counts twice', async () => {
    const who = await a.entered(EMAIL);
    const tablet = await otherDevice();
    const wait = await a.begun(who);
    h.later(DAY - MINUTE);
    for (const caller of [await renewed(who), await renewed(tablet)]) {
      expect(await a.openWay(caller, afterWait(wait.id))).toMatchObject(NOT_OPEN);
    }
    h.later(MINUTE);
    const [here, there] = [await renewed(who), await renewed(tablet)];
    const fromTablet = await a.permitted(there, afterWait(wait.id));
    const fromLaptop = await a.permitted(here, afterWait(wait.id));
    // One permission is open for an account, whoever asked.
    expect(await a.upload(there, fromTablet)).toMatchObject({ tied: 403, allow: false });
    expect(await a.upload(here, fromLaptop)).toMatchObject({ tied: 200, allow: true });
    expect(await a.waitOf(there)).toMatchObject({ state: 'ready', used: true });
    expect([...h.resetData.permissions.values()].filter((p) => p.state === 'used')).toHaveLength(1);
  });
});

describe('the wait is over, and no new proof is given', () => {
  it('gives no permission by any route, nor for the proof from the start', async () => {
    const who = await a.entered(EMAIL);
    const startProof = await a.waitProof(who, []);
    const spare = await a.waitProof(who, []);
    expect((await a.startWait(who, [], startProof)).status).toBe(200);
    const wait = await a.waitOf(who);
    h.later(DAY);
    const later = await renewed(who);
    expect(await a.waitOf(later)).toMatchObject({ state: 'ready' });
    for (const proof of [startProof, spare, JUNK]) {
      expect(await a.permitWay(later, afterWait(wait?.id), proof)).toMatchObject(REFUSED);
      expect(await a.permitWay(later, { way: 'now' }, proof)).toMatchObject(REFUSED);
      expect(await a.permitWay(later, { way: 'first_setup', lost: [] }, proof)).toMatchObject(
        REFUSED,
      );
    }
    expect((await h.tie(later, wait?.id)).status).toBe(403);
    expect(h.permissionCount()).toBe(0);
    expect(await a.waitOf(later)).toMatchObject({ state: 'ready', used: false });
  });
});

describe("someone else's token, a guessed one, an old one", () => {
  it('change nothing', async () => {
    const ann = await a.entered(EMAIL);
    const ben = await a.entered('ben@example.test');
    const first = await a.begun(ann);
    const old = a.tokenOf();
    await a.stopHere(ann, first.id);
    const second = await a.begun(ann);
    await a.begun(ben);
    const bens = a.tokenOf();

    for (const token of [old, JUNK, first.id, second.id, `${bens}x`, bens.toLowerCase()]) {
      expect((await a.stopByLink(token)).body, token).toEqual({ result: 'nothing' });
    }
    expect((await a.stopByLink(bens)).body).toEqual({ result: 'stopped', used: false });
    expect(await a.waitOf(ann)).toMatchObject({ id: second.id, state: 'waiting' });
    expect(await a.waitOf(ben)).toMatchObject({ state: 'over', reason: 'stopped' });
  });

  it('can be tried ten times a minute from one address', async () => {
    const ann = await a.entered(EMAIL);
    await a.begun(ann);
    const token = a.tokenOf();
    const guess = (text: string) =>
      h.app.inject({
        method: 'POST',
        url: `${WAITS}/stop`,
        remoteAddress: '203.0.113.9',
        payload: { token: text },
      });
    for (let tries = 0; tries < 10; tries += 1) {
      expect((await guess(`${JUNK}${tries}`)).statusCode).toBe(200);
    }
    expect((await guess(token)).statusCode).toBe(429);
    expect(await a.waitOf(ann)).toMatchObject({ state: 'waiting' });
  });
});

describe('suspended, or deletion scheduled and then cancelled, during the wait', () => {
  it.each([
    [
      'suspended and let in again',
      async (who: Caller) => {
        await h.adminRepo.updateAccount(who.accountId, { suspend: true });
        await a.adminDid('user.suspended', who.accountId);
        await h.adminRepo.updateAccount(who.accountId, { suspend: false });
      },
    ],
    [
      'due for deletion, then not',
      async (who: Caller) => {
        await h.repo.requestAccountDeletion(who.accountId, new Date(Date.now() + 7 * DAY));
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
  ])('is over and stays over: %s', async (_what, change) => {
    const who = await a.entered(EMAIL);
    const wait = await a.begun(who);
    await change(who);
    for (const pass of [MINUTE, DAY, 7 * DAY]) {
      h.later(pass);
      // A suspension ends every session: the person signs in anew.
      const later = await h.enterAgain({ ...(who as Who), email: EMAIL });
      expect(await a.openWay(later, afterWait(wait.id))).toMatchObject(NOT_OPEN);
      expect(await a.permitWay(later, afterWait(wait.id), JUNK)).toMatchObject(REFUSED);
    }
    const rows = [...h.resetData.waits.values()];
    expect(rows).toMatchObject([{ id: wait.id, state: 'over', reason: 'account' }]);
  });
});

describe("an attacker with a session stops the rightful person's wait", () => {
  // Accepted (T-03-96): stopping must be easy. The person removes the foreign session first.
  it('is possible, and gains him nothing', async () => {
    const owner = await a.entered(EMAIL);
    const thief = await otherDevice();
    const wait = await a.begun(owner);
    expect((await a.stopHere(thief, wait.id)).body).toMatchObject({ result: 'stopped' });
    // He has no wait and no permission of his own for it, and the owner is told from when on.
    expect(await a.startWait(thief, [], JUNK)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    expect((await a.read(owner))['starts']).toMatchObject({ left: 2 });
    expect(await a.begun(owner)).toMatchObject({ state: 'waiting' });
  });
});

describe('the attacker times a factor change', () => {
  it('between the proof and the start: no wait', async () => {
    const who = await a.entered(EMAIL);
    const proof = await a.waitProof(who, []);
    await seedPasskey(who);
    expect(await a.startWait(who, [], proof)).toMatchObject(REFUSED);
    h.later(DAY);
    expect(await a.read(await renewed(who))).toMatchObject({ wait: null, starts: { left: 3 } });
    expect(a.announcements()).toEqual([]);
  });

  it('between the request and the first email: no wait that outlives the change', async () => {
    const who = await a.entered(EMAIL);
    const proof = await a.waitProof(who, []);
    const send = h.mailer.sendTimedNotice.bind(h.mailer);
    vi.spyOn(h.mailer, 'sendTimedNotice').mockImplementation(async (mail) => {
      await seedPasskey(who);
      await send(mail);
    });
    expect((await a.startWait(who, [], proof)).body).toMatchObject({
      details: { reason: 'refused' },
    });
    for (const pass of [MINUTE, DAY]) {
      h.later(pass);
      expect((await a.read(await renewed(who)))['wait']).toBeNull();
    }
    expect((await a.stopByLink(a.tokenOf())).body).toEqual({ result: 'nothing' });
  });
});

describe('many starts at once from several sessions, each with a valid proof', () => {
  it('make one wait and one email', async () => {
    const who = await a.entered(EMAIL);
    const callers: Caller[] = [who, await otherDevice(), await otherDevice(), await otherDevice()];
    const proofs: string[] = [];
    for (const caller of callers) proofs.push(await a.waitProof(caller, []));
    const answers = await Promise.all(
      callers.map((caller, index) => a.startWait(caller, [], proofs[index] ?? '')),
    );
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200]);
    expect(a.announcements()).toHaveLength(1);
    expect(h.resetData.waits.size).toBe(1);
    expect((await a.read(who))['starts']).toMatchObject({ left: 2 });
  });
});

// ---- What a finished wait opens (plan 15) ----

describe('one millisecond before the end', () => {
  it('is refused, and after it a new proof gives a permission', async () => {
    const who = await a.entered(EMAIL);
    const wait = await a.begun(who);
    h.later(DAY - 1);
    const early = await renewed(who);
    expect(await a.openWay(early, afterWait(wait.id))).toMatchObject(NOT_OPEN);
    h.later(1);
    const check = await a.openWay(early, afterWait(wait.id));
    expect(check).toMatchObject({
      status: 200,
      body: { methods: ['email'], expiresInSeconds: 600 },
    });
    const proof = await a.proofOf(early, check, undefined);
    const permission = await a.permitWay(early, afterWait(wait.id), proof);
    expect(permission.body).toEqual({
      permissionId: expect.any(String),
      expiresAt: iso(Date.now() + 10 * MINUTE),
    });
    expect(await h.audits(early)).toContain('messenger.identity_check_passed');
    // The proof is used up.
    expect(await a.permitWay(early, afterWait(wait.id), proof)).toMatchObject(REFUSED);
  });
});

describe('a stronger, settled factor', () => {
  it('counts at once before, during and after the wait, which is then over', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    await a.permitted(who, { way: 'now' }, secret);
    const during = await a.begun(who, ['totp']);
    h.later(MINUTE);
    await a.permitted(who, { way: 'now' }, secret);
    expect(await a.waitOf(who)).toMatchObject({ id: during.id, reason: 'stronger_used' });

    const { wait, who: later } = await readyWait(who, ['totp']);
    expect(await a.waitOf(later)).toMatchObject({ id: wait.id, state: 'ready' });
    const id = await a.permitted(later, { way: 'now' }, secret);
    expect(await a.waitOf(later)).toMatchObject({
      id: wait.id,
      state: 'over',
      reason: 'stronger_used',
    });
    expect(await a.openWay(later, afterWait(wait.id))).toMatchObject(NOT_OPEN);
    expect(await a.upload(later, id)).toMatchObject({ allow: true });
  });
});

describe('the wait ends between the proof and the upload', () => {
  it.each([
    ['stopped', (who: Caller, id: string) => a.stopHere(who, id)],
    [
      'suspended',
      async (who: Caller) => {
        // Both, as the route of the administrator does.
        await h.adminRepo.updateAccount(who.accountId, { suspend: true });
        await a.adminDid('user.suspended', who.accountId);
      },
    ],
    ['a factor added', (who: Caller) => seedPasskey(who)],
  ])('refuses the upload: %s', async (_what, end) => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    const id = await a.permitted(who, afterWait(wait.id));
    const prepared = await a.prepareUpload(who, id);
    await end(who, wait.id);
    expect(await prepared.ask()).toMatchObject({ tied: 200, allow: false });
    expect(h.resetData.marks.size).toBe(0);
    // And the wait opens nothing further, asked at the store itself.
    const again = await h.reset.grantPermission(who.accountId, {
      id: newUlid(),
      deviceId: who.deviceId,
      method: 'email',
      way: { way: 'after_wait', waitId: wait.id },
    });
    expect(again).toBeNull();
  });
});

describe('two parallel proofs on one wait', () => {
  it('leave at most one permission valid', async () => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    const tablet = await otherDevice();
    const proofs = [
      await a.wayProof(who, afterWait(wait.id)),
      await a.wayProof(tablet, afterWait(wait.id)),
    ];
    const [first, second] = await Promise.all([
      a.permitWay(who, afterWait(wait.id), proofs[0] ?? ''),
      a.permitWay(tablet, afterWait(wait.id), proofs[1] ?? ''),
    ]);
    expect([first.status, second.status]).toEqual([200, 200]);
    const open = [...h.resetData.permissions.values()].filter((p) => p.state === 'granted');
    expect(open).toHaveLength(1);
    const allowed = [
      await a.upload(who, first.body['permissionId']),
      await a.upload(tablet, second.body['permissionId']),
    ].filter(({ allow }) => allow === true);
    expect(allowed).toHaveLength(1);
  });
});

describe('a wait that was used', () => {
  it('stays ready with a shorter time, and says so to whoever stops it', async () => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    const tablet = await otherDevice();
    const first = await a.upload(who, await a.permitted(who, afterWait(wait.id)));
    expect(first.allow).toBe(true);
    // The outcome is not known yet: it may be too late to say that nothing was changed.
    const used = { id: wait.id, state: 'ready', used: true, usableUntil: iso(Date.now() + DAY) };
    expect(await a.waitOf(who)).toMatchObject(used);
    const warnings = createRefreshWarnings({ reset: h.reset, log: { warn: () => {} } });
    expect(await warnings(tablet.accountId, tablet.deviceId)).toMatchObject({
      startAgainWait: { id: wait.id, state: 'ready', used: true },
    });
    // A certain refusal that arrives late: unused again, with its whole time.
    expect(await first.report('refused')).toEqual({ recorded: true });
    expect(await a.waitOf(who)).toMatchObject({ used: false, usableUntil: wait['usableUntil'] });

    h.later(HOUR);
    const later = await renewed(who);
    const second = await a.upload(later, await a.permitted(later, afterWait(wait.id)));
    expect(second.allow).toBe(true);
    expect(await second.report('replaced')).toEqual({ recorded: true });
    expect((await a.stopHere(later, wait.id)).body).toMatchObject({
      result: 'stopped',
      used: true,
    });
  });

  it('tells the link too, once, that it may be too late', async () => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    const token = a.tokenOf();
    expect((await a.upload(who, await a.permitted(who, afterWait(wait.id)))).allow).toBe(true);
    expect((await a.stopByLink(token)).body).toEqual({ result: 'stopped', used: true });
    expect((await a.stopByLink(token)).body).toEqual({ result: 'nothing' });
  });

  it('is over 24 hours after its use, and never usable beyond its 7 days', async () => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    expect((await a.upload(who, await a.permitted(who, afterWait(wait.id)))).allow).toBe(true);
    h.later(DAY - MINUTE);
    const still = await renewed(who);
    expect(await a.openWay(still, afterWait(wait.id))).toMatchObject({ status: 200 });
    h.later(MINUTE);
    const over = await renewed(who);
    expect(await a.openWay(over, afterWait(wait.id))).toMatchObject(NOT_OPEN);
    expect(await a.permitWay(over, afterWait(wait.id), JUNK)).toMatchObject(REFUSED);
  });
});

describe('a wait that is not this one', () => {
  it('opens nothing: of another account, an old one, or one that still runs', async () => {
    const ann = await a.entered(EMAIL);
    const ben = await a.entered('ben@example.test');
    const { wait: bens } = await readyWait(ben);
    const annNow = await renewed(ann);
    const old = await a.begun(annNow);
    await a.stopHere(annNow, old.id);
    const running = await a.begun(annNow);
    h.later(HOUR);
    const later = await renewed(ann);
    const codes = a.codes().length;
    for (const id of [bens.id, old.id, running.id, SOME_ID]) {
      expect(await a.openWay(later, afterWait(id)), id).toMatchObject(NOT_OPEN);
      expect(await a.permitWay(later, afterWait(id), JUNK), id).toMatchObject(REFUSED);
    }
    for (const body of [
      { way: 'after_wait' },
      { way: 'after_wait', waitId: '' },
      { way: 'after_wait', waitId: 7 },
    ]) {
      expect((await h.call(later, 'POST', CHECK, body)).status).toBe(400);
    }
    expect(a.codes()).toHaveLength(codes);
    expect(h.permissionCount()).toBe(0);
    // Ben's is still his.
    expect(await a.waitOf(await h.renew(ben))).toMatchObject({
      id: bens.id,
      state: 'ready',
      used: false,
    });
  });
});

describe('`now` while a wait is ready and only the weaker factor is left', () => {
  it('is not open, and the wait is not used in its place', async () => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    expect(await a.openWay(who, { way: 'now' })).toMatchObject(NOT_OPEN);
    const proof = await a.wayProof(who, afterWait(wait.id));
    expect(await a.permitWay(who, { way: 'now' }, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    expect(await a.waitOf(who)).toMatchObject({ id: wait.id, state: 'ready', used: false });
    // The proof was not used up by the wrong way.
    expect((await a.permitWay(who, afterWait(wait.id), proof)).status).toBe(200);
  });
});

describe('the secret or the address changes', () => {
  it('between proof and permission: refused, and the wait is over', async () => {
    const { who, secret } = await a.withBoth(EMAIL);
    const { wait, who: later } = await readyWait(who, ['passkey'], secret);
    h.later(MINUTE);
    const proof = await a.wayProof(later, afterWait(wait.id), secret);
    // The authenticator is replaced by another.
    const factor = await h.repo.getTotpFactor(later.accountId);
    await h.repo.deleteTotpFactor(later.accountId, factor?.encryptedSecret ?? Buffer.alloc(0));
    await h.repo.appendAuditEvent(later.accountId, {
      id: newUlid(),
      deviceId: later.deviceId,
      eventType: 'totp.disabled',
      ipHash: null,
      metadata: {},
    });
    expect(await a.permitWay(later, afterWait(wait.id), proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    expect(await a.waitOf(later)).toMatchObject({ state: 'over', reason: 'factor_changed' });
  });

  it('between permission and upload: refused, and the wait is over', async () => {
    const { wait, who } = await readyWait(await a.entered(EMAIL));
    const id = await a.permitted(who, afterWait(wait.id));
    await a.adminDid('user.force_verified', who.accountId);
    expect(await a.upload(who, id)).toMatchObject({ allow: false });
    expect(await a.waitOf(who)).toMatchObject({
      state: 'over',
      reason: 'factor_changed',
      used: false,
    });
  });
});

describe('a wait for email beside a lost authenticator', () => {
  it('takes the code by email when it is used, and nothing else', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { wait, who: later } = await readyWait(who, ['totp']);
    const check = await a.openWay(later, afterWait(wait.id));
    expect(check.body['methods']).toEqual(['email']);
    const id = await a.permitted(later, afterWait(wait.id));
    expect(await a.upload(later, id)).toMatchObject({ tied: 200, allow: true });
    expect([...h.resetData.permissions.values()]).toMatchObject([
      { method: 'email', waitId: wait.id, scope: 'any', state: 'used' },
    ]);
    expect(secret).not.toBe('');
  });
});

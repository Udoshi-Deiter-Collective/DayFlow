import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { choiceFor } from './identity-check.js';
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
import { newMasterKey } from './reset-store-cases.js';

/**
 * What someone can try who has less than the rightful person: a session, a mailbox, a provider
 * account, or time. Through HTTP only. Each attack ends without a permission.
 */

const EMAIL = 'ann@example.test';
const REFUSED = { status: 403, code: 'STEP_UP_REQUIRED' };
const NOT_OPEN = { status: 409, code: 'WAY_NOT_OPEN' };
const SOME_ID = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const JUNK = 'x'.repeat(43);
const SECOND = 1000;

let h: IdentityHarness;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  h = await createIdentityHarness();
});
afterEach(async () => {
  await h.app.close();
  vi.useRealTimers();
});

/** The same sign-in once it is no longer fresh: older than the 10 minutes of the shared check. */
const older = (who: Who): Promise<Who> => {
  h.later(11 * MINUTE);
  return h.renew(who);
};

/**
 * Everything a session can send without a factor, in several orders: each route, the shared routes
 * between them, and what an earlier answer returned in place of a proof. Nothing may come of it.
 */
const tryEverything = async (who: Who): Promise<void> => {
  let checkId: unknown = SOME_ID;
  const steps: readonly (() => Promise<unknown>)[] = [
    async () => {
      const started = await h.start(who);
      checkId = started.body['checkId'] ?? checkId;
    },
    () => h.call(who, 'POST', '/v1/auth/step-up', { purpose: 'messenger.start_again' }),
    () => h.call(who, 'POST', '/v1/auth/step-up/email/start', { checkId }),
    () => h.answerWithCode(who, checkId, 'email', '000000'),
    () => h.permit(who, JUNK),
    () => h.permit(who, String(checkId).padEnd(20, 'x')),
    () => h.call(who, 'POST', PERMISSIONS, NOW),
    () => h.tie(who, SOME_ID),
    () => h.tie(who, checkId),
    () => h.call(who, 'GET', CHECK),
  ];
  const orders = [steps, [...steps].reverse(), [...steps.slice(4), ...steps.slice(0, 4)]];
  for (const order of orders) for (const step of order) await step();
  expect(h.permissionCount()).toBe(0);
  expect(await h.audits(who)).not.toContain('messenger.identity_check_passed');
};

const addPasskey = (who: Who, stepUpProof?: string) =>
  h.call(who, 'POST', '/v1/auth/passkey/register/options', stepUpProof ? { stepUpProof } : {});
const removePasskey = (who: Who, id: string, stepUpProof?: string) =>
  h.call(who, 'DELETE', `/v1/auth/passkeys/${id}`, stepUpProof ? { stepUpProof } : {});

describe('stolen session', () => {
  it('gets no permission for an account with a passkey, by any order of requests', async () => {
    const { who } = await h.settledPasskey(EMAIL);
    // Fresh from a complete sign-in, which is enough to add a passkey, and not enough here.
    await tryEverything(who);
    await tryEverything(await older(who));
    expect(await h.choice(await h.renew(who))).toEqual({ kind: 'now', method: 'passkey' });
  });

  it('gets no permission for an account with an authenticator', async () => {
    const { who } = await h.settledAuthenticator(EMAIL);
    await tryEverything(who);
    await tryEverything(await older(who));
  });
});

describe('the patient attacker, with a stolen session alone', () => {
  it('cannot add a passkey, wait 24 hours, sign in and pass', async () => {
    const { who } = await h.settledPasskey(EMAIL);
    const thief = await older(who);
    expect(await addPasskey(thief)).toMatchObject(REFUSED);
    expect(await addPasskey(thief, JUNK)).toMatchObject(REFUSED);
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(1);
    h.later(25 * HOUR);
    await tryEverything(await h.renew(thief));
  });

  it('cannot delete the passkey there is, wait 24 hours and pass with something weaker', async () => {
    const { who, id } = await h.settledPasskey(EMAIL);
    const thief = await older(who);
    expect(await removePasskey(thief, id)).toMatchObject(REFUSED);
    expect(await removePasskey(thief, id, JUNK)).toMatchObject(REFUSED);
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(1);
    h.later(25 * HOUR);
    const later = await h.renew(thief);
    expect(await h.choice(later)).toEqual({ kind: 'now', method: 'passkey' });
    await tryEverything(later);
  });
});

describe('the same two changes with the proof of the rightful person', () => {
  it('a new passkey: too new, then a new sign-in is asked for, then it counts', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const addedAt = Date.now();
    const added = await h.addPasskey(who, await h.proveFor(who, 'passkey.add', secret));
    const until = new Date(addedAt + 24 * HOUR).toISOString();
    expect(await h.choice(who)).toEqual({ kind: 'settling', until });
    expect(await h.start(who)).toMatchObject(NOT_OPEN);

    h.later(24 * HOUR + MINUTE);
    const sameSession = await h.renew(who);
    expect(await h.choice(sameSession)).toEqual({ kind: 'sign_in_again', method: 'passkey' });
    expect(await h.start(sameSession)).toMatchObject(NOT_OPEN);
    expect(h.permissionCount()).toBe(0);

    const again = await h.enterAgain(sameSession);
    expect(await h.choice(again)).toEqual({ kind: 'now', method: 'passkey' });
    const permission = await h.permit(again, await h.proveWithPasskey(again, added.passkey));
    expect(permission.status).toBe(200);
  });

  it('a deleted passkey: 24 hours of nothing, not the authenticator and not email', async () => {
    const first = await h.enter(EMAIL);
    const { passkey, id } = await h.addPasskey(first);
    const { secret } = await h.addAuthenticator(first);
    h.later(25 * HOUR);
    const who = await h.enterAgain(first);
    expect(await h.choice(who)).toEqual({ kind: 'now', method: 'passkey' });

    const removedAt = Date.now();
    const proof = await h.proveFor(who, 'passkey.remove', passkey);
    expect((await removePasskey(who, id, proof)).status).toBe(200);
    const until = new Date(removedAt + 24 * HOUR).toISOString();
    for (const session of [who, await h.enterAgain(who)]) {
      expect(await h.choice(session)).toEqual({ kind: 'settling', until });
      expect(await h.start(session)).toMatchObject(NOT_OPEN);
    }
    h.later(24 * HOUR - MINUTE);
    expect((await h.choice(await h.renew(who)))['kind']).toBe('settling');
    expect(h.permissionCount()).toBe(0);
    // Afterwards the authenticator is the strongest factor there is.
    h.later(2 * MINUTE);
    const after = await h.renew(who);
    expect(await h.choice(after)).toEqual({ kind: 'now', method: 'totp' });
    expect((await h.permit(after, await h.proveWithCode(after, secret))).status).toBe(200);
  });
});

describe('replacing a verified authenticator', () => {
  it('gives 24 hours of nothing, through every order of requests and a new session', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const replacedAt = Date.now();
    const next = await h.addAuthenticator(who, await h.proveFor(who, 'totp.enroll', secret));
    expect(next.secret).not.toBe(secret);
    const until = new Date(replacedAt + 24 * HOUR).toISOString();
    expect(await h.choice(who)).toEqual({ kind: 'settling', until });
    await tryEverything(who);
    const again = await h.enterAgain(who);
    expect(await h.choice(again)).toEqual({ kind: 'settling', until });
    await tryEverything(again);
    h.later(23 * HOUR);
    await tryEverything(await h.enterAgain(who));
  });
});

describe('step down, as the shared check allows it today', () => {
  it('takes 48 hours in all, longer than the direct way', async () => {
    const { who, id } = await h.settledPasskey(EMAIL);
    // The direct way: report the loss, and wait once (D-41).
    expect((await h.call(who, 'GET', CHECK)).body['afterLoss']).toEqual([
      { lost: ['passkey'], choice: { kind: 'after_wait', method: 'email', why: 'lost' } },
    ]);

    // Without an authenticator a code by email removes the passkey.
    const thief = await older(who);
    const removedAt = Date.now();
    const proof = await h.proveByEmail(thief, 'passkey.remove');
    expect((await removePasskey(thief, id, proof)).status).toBe(200);
    expect(await h.choice(thief)).toEqual({
      kind: 'settling',
      until: new Date(removedAt + 24 * HOUR).toISOString(),
    });
    await tryEverything(thief);

    // After the 24 hours the wait of D-41 begins, and is not shortened by them.
    h.later(24 * HOUR + MINUTE);
    const after = await h.enterAgain(thief);
    // Email is then all there is, and email is never enough at once.
    expect(await h.choice(after)).toEqual({
      kind: 'after_wait',
      method: 'email',
      why: 'only_email',
    });
    await tryEverything(after);
  });

  it('is the same with a sign-in by email in the last 10 minutes in place of the code', async () => {
    const { who, id } = await h.settledPasskey(EMAIL);
    expect((await removePasskey(who, id)).status).toBe(200);
    expect((await h.choice(who))['kind']).toBe('settling');
    await tryEverything(who);
  });
});

describe('step up from the mailbox (D-45)', () => {
  const ways: readonly (readonly [string, (who: Who) => Promise<string | undefined>])[] = [
    ['the 10-minute exception', async () => undefined],
    ['a proof by email', async (who) => h.proveByEmail(await older(who), 'passkey.add')],
  ];

  it.each(ways)('with %s: no permission within 24 hours', async (_name, proofFor) => {
    const first = await h.enter(EMAIL);
    const proof = await proofFor(first);
    const who = await h.renew(first);
    const addedAt = Date.now();
    await h.addPasskey(who, proof);
    const until = new Date(addedAt + 24 * HOUR).toISOString();
    expect(await h.choice(who)).toEqual({ kind: 'settling', until });
    await tryEverything(who);
    const again = await h.enterAgain(who);
    expect(await h.choice(again)).toEqual({ kind: 'settling', until });
    await tryEverything(again);
    h.later(24 * HOUR - MINUTE);
    await tryEverything(await h.enterAgain(who));
  });

  it.each(ways)(
    'accepted risk (D-45): a passkey added with an email code counts after 24 hours (%s)',
    async (_name, proofFor) => {
      const first = await h.enter(EMAIL);
      const proof = await proofFor(first);
      const { passkey } = await h.addPasskey(await h.renew(first), proof);
      h.later(24 * HOUR + MINUTE);
      const again = await h.enterAgain(first);
      expect(await h.choice(again)).toEqual({ kind: 'now', method: 'passkey' });
      expect((await h.permit(again, await h.proveWithPasskey(again, passkey))).status).toBe(200);
    },
  );

  it('cannot add the passkey at all if an authenticator is there', async () => {
    const { who } = await h.settledAuthenticator(EMAIL);
    // Fresh from a sign-in by email.
    expect(await addPasskey(who)).toMatchObject(REFUSED);
    const check = await h.call(who, 'POST', '/v1/auth/step-up', { purpose: 'passkey.add' });
    expect(check.body['methods']).toEqual(['totp', 'recovery_code']);
    const sent = h.mailer.sent.length;
    const email = await h.call(who, 'POST', '/v1/auth/step-up/email/start', {
      checkId: check.body['checkId'],
    });
    expect(email).toMatchObject({ status: 400, code: 'STEP_UP_METHOD_NOT_ALLOWED' });
    expect(h.mailer.sent).toHaveLength(sent);
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(0);
  });
});

describe('sign-in through a provider', () => {
  it('into an account that exists: it is no proof, for a factor or for starting again', async () => {
    const { who, id } = await h.settledPasskey(EMAIL);
    h.later(HOUR);
    const provided = await h.enterWithProvider(EMAIL, who);
    expect(provided.accountId).toBe(who.accountId);
    for (const wait of [SECOND, 9 * MINUTE - SECOND]) {
      h.later(wait);
      expect(await addPasskey(provided)).toMatchObject(REFUSED);
      expect(await removePasskey(provided, id)).toMatchObject(REFUSED);
      await tryEverything(provided);
    }
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(1);
  });

  it('that creates the account: a passkey can be added, and then is too new', async () => {
    const created = await h.enterWithProvider('new@example.test');
    expect((await h.choice(created))['kind']).toBe('after_wait');
    h.later(SECOND);
    await tryEverything(created);
    const addedAt = Date.now();
    await h.addPasskey(created);
    for (const wait of [SECOND, 9 * MINUTE - SECOND]) {
      h.later(wait);
      expect(await h.choice(created)).toEqual({
        kind: 'settling',
        until: new Date(addedAt + 24 * HOUR).toISOString(),
      });
      await tryEverything(created);
    }
  });

  it('with no verified address: nothing counts', () => {
    // No route makes such an account today: a provider that does not vouch for the address is
    // refused at sign-in. The rule holds for the facts all the same.
    const facts = {
      now: Date.now(),
      sessionStartedAt: Date.now() - HOUR,
      passkeys: [],
      totpVerifiedAt: null,
      emailSince: null,
      lostFactors: [],
    };
    expect(choiceFor(facts)).toEqual({ kind: 'none' });
  });
});

describe('nothing stronger than email, and a person who says that the passkey is lost', () => {
  it('starts no check and gets no permission, whatever is sent', async () => {
    const who = await older(await h.enter(EMAIL));
    const sent = h.mailer.sent.length;
    const claims = [
      NOW,
      { way: 'now', lost: ['passkey'] },
      { way: 'after_wait' },
      { way: 'after_wait', lost: ['passkey'] },
      { way: 'email' },
      { way: 'lost' },
      { lost: ['passkey', 'totp'] },
    ];
    for (const claim of claims) {
      const at = JSON.stringify(claim);
      expect((await h.call(who, 'POST', CHECK, claim)).status, at).toBeGreaterThanOrEqual(400);
      const asked = await h.call(who, 'POST', PERMISSIONS, { ...claim, stepUpProof: JUNK });
      expect(asked.status, at).toBeGreaterThanOrEqual(400);
    }
    expect(h.mailer.sent).toHaveLength(sent);
    await tryEverything(who);
  });
});

describe('another account', () => {
  it("cannot answer Ann's check in Mallory's session, or use what Ann proved", async () => {
    const mallory = await h.settledPasskey('mallory@example.test');
    const ann = await h.settledPasskey(EMAIL);
    mallory.who = await h.renew(mallory.who);
    const { checkId } = (await h.start(ann.who)).body;
    const answer = await h.answerWithPasskey(mallory.who, checkId, mallory.passkey);
    expect(answer.status).toBeGreaterThanOrEqual(400);
    const proof = await h.proveWithPasskey(ann.who, ann.passkey);
    expect(await h.permit(mallory.who, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    expect(await h.audits(mallory.who)).toEqual(['messenger.identity_check_failed']);
  });

  it('cannot tie a permission of somebody else, or of another device of the account', async () => {
    const mallory = await h.settledPasskey('mallory@example.test');
    const ann = await h.settledPasskey(EMAIL);
    mallory.who = await h.renew(mallory.who);
    const permission = await h.permit(ann.who, await h.proveWithPasskey(ann.who, ann.passkey));
    const id = permission.body['permissionId'];
    const key = newMasterKey();
    expect(await h.tie(mallory.who, id, key)).toMatchObject(REFUSED);

    const tablet = await h.enter(EMAIL);
    await h.repo.approveDevice(ann.who.accountId, tablet.deviceId, null);
    expect(tablet.deviceId).not.toBe(ann.who.deviceId);
    expect(await h.tie(await h.renew(tablet), id, key)).toMatchObject(REFUSED);
    expect([...h.resetData.permissions.values()]).toMatchObject([{ masterKey: null }]);
    expect((await h.tie(ann.who, id, key)).status).toBe(200);
  });
});

describe('someone claims a finished wait or an interrupted first setup', () => {
  const states: readonly (readonly [string, () => Promise<Who>])[] = [
    [
      'with a new passkey',
      async () => {
        const who = await h.enter(EMAIL);
        await h.addPasskey(who);
        return who;
      },
    ],
    ['with email only', () => h.enter(EMAIL)],
    [
      'with a loss reported',
      async () => {
        const { who, id } = await h.settledPasskey(EMAIL);
        await removePasskey(who, id);
        return who;
      },
    ],
  ];

  it.each(states)('%s: no check and no permission', async (_name, make) => {
    const who = await make();
    const claims = [
      { way: 'after_wait' },
      { way: 'after_wait', waitId: SOME_ID, lost: [] },
      { way: 'waited', waitId: SOME_ID },
      { way: 'first_setup' },
      { way: 'first_setup', interrupted: true },
      { way: 'first_setup', lost: [], waitId: SOME_ID },
      { way: 'now', waitId: SOME_ID },
      { way: 'now', firstSetup: true },
      { way: 'now', lost: [] },
    ];
    for (const claim of claims) {
      const at = JSON.stringify(claim);
      expect(await h.call(who, 'POST', CHECK, claim), at).toMatchObject({ status: 400 });
      const asked = await h.call(who, 'POST', PERMISSIONS, { ...claim, stepUpProof: JUNK });
      expect(asked, at).toMatchObject({ status: 400 });
    }
    // A wait that does not exist opens nothing. The claim of a first setup is in its own file:
    // it opens a check, and what comes of it counts only where Synapse never had a setup.
    const waited = { way: 'after_wait', waitId: SOME_ID };
    const sent = h.mailer.sent.length;
    expect(await h.call(who, 'POST', CHECK, waited)).toMatchObject({
      status: 409,
      code: 'WAY_NOT_OPEN',
    });
    expect(await h.call(who, 'POST', PERMISSIONS, { ...waited, stepUpProof: JUNK })).toMatchObject({
      status: 403,
      code: 'STEP_UP_REQUIRED',
    });
    expect(h.mailer.sent).toHaveLength(sent);
    await tryEverything(who);
  });
});

describe('an account or a device that may not act', () => {
  /** A proof and a permission that were right a moment ago. */
  const ready = async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const permission = await h.permit(who, await h.proveWithPasskey(who, passkey));
    const proof = await h.proveWithPasskey(who, passkey);
    return { who, proof, id: permission.body['permissionId'] };
  };
  const refusedEverywhere = async (who: Who, proof: string, id: unknown): Promise<void> => {
    const answers = [
      await h.call(who, 'GET', CHECK),
      await h.start(who),
      await h.permit(who, proof),
      await h.tie(who, id),
    ];
    for (const answer of answers) expect([401, 403]).toContain(answer.status);
    expect([...h.resetData.permissions.values()].filter((p) => p.masterKey !== null)).toEqual([]);
    expect([...h.resetData.permissions.values()].filter((p) => p.state === 'granted').length).toBe(
      h.permissionCount(),
    );
    expect(h.permissionCount()).toBeLessThanOrEqual(1);
  };

  it('a suspended account is refused at each route', async () => {
    const { who, proof, id } = await ready();
    await h.adminRepo.updateAccount(who.accountId, { suspend: true });
    await refusedEverywhere(who, proof, id);
  });

  it('an account whose deletion is scheduled is refused at each route', async () => {
    const { who, proof, id } = await ready();
    expect((await h.call(who, 'DELETE', '/v1/account')).status).toBe(200);
    await refusedEverywhere(who, proof, id);
  });

  it('a revoked device is refused at each route', async () => {
    const { who, proof, id } = await ready();
    await h.repo.revokeDevice(who.accountId, who.deviceId);
    await refusedEverywhere(who, proof, id);
  });

  it('a device that is not yet approved is refused at each route', async () => {
    const { who, proof, id } = await ready();
    const pending = await h.enter(EMAIL);
    expect(pending.deviceId).not.toBe(who.deviceId);
    await refusedEverywhere(pending, proof, id);
  });
});

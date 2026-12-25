import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeOf, wrongCodeFor } from '../auth/step-up-harness.js';
import { STEP_UP_LIMITS } from '../auth/step-up-limits.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import {
  type Answer,
  createIdentityHarness,
  HOUR,
  type IdentityHarness,
  MINUTE,
  type Passkey,
  type Who,
} from './identity-check-harness.js';
import { newMasterKey } from './reset-store-cases.js';

/**
 * Attacks on the proof itself: used twice, used elsewhere, used after its factor changed, or
 * guessed. Through HTTP only. A proof is worth something once, for one way, and only while its
 * factor exists.
 */

const EMAIL = 'ann@example.test';
const REFUSED = { status: 403, code: 'STEP_UP_REQUIRED' };
const LIMITED = { status: 429, code: 'RATE_LIMITED' };
const JUNK = 'x'.repeat(43);
const ROUNDS = 20;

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

const granted = (in_: IdentityHarness = h): number =>
  [...in_.resetData.permissions.values()].filter((p) => p.state === 'granted').length;
const ok = (answers: readonly Answer[]): number => answers.filter((a) => a.status === 200).length;
/** The same sign-in once it is no longer fresh: older than the 10 minutes of the shared check. */
const older = (who: Who): Promise<Who> => {
  h.later(11 * MINUTE);
  return h.renew(who);
};
const addPasskey = (who: Who, stepUpProof?: string) =>
  h.call(who, 'POST', '/v1/auth/passkey/register/options', stepUpProof ? { stepUpProof } : {});
const removePasskey = (who: Who, id: string, stepUpProof?: string) =>
  h.call(who, 'DELETE', `/v1/auth/passkeys/${id}`, stepUpProof ? { stepUpProof } : {});
const enroll = (who: Who, stepUpProof?: string) =>
  h.call(who, 'POST', '/v1/auth/totp/enroll', stepUpProof ? { stepUpProof } : {});
/** Refused, and refused again: the first try used the proof up. */
const expectUsedUp = async (who: Who, proof: string): Promise<void> => {
  expect(await h.permit(who, proof)).toMatchObject(REFUSED);
  expect(await h.permit(who, proof)).toMatchObject(REFUSED);
  expect(h.permissionCount()).toBe(0);
};
/** Two settled passkeys, and a sign-in after both. */
const twoPasskeys = async () => {
  const first = await h.enter(EMAIL);
  const one = await h.addPasskey(first);
  const two = await h.addPasskey(first);
  h.later(25 * HOUR);
  return { who: await h.enterAgain(first), one, two };
};

describe('two parallel ties, and a tie after the permission was voided', () => {
  it(`ties one key of two that arrive together, ${ROUNDS} times`, async () => {
    const { who: first, passkey } = await h.settledPasskey(EMAIL);
    let who = first;
    for (let round = 0; round < ROUNDS; round += 1) {
      h.later(MINUTE);
      who = await h.renew(who);
      const permission = await h.permit(who, await h.proveWithPasskey(who, passkey));
      const id = permission.body['permissionId'] as string;
      const keys = [newMasterKey(), newMasterKey()];
      const answers = await Promise.all(keys.map((key) => h.tie(who, id, key)));
      expect(ok(answers)).toBe(1);
      const winner = keys[answers.findIndex((a) => a.status === 200)];
      expect(h.resetData.permissions.get(id)?.masterKey).toBe(winner);
    }
  });

  it('ties nothing to a permission that a later one has voided', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const old = await h.permit(who, await h.proveWithPasskey(who, passkey));
    const next = await h.permit(who, await h.proveWithPasskey(who, passkey));
    expect(await h.tie(who, old.body['permissionId'])).toMatchObject(REFUSED);
    expect((await h.tie(who, next.body['permissionId'])).status).toBe(200);
    expect(granted()).toBe(1);
  });
});

describe('replay of a proof, a check and a permission request', () => {
  it('gives one permission for one proof, and one proof for one check', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { checkId } = (await h.start(who)).body;
    const first = await h.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect(first.status).toBe(200);
    const again = await h.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect(again).toMatchObject({ status: 400, code: 'STEP_UP_EXPIRED' });

    const proof = first.body['proof'] as string;
    const request = { way: 'now', stepUpProof: proof };
    const permission = await h.call(who, 'POST', '/v1/messenger/reset-permissions', request);
    expect(permission.status).toBe(200);
    const replayed = await h.call(who, 'POST', '/v1/messenger/reset-permissions', request);
    expect(replayed).toMatchObject(REFUSED);
    // The permission is no proof either, and neither is the check.
    expect(await h.permit(who, permission.body['permissionId'] as string)).toMatchObject(REFUSED);
    expect(await h.permit(who, String(checkId))).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(1);
  });
});

describe('two parallel requests', () => {
  it(`give one permission for two identical proofs, ${ROUNDS} times`, async () => {
    const { who: first, passkey } = await h.settledPasskey(EMAIL);
    let who = first;
    for (let round = 0; round < ROUNDS; round += 1) {
      h.later(MINUTE);
      who = await h.renew(who);
      const proof = await h.proveWithPasskey(who, passkey);
      const answers = await Promise.all([h.permit(who, proof), h.permit(who, proof)]);
      expect(ok(answers)).toBe(1);
      expect(answers.find((a) => a.status !== 200)).toMatchObject(REFUSED);
      expect(h.permissionCount()).toBe(round + 1);
      expect(granted()).toBe(1);
    }
  });

  it(`give one proof for two right answers to one check, ${ROUNDS} times`, async () => {
    const { who: first, secret } = await h.settledAuthenticator(EMAIL);
    let who = first;
    for (let round = 0; round < ROUNDS; round += 1) {
      h.later(MINUTE);
      who = await h.renew(who);
      const { checkId } = (await h.start(who)).body;
      // Two codes that are both right: this half minute's and the one before.
      const answers = await Promise.all(
        [0, -1].map((step) => h.answerWithCode(who, checkId, 'totp', codeOf(secret, step))),
      );
      expect(ok(answers)).toBe(1);
      const permits = await Promise.all(
        answers.map((a) => h.permit(who, String(a.body['proof'] ?? JUNK))),
      );
      expect(ok(permits)).toBe(1);
      expect(granted()).toBe(1);
    }
  });

  it('give one proof for two passkey answers to one challenge', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const { checkId } = (await h.start(who)).body;
    const asked = await h.call(who, 'POST', '/v1/auth/step-up/passkey/options', { checkId });
    const { challenge } = asked.body['options'] as { challenge: string };
    const answers = await Promise.all(
      [50, 51].map((counter) =>
        h.call(who, 'POST', '/v1/auth/step-up/verify', {
          checkId,
          method: 'passkey',
          response: passkey.createAuthenticationResponse(challenge, counter),
        }),
      ),
    );
    expect(ok(answers)).toBe(1);
  });
});

describe('the relay is restarted between start and proof', () => {
  it('with Redis kept: works, and never twice', async () => {
    const kept = await harness({ options: { challenges: createMemoryChallengeStore() } });
    const { who, secret } = await kept.settledAuthenticator(EMAIL);
    const { checkId } = (await kept.start(who)).body;
    const afterStart = await kept.restartRelay();
    open.push(afterStart);
    const answer = await afterStart.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect(answer.status).toBe(200);
    const afterProof = await afterStart.restartRelay();
    open.push(afterProof);
    const proof = answer.body['proof'] as string;
    expect((await afterProof.permit(who, proof)).status).toBe(200);
    const last = await afterProof.restartRelay();
    open.push(last);
    expect(await last.permit(who, proof)).toMatchObject(REFUSED);
    expect(last.permissionCount()).toBe(1);
  });

  it('with Redis empty: refused', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { checkId } = (await h.start(who)).body;
    const proof = await h.proveWithCode(who, secret);
    const emptied = await h.restartRelay();
    open.push(emptied);
    const answer = await emptied.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect(answer).toMatchObject({ status: 400, code: 'STEP_UP_EXPIRED' });
    expect(await emptied.permit(who, proof)).toMatchObject(REFUSED);
    expect(emptied.permissionCount()).toBe(0);
  });
});

describe('cross-use between purposes', () => {
  /** A proof for starting again, tried wherever a proof or a code is taken. */
  const changesNothing = async (who: Who, proof: string, passkeyId?: string): Promise<void> => {
    expect(await addPasskey(who, proof)).toMatchObject(REFUSED);
    expect(await enroll(who, proof)).toMatchObject(REFUSED);
    if (passkeyId) expect(await removePasskey(who, passkeyId, proof)).toMatchObject(REFUSED);
    // It signs nobody in, and approves no device.
    const signIn = await h.call(null, 'POST', '/v1/auth/email/verify', {
      challengeId: proof,
      code: '000000',
    });
    expect(signIn.status).toBeGreaterThanOrEqual(400);
    const byPasskey = await h.call(null, 'POST', '/v1/auth/passkey/login/verify', {
      challengeId: proof,
      response: { id: 'x' },
    });
    expect(byPasskey.status).toBeGreaterThanOrEqual(400);
    const pending = await h.enter(who.email);
    const recovered = await h.call(pending, 'POST', '/v1/devices/recover', { code: proof });
    expect(recovered.status).toBeGreaterThanOrEqual(400);
    const device = await h.repo.getDevice(pending.accountId, pending.deviceId);
    expect(device?.approvalStatus).toBe('pending');
  };

  it('a proof by passkey for starting again changes no factor and signs nobody in', async () => {
    const { who: fresh, passkey, id } = await h.settledPasskey(EMAIL);
    const who = await older(fresh);
    const proof = await h.proveWithPasskey(who, passkey);
    await changesNothing(who, proof, id);
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(1);
    expect(await h.repo.getTotpFactor(who.accountId)).toBeNull();
    // It is still good for what it was made for.
    expect((await h.permit(who, proof)).status).toBe(200);
  });

  it('a proof by authenticator for starting again changes no factor and signs nobody in', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const proof = await h.proveWithCode(who, secret);
    await changesNothing(who, proof);
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(0);
    expect((await h.permit(who, proof)).status).toBe(200);
  });

  const SHARED = ['passkey.add', 'passkey.remove', 'totp.enroll'] as const;

  it.each(SHARED)('a proof by passkey for %s gives no permission', async (purpose) => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const proof = await h.proveFor(who, purpose, passkey);
    await expectUsedUp(who, proof);
  });

  it.each(SHARED)('a proof by authenticator for %s gives no permission', async (purpose) => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    await expectUsedUp(who, await h.proveFor(who, purpose, secret));
  });

  it.each(SHARED)('a proof by email for %s gives no permission', async (purpose) => {
    const { who } = await h.settledPasskey(EMAIL);
    await expectUsedUp(who, await h.proveByEmail(who, purpose));
    const mailbox = await h.enter('only-email@example.test');
    expect(await h.permit(mailbox, await h.proveByEmail(mailbox, purpose))).toMatchObject(REFUSED);
  });

  it('a sign-in is no proof: neither its challenge, nor its first 10 minutes', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const started = await h.call(null, 'POST', '/v1/auth/email/start', { email: EMAIL });
    await expectUsedUp(who, String(started.body['challengeId']));
    const fresh = await h.enterWithPasskey(who, passkey);
    expect((await addPasskey(fresh)).status).toBe(200);
    expect(await h.permit(fresh, JUNK)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
  });

  it('a device recovery is no proof', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const pending = await h.enter(EMAIL);
    const recovered = await h.call(pending, 'POST', '/v1/devices/recover', {
      code: codeOf(secret),
    });
    expect(recovered.body).toMatchObject({ deviceStatus: 'approved' });
    const approved = await h.renew(pending);
    expect(await h.permit(approved, JUNK)).toMatchObject(REFUSED);
    expect(await h.permit(approved, codeOf(secret))).toMatchObject({ status: 400 });
    expect(h.permissionCount()).toBe(0);
    // The rightful person on that device still has to pass the check.
    h.later(MINUTE);
    const proof = await h.proveWithCode(await h.renew(approved), secret);
    expect((await h.permit(await h.renew(approved), proof)).status).toBe(200);
    expect(who.accountId).toBe(pending.accountId);
  });
});

describe('something changes between proof and use', () => {
  it('the passkey that gave the proof is removed', async () => {
    const { who, passkey, id } = await h.settledPasskey(EMAIL);
    const proof = await h.proveWithPasskey(who, passkey);
    const removal = await h.proveFor(who, 'passkey.remove', passkey);
    expect((await removePasskey(who, id, removal)).status).toBe(200);
    await expectUsedUp(who, proof);
  });

  it('the passkey that gave the proof is removed, while a second, settled one stays', async () => {
    const { who, one, two } = await twoPasskeys();
    const proof = await h.proveWithPasskey(who, one.passkey);
    const removal = await h.proveFor(who, 'passkey.remove', two.passkey);
    expect((await removePasskey(who, one.id, removal)).status).toBe(200);
    await expectUsedUp(who, proof);
    expect(await h.repo.listPasskeys(who.accountId)).toHaveLength(1);
  });

  it('another passkey is removed, while the one that gave the proof stays', async () => {
    const { who, one, two } = await twoPasskeys();
    const proof = await h.proveWithPasskey(who, one.passkey);
    const removal = await h.proveFor(who, 'passkey.remove', one.passkey);
    expect((await removePasskey(who, two.id, removal)).status).toBe(200);
    // The strongest factor is still a passkey that counts, and it gave the proof.
    expect((await h.permit(who, proof)).status).toBe(200);
    expect(await h.permit(who, proof)).toMatchObject(REFUSED);
  });

  it("the authenticator's secret is replaced", async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const proof = await h.proveWithCode(who, secret);
    h.later(MINUTE); // a code is taken once
    const renewed = await h.renew(who);
    await h.addAuthenticator(renewed, await h.proveFor(renewed, 'totp.enroll', secret));
    await expectUsedUp(renewed, proof);
  });

  it('the authenticator is switched off', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const proof = await h.proveWithCode(who, secret);
    h.later(MINUTE); // a code is taken once
    const renewed = await h.renew(who);
    const off = await h.call(renewed, 'DELETE', '/v1/auth/totp', { code: codeOf(secret) });
    expect(off.status).toBe(200);
    await expectUsedUp(renewed, proof);
  });

  it('a proof by a recovery code is worth nothing once another code is used', async () => {
    const { who, recoveryCodes } = await h.settledAuthenticator(EMAIL);
    const [first = '', second = ''] = recoveryCodes;
    const answer = async (code: string) =>
      h.answerWithCode(who, (await h.start(who)).body['checkId'], 'recovery_code', code);
    const proof = (await answer(first)).body['proof'] as string;
    expect((await answer(second)).status).toBe(200);
    await expectUsedUp(who, proof);
  });
});

describe('a factor is added between proof and use', () => {
  it('a passkey beside the authenticator that gave the proof: no permission', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const proof = await h.proveWithCode(who, secret);
    h.later(MINUTE);
    const renewed = await h.renew(who);
    await h.addPasskey(renewed, await h.proveFor(renewed, 'passkey.add', secret));
    // The strongest factor is now a passkey, and it is too new.
    expect((await h.choice(renewed))['kind']).toBe('settling');
    await expectUsedUp(renewed, proof);
  });

  it('a second passkey beside the one that gave the proof: the old one still counts', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const proof = await h.proveWithPasskey(who, passkey);
    const added = await h.addPasskey(who, await h.proveFor(who, 'passkey.add', passkey));
    expect((await h.permit(who, proof)).status).toBe(200);
    // The new one cannot answer the check.
    const fresh = await h.answerWithPasskey(
      who,
      (await h.start(who)).body['checkId'],
      added.passkey,
    );
    expect(fresh).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
  });

  it('an authenticator beside the passkey that gave the proof: the passkey still counts', async () => {
    const { who, passkey } = await h.settledPasskey(EMAIL);
    const proof = await h.proveWithPasskey(who, passkey);
    const { secret } = await h.addAuthenticator(who, await h.proveFor(who, 'totp.enroll', passkey));
    expect((await h.permit(who, proof)).status).toBe(200);
    // And the weaker factor opens nothing.
    const { checkId, methods } = (await h.start(who)).body;
    expect(methods).toEqual(['passkey']);
    const byCode = await h.answerWithCode(who, checkId, 'totp', codeOf(secret));
    expect(byCode.status).toBeGreaterThanOrEqual(400);
  });
});

describe('the same changes between the start of the check and the proof', () => {
  const answerPasskey = (who: Who, checkId: unknown, passkey: Passkey) =>
    h.answerWithPasskey(who, checkId, passkey);

  it('the passkey is removed: the check takes no answer by it', async () => {
    const { who, one, two } = await twoPasskeys();
    const { checkId } = (await h.start(who)).body;
    const removal = await h.proveFor(who, 'passkey.remove', two.passkey);
    expect((await removePasskey(who, one.id, removal)).status).toBe(200);
    expect((await answerPasskey(who, checkId, one.passkey)).status).toBeGreaterThanOrEqual(400);
    // The one that stays may answer, and it is still the strongest factor of the account.
    const other = await answerPasskey(who, (await h.start(who)).body['checkId'], two.passkey);
    expect((await h.permit(who, other.body['proof'] as string)).status).toBe(200);
    expect(h.permissionCount()).toBe(1);
  });

  it("the authenticator's secret is replaced: the old code fails, the new one gives nothing", async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { checkId } = (await h.start(who)).body;
    const next = await h.addAuthenticator(who, await h.proveFor(who, 'totp.enroll', secret));
    h.later(MINUTE);
    const renewed = await h.renew(who);
    const old = await h.answerWithCode(renewed, checkId, 'totp', codeOf(secret));
    expect(old).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
    const fresh = await h.answerWithCode(renewed, checkId, 'totp', codeOf(next.secret));
    await expectUsedUp(renewed, String(fresh.body['proof'] ?? JUNK));
  });

  it('the authenticator is switched off: the check takes no code', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { checkId } = (await h.start(who)).body;
    expect((await h.call(who, 'DELETE', '/v1/auth/totp', { code: codeOf(secret) })).status).toBe(
      200,
    );
    h.later(MINUTE);
    const renewed = await h.renew(who);
    const answer = await h.answerWithCode(renewed, checkId, 'totp', codeOf(secret));
    expect(answer.status).toBeGreaterThanOrEqual(400);
    await expectUsedUp(renewed, String(answer.body['proof'] ?? JUNK));
  });

  it('a passkey is added beside the authenticator: the proof gives nothing', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const { checkId } = (await h.start(who)).body;
    await h.addPasskey(who, await h.proveFor(who, 'passkey.add', secret));
    h.later(MINUTE);
    const renewed = await h.renew(who);
    const answer = await h.answerWithCode(renewed, checkId, 'totp', codeOf(secret));
    await expectUsedUp(renewed, String(answer.body['proof'] ?? JUNK));
  });
});

describe('guessing', () => {
  const [QUARTER_LIMIT, DAY_LIMIT] = STEP_UP_LIMITS.code.device;
  const ACCOUNT_LIMIT = STEP_UP_LIMITS.code.account;

  /** One wrong code for a check of the given kind. */
  const guess = async (who: Who, secret: string, purpose: string | null): Promise<Answer> => {
    const check =
      purpose === null
        ? await h.start(who)
        : await h.call(who, 'POST', '/v1/auth/step-up', { purpose });
    return h.answerWithCode(who, check.body['checkId'], 'totp', wrongCodeFor(codeOf(secret)));
  };
  const right = async (who: Who, secret: string): Promise<Answer> =>
    h.answerWithCode(who, (await h.start(who)).body['checkId'], 'totp', codeOf(secret));
  /** Another approved device of the same account. */
  const anotherDevice = async (who: Who): Promise<Who> => {
    const device = await h.enter(who.email);
    await h.repo.approveDevice(who.accountId, device.deviceId, null);
    return h.renew(device);
  };

  it('counts wrong codes for this purpose and for changing a factor together', async () => {
    expect(QUARTER_LIMIT).toEqual({ max: 10, seconds: 15 * 60 });
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const purposes = [null, 'passkey.add', null, 'totp.enroll', 'passkey.remove', null];
    for (let i = 0; i < QUARTER_LIMIT.max - 1; i += 1) {
      const answer = await guess(who, secret, purposes[i % purposes.length] ?? null);
      expect(answer, String(i)).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
    }
    // Switching the authenticator off takes a code as well, and counts as well.
    const off = await h.call(who, 'DELETE', '/v1/auth/totp', {
      code: wrongCodeFor(codeOf(secret)),
    });
    expect(off.status).toBeGreaterThanOrEqual(400);
    // The first try above the limit is refused, also with the right code, for either purpose.
    expect(await right(who, secret)).toMatchObject(LIMITED);
    const check = await h.call(who, 'POST', '/v1/auth/step-up', { purpose: 'passkey.add' });
    const shared = await h.answerWithCode(who, check.body['checkId'], 'totp', codeOf(secret));
    expect(shared).toMatchObject(LIMITED);
    expect(h.permissionCount()).toBe(0);
  });

  it('leaves the owner on another device free to try, when one device has used up its tries', async () => {
    const { who: owner, secret } = await h.settledAuthenticator(EMAIL);
    const thief = await anotherDevice(owner);
    for (let i = 0; i < QUARTER_LIMIT.max; i += 1) await guess(thief, secret, null);
    expect(await right(thief, secret)).toMatchObject(LIMITED);

    const answer = await right(await h.renew(owner), secret);
    expect(answer.status).toBe(200);
    expect((await h.permit(await h.renew(owner), answer.body['proof'] as string)).status).toBe(200);
  });

  it('stops several devices that stay below their own limits, at the limit of the account', async () => {
    expect([DAY_LIMIT, ACCOUNT_LIMIT]).toEqual([
      { max: 20, seconds: 24 * 60 * 60 },
      { max: 100, seconds: 24 * 60 * 60 },
    ]);
    const { who: owner, secret } = await h.settledAuthenticator(EMAIL);
    const count = ACCOUNT_LIMIT.max / DAY_LIMIT.max;
    let devices: readonly Who[] = [owner];
    while (devices.length < count) devices = [...devices, await anotherDevice(owner)];

    // Each device guesses as often as it may in a day, in two quarters of an hour.
    for (const half of [0, 1]) {
      if (half === 1) h.later(16 * MINUTE);
      devices = await Promise.all(devices.map((device) => h.renew(device)));
      for (const device of devices) {
        for (let i = 0; i < QUARTER_LIMIT.max; i += 1) {
          const answer = await guess(device, secret, null);
          expect(answer, `${half}/${i}`).toMatchObject({ status: 400, code: 'STEP_UP_FAILED' });
        }
      }
    }
    // One more device, which has not tried anything yet: the account has no tries left today.
    h.later(HOUR);
    const fresh = await anotherDevice(owner);
    expect(await right(fresh, secret)).toMatchObject(LIMITED);
    expect(await right(await h.renew(owner), secret)).toMatchObject(LIMITED);
    expect(h.permissionCount()).toBe(0);
    // A day later the account may try again.
    h.later(24 * HOUR);
    expect((await right(await h.renew(fresh), secret)).status).toBe(200);
  });
});

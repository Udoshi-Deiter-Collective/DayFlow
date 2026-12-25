import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK,
  createIdentityHarness,
  HOUR,
  type IdentityHarness,
  MINUTE,
  type Passkey,
  PERMISSIONS,
  type Who,
} from './identity-check-harness.js';
import type { LostFactor } from './reset-store.js';
import {
  type By,
  DAY,
  JUNK,
  NOT_OPEN,
  REFUSED,
  type WayBody,
  waitActorsOf,
} from './reset-wait-harness.js';

/**
 * An interrupted first setup (D-45, D-46): a check without a wait and without age rules, whose
 * permission counts only where Synapse's own records show that there never was a recovery setup.
 * And the proofs of all ways, which open their own way and no other.
 */

const EMAIL = 'ann@example.test';
const FIRST = { way: 'first_setup', lost: [] } as const;
const firstSetup = (lost: readonly LostFactor[]): WayBody => ({ way: 'first_setup', lost });
const NO_CLEAR_ANSWER = ['exists', 'unknown', undefined] as const;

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

const renewed = (who: Who): Promise<Who> => h.renew(who);
const refusalsOf = () =>
  [...h.resetData.notices.values()].filter((notice) => notice.outcome === 'refused');
/** A passkey that was added a moment ago, in the session that is returned. */
async function newPasskey(): Promise<{ who: Who; passkey: Passkey }> {
  const who = await a.entered(EMAIL);
  const { passkey } = await h.addPasskey(who);
  h.later(MINUTE);
  return { who, passkey };
}
async function newAuthenticator(): Promise<{ who: Who; secret: string }> {
  const who = await a.entered(EMAIL);
  const { secret } = await h.addAuthenticator(who);
  h.later(MINUTE);
  return { who, secret };
}

describe('a new account whose first setup was interrupted', () => {
  it('is asked for the passkey of a minute ago, not for email, and may go on', async () => {
    const { who, passkey } = await newPasskey();
    expect(await h.choice(who)).toMatchObject({ kind: 'settling' });
    expect(await a.openWay(who, { way: 'now' })).toMatchObject(NOT_OPEN);
    const check = await a.openWay(who, FIRST);
    expect(check.body).toMatchObject({ methods: ['passkey'] });
    const sent = await h.call(who, 'POST', '/v1/auth/step-up/email/start', {
      checkId: check.body['checkId'],
    });
    expect(sent.status).toBe(400);
    const proof = await a.proofOf(who, check, passkey);
    // The proof opens the first setup alone.
    expect(await a.permitWay(who, { way: 'now' }, proof)).toMatchObject(REFUSED);
    const permission = await a.permitWay(who, FIRST, proof);
    expect(permission.status).toBe(200);
    expect(await a.upload(who, permission.body['permissionId'], 'never')).toMatchObject({
      tied: 200,
      allow: true,
    });
    expect([...h.resetData.permissions.values()]).toMatchObject([
      { method: 'passkey', scope: 'first_setup_only', state: 'used' },
    ]);
    expect((await a.read(who))['firstSetupRefused']).toBe(false);
  });

  it('is asked for the authenticator of a minute ago', async () => {
    const { who, secret } = await newAuthenticator();
    expect(await a.openWay(who, { way: 'now' })).toMatchObject(NOT_OPEN);
    const check = await a.openWay(who, FIRST);
    expect(check.body).toMatchObject({ methods: ['totp', 'recovery_code'] });
    const id = await a.permitted(who, FIRST, secret);
    expect(await a.upload(who, id, 'never')).toMatchObject({ allow: true });
  });

  it('with email alone, is asked for a code by email', async () => {
    const who = await a.entered(EMAIL);
    const id = await a.permitted(who, FIRST);
    expect(await a.upload(who, id, 'never')).toMatchObject({ allow: true });
    expect(h.resetData.marks.size).toBe(1);
  });

  it('gets nothing without a fresh proof, by any route', async () => {
    const { who } = await newPasskey();
    const forPasskey = await h.proveByEmail(await a.entered('ben@example.test'), 'passkey.add');
    for (const proof of [JUNK, forPasskey]) {
      expect(await a.permitWay(who, FIRST, proof)).toMatchObject(REFUSED);
    }
    expect((await h.call(who, 'POST', PERMISSIONS, FIRST)).status).toBe(400);
    expect(
      (await h.call(who, 'POST', '/v1/auth/step-up', { purpose: 'messenger.first_setup' })).status,
    ).toBe(400);
    expect(h.permissionCount()).toBe(0);
  });
});

describe('someone who claims a first setup, but had one', () => {
  /** Four people, what answers their check, and what is open for them afterwards. */
  const PEOPLE: readonly (readonly [
    string,
    () => Promise<{ who: Who; lost: readonly LostFactor[]; by: By }>,
    (who: Who, by: By) => Promise<void>,
  ])[] = [
    [
      'an old passkey',
      async () => {
        const { who, passkey } = await h.settledPasskey(EMAIL);
        return { who, lost: [], by: passkey };
      },
      async (who, by) => {
        // The normal way is open at once, and no wait can be started without a loss.
        expect(await h.choice(who)).toEqual({ kind: 'now', method: 'passkey' });
        expect(await a.openWait(who, [])).toMatchObject(NOT_OPEN);
        const id = await a.permitted(who, { way: 'now' }, by);
        expect(await a.upload(who, id)).toMatchObject({ allow: true });
      },
    ],
    [
      'a passkey added an hour ago',
      async () => {
        const { who, passkey } = await newPasskey();
        h.later(HOUR);
        return { who: await renewed(who), lost: [], by: passkey };
      },
      async (who) => {
        expect(await h.choice(who)).toMatchObject({ kind: 'settling' });
        expect(await a.openWay(who, { way: 'now' })).toMatchObject(NOT_OPEN);
        expect(await a.openWait(who, [])).toMatchObject(NOT_OPEN);
      },
    ],
    [
      'email alone',
      async () => ({ who: await a.entered(EMAIL), lost: [], by: undefined }),
      async (who) => {
        expect(await h.choice(who)).toMatchObject({ kind: 'after_wait', method: 'email' });
        expect(await a.openWay(who, { way: 'now' })).toMatchObject(NOT_OPEN);
        expect(await a.begun(who)).toMatchObject({ state: 'waiting' });
      },
    ],
    [
      'a passkey reported lost',
      async () => {
        const { who } = await h.settledPasskey(EMAIL);
        return { who, lost: ['passkey'], by: undefined };
      },
      async (who) => {
        expect(await a.begun(who, ['passkey'])).toMatchObject({ state: 'waiting' });
      },
    ],
  ];
  const CASES = PEOPLE.flatMap(([name, person, after]) =>
    NO_CLEAR_ANSWER.map((said) => [name, said ?? 'no field', person, after, said] as const),
  );

  it.each(CASES)(
    '%s, and Synapse says %s: refused, with the normal rules after it',
    async (_n, _s, person, after, said) => {
      const { who, lost, by } = await person();
      const tablet = await h.signIn(EMAIL, { approve: true });
      const id = await a.permitted(who, firstSetup(lost), by);
      expect(await a.upload(who, id, said)).toMatchObject({ tied: 200, allow: false });

      // One email, no mark, and void for good.
      expect(refusalsOf()).toHaveLength(1);
      expect(h.resetData.marks.size).toBe(0);
      expect(h.resetData.permissions.get(id)).toMatchObject({ state: 'voided' });
      expect((await h.tie(who, id)).status).toBe(403);
      expect(await h.audits(who)).toContain('messenger.restart_refused');
      // This device is told why, and no other.
      expect((await a.read(who))['firstSetupRefused']).toBe(true);
      expect((await a.read(await h.renew({ ...tablet, email: EMAIL })))['firstSetupRefused']).toBe(
        false,
      );

      h.later(MINUTE);
      await after(await renewed(who), by);
    },
  );

  it('is no longer told so once that device starts a wait', async () => {
    const who = await a.entered(EMAIL);
    expect(await a.upload(who, await a.permitted(who, FIRST), 'exists')).toMatchObject({
      allow: false,
    });
    expect((await a.read(who))['firstSetupRefused']).toBe(true);
    await a.begun(who);
    expect((await a.read(who))['firstSetupRefused']).toBe(false);
  });

  it('can ask again, and is refused again each time', async () => {
    const who = await a.entered(EMAIL);
    for (let round = 1; round <= 3; round += 1) {
      const id = await a.permitted(who, FIRST);
      expect(await a.upload(who, id, 'exists')).toMatchObject({ allow: false });
      expect(refusalsOf()).toHaveLength(round);
    }
    expect(h.resetData.marks.size).toBe(0);
  });
});

describe('a reported loss that does not fit the account', () => {
  it('is refused without an email, at the check and at the permission', async () => {
    const { who } = await a.withBoth(EMAIL);
    const codes = a.codes().length;
    // Leaves out the stronger factor that the account has.
    const wrong: readonly (readonly LostFactor[])[] = [['totp']];
    for (const lost of wrong) {
      expect(await a.openWay(who, firstSetup(lost)), lost.join()).toMatchObject(NOT_OPEN);
      expect(await a.permitWay(who, firstSetup(lost), JUNK)).toMatchObject(REFUSED);
    }
    // A wrong order, a factor twice, or something that is no factor: not even read.
    const malformed = [
      ['totp', 'passkey'],
      ['passkey', 'passkey'],
      ['email'],
      'passkey',
      [1],
      ['passkey', 'totp', 'totp'],
    ];
    for (const lost of malformed) {
      const answer = await h.call(who, 'POST', CHECK, { way: 'first_setup', lost });
      expect([400, 409], JSON.stringify(lost)).toContain(answer.status);
    }
    // A factor that the account does not have.
    const plain = await a.entered('ben@example.test');
    for (const lost of [['passkey'], ['totp'], ['passkey', 'totp']] as const) {
      expect(await a.openWay(plain, firstSetup(lost))).toMatchObject(NOT_OPEN);
    }
    expect(a.codes()).toHaveLength(codes);
    expect(h.permissionCount()).toBe(0);
  });

  it('cannot be one loss at the check and another at the permission', async () => {
    const { who, passkey, secret } = await a.withBoth(EMAIL);
    const byPasskey = await a.wayProof(who, FIRST, passkey);
    expect(await a.permitWay(who, firstSetup(['passkey']), byPasskey)).toMatchObject(REFUSED);
    expect(await a.permitWay(who, firstSetup(['passkey', 'totp']), byPasskey)).toMatchObject(
      REFUSED,
    );
    // A weaker proof never stands for a stronger factor that is not reported lost.
    h.later(MINUTE);
    const byCode = await a.wayProof(who, firstSetup(['passkey']), secret);
    expect(await a.permitWay(who, FIRST, byCode)).toMatchObject(REFUSED);
    const byEmail = await a.wayProof(who, firstSetup(['passkey', 'totp']));
    expect(await a.permitWay(who, FIRST, byEmail)).toMatchObject(REFUSED);
    expect(await a.permitWay(who, firstSetup(['passkey']), byEmail)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    // A proof that was shown for the wrong loss is used up. A new one opens what it is for.
    h.later(MINUTE);
    expect(await a.permitWay(who, firstSetup(['passkey']), byCode)).toMatchObject(REFUSED);
    await a.permitted(who, firstSetup(['passkey']), secret);
  });

  it('offers email beside an authenticator only where that is reported lost', async () => {
    const { who } = await h.settledAuthenticator(EMAIL);
    expect((await a.openWay(who, FIRST)).body['methods']).toEqual(['totp', 'recovery_code']);
    expect((await a.openWay(who, firstSetup(['totp']))).body['methods']).toEqual(['email']);
  });
});

describe('a factor changes between the proof and its use', () => {
  it('the passkey is gone: no permission', async () => {
    const { who, passkey } = await newPasskey();
    const proof = await a.wayProof(who, FIRST, passkey);
    for (const { id } of await h.repo.listPasskeys(who.accountId)) {
      await h.repo.deletePasskey(who.accountId, id);
    }
    expect(await a.permitWay(who, FIRST, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
  });

  it('the authenticator is gone: no permission', async () => {
    const { who, secret } = await newAuthenticator();
    const proof = await a.wayProof(who, FIRST, secret);
    const factor = await h.repo.getTotpFactor(who.accountId);
    await h.repo.deleteTotpFactor(who.accountId, factor?.encryptedSecret ?? Buffer.alloc(0));
    expect(await a.permitWay(who, FIRST, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
  });

  it('a stronger factor has come: the proof by email no longer counts', async () => {
    const who = await a.entered(EMAIL);
    const proof = await a.wayProof(who, FIRST);
    await h.addPasskey(who);
    expect(await a.permitWay(who, FIRST, proof)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
  });
});

describe('what Synapse says about a setup', () => {
  it('is ignored for every other permission', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    for (const said of ['never', 'exists', 'unknown', undefined] as const) {
      const id = await a.permitted(who, { way: 'now' }, secret);
      expect(await a.upload(who, id, said), String(said)).toMatchObject({ allow: true });
      h.later(MINUTE);
    }
    const wait = await a.begun(who, ['totp']);
    h.later(DAY);
    const later = await renewed(who);
    const id = await a.permitted(later, { way: 'after_wait', waitId: wait.id });
    expect(await a.upload(later, id, 'exists')).toMatchObject({ allow: true });
    expect((await a.read(later))['firstSetupRefused']).toBe(false);
  });

  it('must be one of three words, or the question is malformed', async () => {
    const who = await a.entered(EMAIL);
    const id = await a.permitted(who, FIRST);
    const prepared = await a.prepareUpload(who, id);
    for (const recoverySetup of ['maybe', '', null, true, ['never']]) {
      const res = await a.askRaw({ recoverySetup });
      expect(res.statusCode, JSON.stringify(recoverySetup)).toBe(400);
    }
    // Nothing was used by a malformed question.
    expect(await prepared.ask('never')).toMatchObject({ allow: true });
  });
});

describe('proofs between the ways', () => {
  it('open their own way and no other, with a wait that is ready', async () => {
    const { who, secret } = await h.settledAuthenticator(EMAIL);
    const wait = await a.begun(who, ['totp']);
    h.later(DAY);
    const now = await renewed(who);
    const afterWait: WayBody = { way: 'after_wait', waitId: wait.id };
    const reported = firstSetup(['totp']);

    const proofs = {
      now: await a.wayProof(now, { way: 'now' }, secret),
      afterWait: await a.wayProof(now, afterWait),
      reported: await a.wayProof(now, reported),
      factor: '',
    };
    h.later(MINUTE);
    proofs.factor = await h.proveFor(now, 'passkey.add', secret);
    const ways: readonly (readonly [keyof typeof proofs, WayBody | null])[] = [
      ['now', { way: 'now' }],
      ['afterWait', afterWait],
      ['reported', reported],
      ['factor', null],
    ];
    for (const [name, proof] of Object.entries(proofs)) {
      for (const [own, way] of ways) {
        if (own === name || way === null) continue;
        expect(await a.permitWay(now, way, proof), `${name} for ${own}`).toMatchObject(REFUSED);
      }
      if (name !== 'factor') {
        const added = await h.call(now, 'POST', '/v1/auth/passkey/register/options', {
          stepUpProof: proof,
        });
        expect(added, `${name} for a passkey`).toMatchObject(REFUSED);
      }
    }
    expect(h.permissionCount()).toBe(0);
    expect(await a.waitOf(now)).toMatchObject({ id: wait.id, state: 'ready', used: false });
    // None was used up by the wrong way: each still opens its own.
    expect((await a.permitWay(now, afterWait, proofs.afterWait)).status).toBe(200);
    expect((await a.permitWay(now, reported, proofs.reported)).status).toBe(200);
    expect((await a.permitWay(now, { way: 'now' }, proofs.now)).status).toBe(200);
    await h.addPasskey(now, proofs.factor);
  });

  it('for a wait start no way, and for a way start no wait', async () => {
    const who = await a.entered(EMAIL);
    const forWait = await a.waitProof(who, []);
    const forSetup = await a.wayProof(who, FIRST);
    const forPasskey = await h.proveByEmail(who, 'passkey.add');
    expect(await a.permitWay(who, FIRST, forWait)).toMatchObject(REFUSED);
    expect(await a.permitWay(who, FIRST, forPasskey)).toMatchObject(REFUSED);
    expect(await a.permitWay(who, { way: 'now' }, forWait)).toMatchObject(REFUSED);
    expect(await a.startWait(who, [], forSetup)).toMatchObject(REFUSED);
    expect(await a.startWait(who, [], forPasskey)).toMatchObject(REFUSED);
    expect(h.permissionCount()).toBe(0);
    expect(h.resetData.waits.size).toBe(0);
    expect((await a.permitWay(who, FIRST, forSetup)).status).toBe(200);
    expect((await a.startWait(who, [], forWait)).status).toBe(200);
  });
});

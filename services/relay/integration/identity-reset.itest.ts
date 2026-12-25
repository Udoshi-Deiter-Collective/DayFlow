import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, describe, expect, it } from 'vitest';
import {
  call,
  deleteRecoverySetup,
  type Identity,
  newBackup,
  newIdentity,
  type Owner,
  permissionFor,
  recoverySetup,
  settledOwner,
  storeData,
  storedMasterKey,
  traceOf,
  upload,
} from './identity.js';
import { type Mail, mailsFor } from './mail-sink.js';
import { holdWrites, isWriteWaiting, type Member, useRealRelay } from './real-relay.js';
import { eventually, type Person } from './relay-harness.js';
import { compose, restartProxy, synapseHealthy, text } from './support.js';

/**
 * Starting messages again, with Synapse, its module and the relay as they are shipped (D-03, D-31,
 * D-35, D-36). Synapse asks the relay's container; the identity checks go through the relay in the
 * test process, on the same database. Every refusal is checked by the master key that Synapse still
 * has afterwards.
 */

const relay = useRealRelay();
const live = () => relay.live();

const REPLACED = 'your messages were started again';
const TRIED = 'someone tried to start your messages again';
const NOTHING_CHANGED = 'nothing was changed';
const CANNOT_SAY = "We can't say yet";
/** The worker looks every 10 seconds. */
const MAIL_MS = 40_000;

const notices = async (owner: Owner): Promise<readonly Mail[]> =>
  (await mailsFor(owner.who.email)).filter((mail) => mail.subject.includes('security notice'));
const noticeArrives = async (owner: Owner, count = 1): Promise<readonly Mail[]> => {
  await eventually(async () => (await notices(owner)).length >= count, { timeoutMs: MAIL_MS });
  return notices(owner);
};

/** Someone with an identity in Synapse, which their first upload needed no permission for. */
async function ownerWithIdentity(): Promise<{ readonly owner: Owner; readonly old: Identity }> {
  const owner = await settledOwner(relay);
  const old = newIdentity(owner.member.userId);
  expect((await upload(owner.member, old.body)).status).toBe(200);
  expect(await storedMasterKey(owner.member)).toBe(old.masterKey);
  return { owner, old };
}

const expectRefused = async (owner: Owner, next: Identity, old: Identity): Promise<void> => {
  const answer = await upload(owner.member, next.body);
  expect(answer.status).toBe(403);
  expect(answer.json).toEqual({
    errcode: 'M_FORBIDDEN',
    error: 'The identity keys cannot be replaced.',
  });
  expect(await storedMasterKey(owner.member)).toBe(old.masterKey);
};

describe('starting again, the whole way', () => {
  it('replaces the identity with a permission, once, and leaves audit entry, mark and one email', async () => {
    const { owner, old } = await ownerWithIdentity();
    const next = newIdentity(owner.member.userId);
    const id = await permissionFor(relay, owner, next.masterKey);

    expect((await upload(owner.member, next.body)).status).toBe(200);
    expect(await storedMasterKey(owner.member)).toBe(next.masterKey);
    // The answer was lost: the identical body again asks nobody and changes nothing (D-36).
    expect((await upload(owner.member, next.body)).status).toBe(200);

    const [mail] = await noticeArrives(owner);
    expect(mail?.subject).toContain(REPLACED);
    expect(await traceOf(live(), owner.who.accountId, id)).toEqual({
      state: 'replaced',
      marks: 1,
      audit: ['messenger.restarted'],
    });
    // The same permission and the old key give nothing back.
    await expectRefused(owner, old, next);
    await sleep(11_000);
    expect(await notices(owner)).toHaveLength(1);
  });

  it('refuses without a permission, with one for another key, of another account, and an old one', async () => {
    const { owner, old } = await ownerWithIdentity();
    const thief = owner.member; // a stolen Matrix token, and nothing else
    await expectRefused({ ...owner, member: thief }, newIdentity(thief.userId), old);
    for (const auth of [
      { type: 'm.login.dummy' },
      {
        type: 'm.login.password',
        identifier: { type: 'm.id.user', user: thief.userId },
        password: 'x',
      },
      { session: 'dummy' },
    ]) {
      const next = newIdentity(thief.userId);
      const answer = await upload(thief, { ...next.body, auth });
      expect(answer.status, JSON.stringify(auth)).toBeGreaterThanOrEqual(400);
      expect(await storedMasterKey(thief)).toBe(old.masterKey);
    }

    const tiedElsewhere = newIdentity(owner.member.userId);
    const unusedId = await permissionFor(relay, owner, tiedElsewhere.masterKey);
    await expectRefused(owner, newIdentity(owner.member.userId), old);

    const { owner: other } = await ownerWithIdentity();
    const wanted = newIdentity(owner.member.userId);
    await permissionFor(relay, other, wanted.masterKey);
    await expectRefused(owner, wanted, old);

    // Ten minutes pass for the unused permission.
    await live().owner.query(
      "UPDATE messenger_reset_permissions SET expires_at = NOW() - INTERVAL '1 second' WHERE id = $1",
      [unusedId],
    );
    await expectRefused(owner, tiedElsewhere, old);
    const trace = await traceOf(live(), owner.who.accountId, unusedId);
    expect(trace.marks).toBe(0);
    expect(trace.audit).not.toContain('messenger.restarted');
    expect(
      (
        await live().owner.query('SELECT 1 FROM messenger_restart_marks WHERE account_id = $1', [
          owner.who.accountId,
        ])
      ).rows,
    ).toHaveLength(0);
    const sent = await notices(owner);
    expect(sent.filter((mail) => mail.subject.includes(REPLACED))).toHaveLength(0);
  });

  it('calls a refusal certain when Synapse rejects the keys, and says that nothing was changed', async () => {
    const { owner, old } = await ownerWithIdentity();
    const next = newIdentity(owner.member.userId, { badSignature: true });
    const id = await permissionFor(relay, owner, next.masterKey);
    const answer = await upload(owner.member, next.body);
    expect(answer.status).toBe(400);
    expect(await storedMasterKey(owner.member)).toBe(old.masterKey);
    const [mail, ...more] = await noticeArrives(owner);
    expect(mail?.subject).toContain(TRIED);
    expect(mail?.text).toContain(NOTHING_CHANGED);
    expect(more).toHaveLength(0);
    expect(await traceOf(live(), owner.who.accountId, id)).toEqual({
      state: 'voided',
      marks: 0,
      audit: ['messenger.restarted', 'messenger.restart_refused'],
    });
  });
});

describe('an interrupted first setup, by what Synapse knows (D-46)', () => {
  const FIRST = { way: 'first_setup', lost: [] };
  /** A new person with email alone, and identity keys in Synapse that no permission was needed for. */
  async function newcomer(): Promise<{ who: Person; member: Member; old: Identity }> {
    const who = await relay.newPerson();
    const member = await relay.openSession(who);
    const old = newIdentity(member.userId);
    expect((await upload(member, old.body)).status).toBe(200);
    return { who, member, old };
  }
  /** Check by a code by email, permission for a first setup, tied to this key. */
  async function permissionForFirstSetup(who: Person, masterKey: string): Promise<string> {
    const check = await call(live(), who, 'POST', '/v1/messenger/identity-check', FIRST);
    expect(check.body).toMatchObject({ methods: ['email'] });
    const { checkId } = check.body;
    const sent = await call(live(), who, 'POST', '/v1/auth/step-up/email/start', { checkId });
    expect(sent.status).toBe(202);
    const mail = live()
      .mailer.sent.filter((m) => m.kind === 'identity_check' && m.to === who.email)
      .at(-1);
    const passed = await call(live(), who, 'POST', '/v1/auth/step-up/verify', {
      checkId,
      method: 'email',
      code: mail?.code,
    });
    expect(passed.status).toBe(200);
    const permission = await call(live(), who, 'POST', '/v1/messenger/reset-permissions', {
      ...FIRST,
      stepUpProof: passed.body['proof'],
    });
    expect(permission.status).toBe(200);
    const id = text(permission.body['permissionId']);
    const key = `/v1/messenger/reset-permissions/${id}/key`;
    expect((await call(live(), who, 'PUT', key, { masterKey })).status).toBe(200);
    return id;
  }
  const refusedFirstSetup = async (who: Person): Promise<unknown> =>
    (await call(live(), who, 'GET', '/v1/messenger/identity-check')).body['firstSetupRefused'];

  it('lets someone go on who has keys and nothing after them, without a wait', async () => {
    const { who, member } = await newcomer();
    const next = newIdentity(member.userId);
    const id = await permissionForFirstSetup(who, next.masterKey);
    expect((await upload(member, next.body)).status).toBe(200);
    expect(await storedMasterKey(member)).toBe(next.masterKey);
    await eventually(async () => (await traceOf(live(), who.accountId, id)).state === 'replaced', {
      timeoutMs: MAIL_MS,
    });
    expect(await refusedFirstSetup(who)).toBe(false);
  });

  it('refuses someone who deleted a complete setup with a plain Matrix token, and one who had a part of one', async () => {
    const people = [
      async (member: Member) => {
        const { version } = await recoverySetup(member);
        await deleteRecoverySetup(member, version);
      },
      async (member: Member) => {
        expect((await storeData(member, 'm.cross_signing.master', { encrypted: {} })).status).toBe(
          200,
        );
      },
      async (member: Member) => {
        await newBackup(member);
      },
    ];
    for (const prepare of people) {
      const { who, member, old } = await newcomer();
      await prepare(member);
      const next = newIdentity(member.userId);
      const id = await permissionForFirstSetup(who, next.masterKey);
      const answer = await upload(member, next.body);
      expect(answer.status).toBe(403);
      expect(answer.json).toEqual({
        errcode: 'M_FORBIDDEN',
        error: 'The identity keys cannot be replaced.',
      });
      expect(await storedMasterKey(member)).toBe(old.masterKey);
      expect(await traceOf(live(), who.accountId, id)).toEqual({
        state: 'voided',
        marks: 0,
        audit: ['messenger.restart_refused'],
      });
      expect(await refusedFirstSetup(who)).toBe(true);
      // The normal rules are what is left: with email alone, a wait.
      const choice = (await call(live(), who, 'GET', '/v1/messenger/identity-check')).body;
      expect(choice['choice']).toMatchObject({ kind: 'after_wait', method: 'email' });
    }
  });
});

describe('a relay that is slow, down or killed', () => {
  it('a yes that comes after 3 seconds changes nothing, and voids the permission', async () => {
    const { owner, old } = await ownerWithIdentity();
    const next = newIdentity(owner.member.userId);
    const id = await permissionFor(relay, owner, next.masterKey);
    const client = await live().owner.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM messenger_reset_permissions WHERE id = $1 FOR UPDATE', [
        id,
      ]);
      const started = performance.now();
      const answer = await upload(owner.member, next.body);
      expect(answer.status).toBe(403);
      expect(performance.now() - started).toBeLessThan(3_000);
      await sleep(Math.max(0, 3_000 - (performance.now() - started)));
    } finally {
      await client.query('COMMIT');
      client.release();
    }
    expect(await storedMasterKey(owner.member)).toBe(old.masterKey);
    const [mail] = await noticeArrives(owner);
    expect(mail?.text).toContain(NOTHING_CHANGED);
    const trace = await traceOf(live(), owner.who.accountId, id);
    expect({ state: trace.state, marks: trace.marks }).toEqual({ state: 'voided', marks: 0 });
    await sleep(5_000);
    await expectRefused(owner, next, old);
  });

  it('refuses while the relay is stopped and after it was killed, and works with a new key', async () => {
    const { owner, old } = await ownerWithIdentity();
    const next = newIdentity(owner.member.userId);
    const stoppedId = await permissionFor(relay, owner, next.masterKey);
    await relay.stop();
    await expectRefused(owner, next, old);
    await relay.start();
    // An unclear answer voided it (D-35): the same permission and key stay refused.
    await expectRefused(owner, next, old);
    await eventually(
      async () => (await traceOf(live(), owner.who.accountId, stoppedId)).state === 'voided',
    );

    const second = newIdentity(owner.member.userId);
    const killedId = await permissionFor(relay, owner, second.masterKey);
    const client = await live().owner.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT 1 FROM messenger_reset_permissions WHERE id = $1 FOR UPDATE', [
        killedId,
      ]);
      const answer = upload(owner.member, second.body);
      await sleep(500);
      await relay.kill();
      expect((await answer).status).toBe(403);
    } finally {
      await client.query('ROLLBACK');
      client.release();
    }
    expect(await storedMasterKey(owner.member)).toBe(old.masterKey);
    await relay.start();
    await expectRefused(owner, second, old);

    const third = newIdentity(owner.member.userId);
    await permissionFor(relay, owner, third.masterKey);
    expect((await upload(owner.member, third.body)).status).toBe(200);
    expect(await storedMasterKey(owner.member)).toBe(third.masterKey);
  });
});

describe('when nobody can say how it ended', () => {
  // Also after a failure: the other files need Synapse and the mail sink.
  afterAll(async () => {
    await compose('start', 'synapse', 'mail-sink');
    await synapseHealthy();
    await restartProxy();
  });

  it('Synapse dies between the yes and its report: the email says so, and the mark stays', async () => {
    const { owner } = await ownerWithIdentity();
    const next = newIdentity(owner.member.userId);
    const id = await permissionFor(relay, owner, next.masterKey);
    const release = await holdWrites('e2e_cross_signing_keys');
    try {
      const answer = upload(owner.member, next.body).catch(() => null);
      await eventually(() => isWriteWaiting('e2e_cross_signing_keys'));
      await compose('kill', '-s', 'SIGKILL', 'synapse');
      await answer;
    } finally {
      await release();
    }
    expect(await traceOf(live(), owner.who.accountId, id)).toMatchObject({
      state: 'used',
      marks: 1,
    });
    await eventually(async () => (await notices(owner)).length >= 1, { timeoutMs: 100_000 });
    const [mail, ...more] = await notices(owner);
    expect(mail?.subject).toContain(TRIED);
    expect(mail?.text).toContain(CANNOT_SAY);
    expect(more).toHaveLength(0);
    expect((await traceOf(live(), owner.who.accountId, id)).marks).toBe(1);
    await compose('start', 'synapse');
    await synapseHealthy();
  }, 240_000);

  it('the email arrives after the mail server was away', async () => {
    const { owner } = await ownerWithIdentity();
    const next = newIdentity(owner.member.userId);
    await permissionFor(relay, owner, next.masterKey);
    await compose('stop', 'mail-sink');
    expect((await upload(owner.member, next.body)).status).toBe(200);
    // The worker tries, fails, and tries again a minute later.
    await sleep(15_000);
    await compose('start', 'mail-sink');
    await eventually(async () => (await notices(owner).catch(() => [])).length >= 1, {
      timeoutMs: 150_000,
      everyMs: 2_000,
    });
    expect((await notices(owner))[0]?.subject).toContain(REPLACED);
  }, 240_000);
});

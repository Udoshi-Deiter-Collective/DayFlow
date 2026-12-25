import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { mailsTo } from './mail-sink.js';
import { useRealRelay } from './real-relay.js';
import { eventually, type Person } from './relay-harness.js';
import { compose, text } from './support.js';
import { DAY_MS, RELAY_URL, waitSteps } from './wait-steps.js';

/**
 * The wait of 24 hours with the relay as it is shipped and a real mail server (D-40, D-41). Every
 * request goes to the relay's container, which sends its emails by SMTP. Time is moved in the test
 * database; the length of the wait is never changed.
 */

const relay = useRealRelay();
const live = () => relay.live();
const {
  later,
  state,
  waitOf,
  announcements,
  proofByEmail,
  waitProof,
  startWait,
  begun,
  stopByToken,
  linkIn,
} = waitSteps(relay);

describe('a wait, with the shipped relay and a real mail server', () => {
  it('begins with an email that the mail server took, by the clock of the database', async () => {
    const who = await relay.newPerson();
    expect((await state(who))['choice']).toMatchObject({ kind: 'after_wait', method: 'email' });
    const wait = await begun(who);

    const [mail] = await announcements(who);
    expect(mail?.subject).toContain('security notice');
    expect(mail?.text).toContain('confirmed a code sent to this address');
    expect(linkIn(mail?.text ?? '')).toMatch(/\/stop-start-again\.html#[A-Za-z0-9_-]{40,}$/);
    // No code is in it: its only link stops the wait.
    expect(mail?.text).not.toMatch(/\b\d{6}\b/);

    const { rows } = await live().owner.query<{ now: Date; ends_at: Date; started_at: Date }>(
      'SELECT now(), ends_at, started_at FROM messenger_reset_waits WHERE account_id = $1',
      [who.accountId],
    );
    const [row] = rows;
    expect(Date.parse(text(wait['endsAt']))).toBe(row?.ends_at.getTime());
    expect((row?.ends_at.getTime() ?? 0) - (row?.started_at.getTime() ?? 0)).toBe(DAY_MS);
    expect(Math.abs((row?.now.getTime() ?? 0) - (row?.started_at.getTime() ?? 0))).toBeLessThan(
      60_000,
    );
    expect((await state(who))['starts']).toMatchObject({ left: 2 });
  });

  it('is not stopped by a mail scanner that opens every address in the email', async () => {
    const who = await relay.newPerson();
    await begun(who);
    const [mail] = await announcements(who);
    const link = linkIn(mail?.text ?? '');
    const token = link.split('#')[1] ?? '';
    expect(token).not.toBe('');
    // What a scanner can ask without running scripts: the address itself, which never holds the
    // part behind `#`, and the token put where a careless server might read it.
    const addresses = [
      link,
      link.split('#')[0] ?? '',
      `${RELAY_URL}/v1/messenger/reset-waits/stop`,
      `${RELAY_URL}/v1/messenger/reset-waits/stop?token=${token}`,
      `${RELAY_URL}/v1/messenger/reset-waits/stop/${token}`,
      `${RELAY_URL}/v1/messenger/reset-waits/${token}`,
      `${RELAY_URL}/stop-start-again.html?token=${token}`,
    ];
    for (const address of addresses) {
      for (const method of ['GET', 'HEAD', 'OPTIONS']) {
        // A page that is not served in this run is nothing a scanner could act on either.
        const res = await fetch(address, {
          method,
          redirect: 'follow',
          signal: AbortSignal.timeout(5_000),
        }).catch(() => null);
        await res?.body?.cancel();
      }
    }
    expect(await waitOf(who)).toMatchObject({ state: 'waiting', used: false });
    const events = await live().repo.listAuditEvents(who.accountId, 50);
    expect(events.map((event) => event.eventType)).not.toContain('messenger.wait_stopped');
  });

  it('is stopped by the token from the email, once, for every session', async () => {
    const who = await relay.newPerson();
    const other = await live().signIn(who.email, { approve: true, ageBand: null });
    const wait = await begun(who);
    expect(await waitOf(other)).toMatchObject({ id: wait['id'], startedHere: false });
    const [mail] = await announcements(who);
    const token = linkIn(mail?.text ?? '').split('#')[1] ?? '';

    expect(await stopByToken(`${token}x`)).toEqual({ status: 200, body: '{"result":"nothing"}' });
    expect(await waitOf(who)).toMatchObject({ state: 'waiting' });
    const stopped = await stopByToken(token);
    expect([stopped.status, JSON.parse(stopped.body)]).toEqual([
      200,
      { result: 'stopped', used: false },
    ]);
    // The device that started it is told how it ended. For every other one it is simply gone.
    expect(await waitOf(who)).toMatchObject({ state: 'over', reason: 'stopped' });
    expect(await waitOf(other)).toBeNull();
    expect(await stopByToken(token)).toEqual({ status: 200, body: '{"result":"nothing"}' });
    // A day later nothing is open.
    await later(who, DAY_MS);
    const check = await relay.api(who, 'POST', 'messenger/identity-check', {
      way: 'after_wait',
      waitId: wait['id'],
    });
    expect(check.status).toBe(409);
  });

  it('opens nothing before its end, and one permission by a new proof after it', async () => {
    const who = await relay.newPerson();
    const wait = await begun(who);
    const way = { way: 'after_wait', waitId: wait['id'] };
    await later(who, DAY_MS - 60_000);
    expect((await relay.api(who, 'POST', 'messenger/identity-check', way)).status).toBe(409);
    await later(who, 60_000);
    expect(await waitOf(who)).toMatchObject({ state: 'ready', used: false });
    const check = await relay.api(who, 'POST', 'messenger/identity-check', way);
    expect(check.status).toBe(200);
    const stepUpProof = await proofByEmail(who, check);
    const permission = await relay.api(who, 'POST', 'messenger/reset-permissions', {
      ...way,
      stepUpProof,
    });
    expect(permission.status).toBe(200);
    expect(Object.keys(permission.json).sort()).toEqual(['expiresAt', 'permissionId']);
    // The same proof again gives nothing.
    const again = await relay.api(who, 'POST', 'messenger/reset-permissions', {
      ...way,
      stepUpProof,
    });
    expect(again.status).toBe(403);
  });

  it('needs two waits and two emails when passkey and authenticator are reported lost', async () => {
    const who = await relay.newPerson();
    await live().repo.insertPasskey(who.accountId, {
      id: `pk_${randomBytes(8).toString('hex')}`,
      credentialId: `cred_${randomBytes(8).toString('hex')}`,
      publicKey: randomBytes(32),
      counter: 0,
      deviceType: 'singleDevice',
      backedUp: false,
      transports: [],
      label: 'Passkey',
    });
    const stored = await live().repo.activateTotpFactor(who.accountId, {
      encryptedSecret: randomBytes(40),
      recoveryHashes: [],
      replaces: null,
    });
    expect(stored).toBe(true);
    await later(who, DAY_MS + 60 * 60 * 1000);
    const lost = ['passkey', 'totp'];

    const first = await begun(who, lost);
    expect(first).toMatchObject({ step: { at: 1, of: 2 } });
    const afterFirst = { way: 'after_wait', waitId: first['id'] };
    await later(who, DAY_MS - 60_000);
    expect((await relay.api(who, 'POST', 'messenger/identity-check', afterFirst)).status).toBe(409);
    // No second wait before the end of the first.
    const early = await relay.api(who, 'POST', 'messenger/reset-waits/check', { lost });
    expect(early.json).toMatchObject({ wait: { id: first['id'], state: 'waiting' } });
    await later(who, 60_000);

    // After the first wait the authenticator counts, and a code by email does not.
    const check = await relay.api(who, 'POST', 'messenger/identity-check', afterFirst);
    // (The seeded authenticator has no recovery codes.)
    expect(check.json).toMatchObject({ methods: ['totp'] });
    const second = await begun(who, lost);
    expect(second).toMatchObject({ step: { at: 2, of: 2 } });
    expect(second['id']).not.toBe(first['id']);
    expect((await announcements(who)).map((mail) => mail.subject)).toEqual([
      expect.stringContaining('someone asked to start your messages again'),
      expect.stringContaining('someone asked again to start your messages again'),
    ]);
    expect((await relay.api(who, 'POST', 'messenger/identity-check', afterFirst)).status).toBe(409);

    const afterSecond = { way: 'after_wait', waitId: second['id'] };
    await later(who, DAY_MS - 60_000);
    expect((await relay.api(who, 'POST', 'messenger/identity-check', afterSecond)).status).toBe(
      409,
    );
    await later(who, 60_000);
    const last = await relay.api(who, 'POST', 'messenger/identity-check', afterSecond);
    expect(last.json).toMatchObject({ methods: ['email'] });
  });
});

describe('a mail server that does not take the email', () => {
  const noWait = async (who: Person, stepUpProof: string): Promise<void> => {
    const startedAt = Date.now();
    const answer = await startWait(who, [], stepUpProof);
    const took = Date.now() - startedAt;
    expect(answer.status).toBe(409);
    expect(answer.json).toMatchObject({
      error: { code: 'WAIT_NOT_STARTED' },
      details: { reason: 'email' },
    });
    // The limit is 10 seconds; the rest is the way there and back.
    expect(took).toBeLessThan(13_000);
    expect(await state(who)).toMatchObject({ wait: null, starts: { left: 3 } });
  };

  it('begins no wait while the mail server is off, and one again when it is back', async () => {
    const who = await relay.newPerson();
    const stepUpProof = await waitProof(who, []);
    await compose('stop', 'mail-sink');
    try {
      await noWait(who, stepUpProof);
    } finally {
      await compose('start', 'mail-sink');
      await eventually(async () => Array.isArray(await mailsTo(who.email).catch(() => null)));
    }
    expect(await begun(who)).toMatchObject({ state: 'waiting' });
  });

  it('begins no wait when the mail server takes the connection and never answers', async () => {
    const who = await relay.newPerson();
    const stepUpProof = await waitProof(who, []);
    await compose('pause', 'mail-sink');
    try {
      await noWait(who, stepUpProof);
    } finally {
      await compose('unpause', 'mail-sink');
    }
    // An email that the server takes after the limit starts nothing either.
    await sleep(3_000);
    expect(await state(who)).toMatchObject({ wait: null, starts: { left: 3 } });
  });

  it('has no wait after the relay was killed while the email was being sent', async () => {
    const who = await relay.newPerson();
    const stepUpProof = await waitProof(who, []);
    await compose('pause', 'mail-sink');
    try {
      const pending = startWait(who, [], stepUpProof).catch(() => null);
      await eventually(async () => {
        const { rows } = await live().owner.query(
          'SELECT 1 FROM messenger_reset_waits WHERE account_id = $1',
          [who.accountId],
        );
        return rows.length === 1;
      });
      await relay.kill();
      await pending;
    } finally {
      await compose('unpause', 'mail-sink');
      await relay.start();
    }
    // The row that announced is older than 30 seconds: it never begins.
    await later(who, 31_000);
    for (const pass of [0, DAY_MS]) {
      await later(who, pass);
      expect(await state(who)).toMatchObject({ wait: null });
    }
    const { rows } = await live().owner.query<{ state: string; started_at: Date | null }>(
      'SELECT state, started_at FROM messenger_reset_waits WHERE account_id = $1',
      [who.accountId],
    );
    expect(rows.every((row) => row.started_at === null)).toBe(true);
  });
});

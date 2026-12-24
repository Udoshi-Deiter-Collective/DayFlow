import { afterEach, describe, expect, it } from 'vitest';
import {
  bothEnded,
  createLiveRelay,
  eventually,
  type LiveRelay,
  type Person,
  queuedRows,
  renew,
  whoami,
} from './relay-harness.js';

const MINORS_ON = { DAYFLOW_MESSENGER_MINORS_ENABLED: '1' };

const open: LiveRelay[] = [];
const newRelay = async (env: Record<string, string> = {}): Promise<LiveRelay> => {
  const relay = await createLiveRelay(env);
  open.push(relay);
  return relay;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((relay) => relay.close()));
});

const matrixDevices = async (relay: LiveRelay, who: Person): Promise<readonly string[]> => {
  const { rows } = await relay.owner.query<{ id: string }>(
    'SELECT matrix_device_id AS id FROM matrix_devices WHERE account_id = $1',
    [who.accountId],
  );
  return rows.map(({ id }) => id);
};
const codeOf = (res: Awaited<ReturnType<LiveRelay['requestSession']>>): unknown =>
  res.json().error?.code;

describe('the age band and real Matrix sessions', () => {
  it('gives no session without an allowed band, and leaves no trace', async () => {
    const relay = await newRelay();
    const [unset, minor] = [
      await relay.signIn(undefined, { ageBand: null }),
      await relay.signIn(undefined, { ageBand: '16-17' }),
    ];
    expect(codeOf(await relay.requestSession(unset))).toBe('MESSENGER_AGE_BAND_REQUIRED');
    expect(codeOf(await relay.requestSession(minor))).toBe('MESSENGER_NOT_AVAILABLE');
    expect(await matrixDevices(relay, unset)).toEqual([]);
    expect(await matrixDevices(relay, minor)).toEqual([]);
    expect(relay.exchanged.size).toBe(0);
  });

  // D-49: the change commits after Synapse has opened the session and before the relay looks at it.
  it('gives no session when the band is withdrawn during the login', async () => {
    const relay = await newRelay();
    const who = await relay.signIn();
    let during: readonly string[] = [];
    relay.duringNextLogin(async () => {
      during = await matrixDevices(relay, who);
      expect(
        await relay.safety.setProfile(who.accountId, { ageBand: '16-17', displayName: 'Pat' }),
      ).toBe('review');
    });
    const res = await relay.requestSession(who);
    expect(res.statusCode).toBe(403);
    expect(codeOf(res)).toBe('MESSENGER_NOT_AVAILABLE');
    expect(during).toHaveLength(1);
    expect(await matrixDevices(relay, who)).toEqual([]);

    const token = [...relay.exchanged].find((value) => value.startsWith('syt_')) ?? '';
    expect(token).not.toBe('');
    await eventually(async () => (await whoami(token)).status === 401);
    await eventually(async () => (await queuedRows(relay.owner, during)).length === 0);
  });

  it('ends a session when its owner becomes younger', async () => {
    const relay = await newRelay(MINORS_ON);
    const who = await relay.signIn();
    const pair = await renew(await relay.openSession(who));
    await relay.safety.setProfile(who.accountId, { ageBand: '13-15', displayName: 'Pat' });
    await eventually(bothEnded(pair));
  });

  it('ends the sessions of minors when the relay starts with minors off', async () => {
    const before = await newRelay(MINORS_ON);
    const minor = await before.signIn(undefined, { ageBand: '13-15' });
    const adult = await before.signIn();
    const pair = await renew(await before.openSession(minor));
    const kept = await before.openSession(adult);
    await before.close();
    open.length = 0;

    const after = await newRelay();
    expect(await matrixDevices(after, minor)).toEqual([]);
    expect(await matrixDevices(after, adult)).toEqual([kept.deviceId]);
    await eventually(bothEnded(pair));
    expect((await whoami(kept.accessToken)).status).toBe(200);
  });
});

describe('an admin’s decision', () => {
  it('ends the review, and both records name the admin', async () => {
    const relay = await newRelay(MINORS_ON);
    const cookie = await relay.signInAdmin();
    const who = await relay.signIn();
    await relay.safety.setProfile(who.accountId, { ageBand: '16-17', displayName: 'Pat' });
    const listed = await relay.app.inject({
      url: '/v1/admin/messenger/age-band-reviews',
      headers: { cookie },
    });
    expect(listed.json().reviews).toContainEqual({
      accountId: who.accountId,
      displayName: 'Pat',
      ageBand: '16-17',
      previousBand: '18+',
      reviewSince: expect.any(String),
    });
    const setBand = (accountId: string) =>
      relay.app.inject({
        method: 'PUT',
        url: `/v1/admin/messenger/accounts/${accountId}/age-band`,
        headers: { cookie },
        payload: { ageBand: '16-17' },
      });
    expect((await setBand(who.accountId)).json()).toEqual({ ok: true });
    expect((await setBand('%00')).statusCode).toBe(404);
    expect((await relay.requestSession(who)).statusCode).toBe(200);

    const { rows } = await relay.owner.query(
      `SELECT b.new_band, b.admin_username, a.admin_username AS audited, a.details
       FROM messaging_band_changes b
       JOIN admin_audit_log a ON a.target_id = b.account_id AND a.action = 'messenger.age_band.set'
       WHERE b.account_id = $1 AND b.admin_username IS NOT NULL`,
      [who.accountId],
    );
    expect(rows).toEqual([
      {
        new_band: '16-17',
        admin_username: 'admin',
        audited: 'admin',
        details: { ageBand: '16-17' },
      },
    ]);
  });
});

import type { InjectOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SignInOptions } from '../src/messenger/test-harness.js';
import {
  bothEnded,
  createLiveRelay,
  eventually,
  type LiveRelay,
  type Person,
  renew,
} from './relay-harness.js';

/** The routes on the real database, with the relay's own role. */

let relay: LiveRelay;
let admin: string;
beforeAll(async () => {
  relay = await createLiveRelay({ DAYFLOW_MESSENGER_MINORS_ENABLED: '1' });
  admin = await relay.signInAdmin();
});
afterAll(() => relay.close());

const call = (
  who: Person,
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: string,
  payload?: InjectOptions['payload'],
) =>
  relay.app.inject({
    method,
    url: `/v1/messenger/${path}`,
    remoteAddress: who.remoteAddress,
    headers: { authorization: `Bearer ${who.accessToken}`, 'content-type': 'application/json' },
    ...(payload === undefined ? {} : { payload }),
  });
const person = (messagingName: string, options: SignInOptions = {}): Promise<Person> =>
  relay.signIn(undefined, { messagingName, ...options });
const invite = async (who: Person, kind: 'link' | 'code'): Promise<string> => {
  const res = await call(who, 'POST', 'invites', { kind });
  expect(res.statusCode).toBe(201);
  return res.json().token;
};
const redeem = (who: Person, token: string) => call(who, 'POST', 'invites/redeem', { token });
const connect = async (from: Person, to: Person, kind: 'link' | 'code'): Promise<string> => {
  const redeemed = await redeem(to, await invite(from, kind));
  expect(redeemed.statusCode).toBe(201);
  const { contactId } = redeemed.json();
  const accepted = await relay.app.inject({
    method: 'POST',
    url: `/v1/messenger/contacts/${contactId}/accept`,
    remoteAddress: from.remoteAddress,
    headers: { authorization: `Bearer ${from.accessToken}` },
  });
  expect(accepted.json()).toEqual({ ok: true });
  return contactId;
};
const listOf = async (who: Person, list: 'contacts' | 'blocks') =>
  (await call(who, 'GET', list)).json()[list];

describe('contacts through the API', () => {
  it('two adults connect by link, and each learns the real Matrix name of the other', async () => {
    const [ann, ben] = [await person('Ann'), await person('Ben')];
    await connect(ann, ben, 'link');
    const [annSession, benSession] = [await relay.openSession(ann), await relay.openSession(ben)];
    expect(await listOf(ann, 'contacts')).toMatchObject([
      { status: 'accepted', displayName: 'Ben', userId: benSession.userId },
    ]);
    expect(await listOf(ben, 'contacts')).toMatchObject([
      { status: 'accepted', displayName: 'Ann', userId: annSession.userId },
    ]);
  });

  it('a minor and an adult connect by code, and not by link', async () => {
    const [ann, mia] = [await person('Ann'), await person('Mia', { ageBand: '13-15' })];
    expect((await redeem(mia, await invite(ann, 'link'))).statusCode).toBe(403);
    await connect(ann, mia, 'code');
    expect(await listOf(mia, 'contacts')).toMatchObject([{ status: 'accepted' }]);
  });

  it('refused tokens and IDs get one answer each, also with characters Postgres rejects', async () => {
    const [ann, ben] = [await person('Ann'), await person('Ben')];
    const bodies = [
      { token: 'a'.repeat(43) },
      { token: '\0' },
      { token: '\ud800' },
      '{"token":',
      { token: await invite(ben, 'link') },
    ];
    const answers = [];
    for (const body of bodies) {
      const res = await call(ben, 'POST', 'invites/redeem', body);
      answers.push(`${res.statusCode} ${res.body}`);
    }
    expect(new Set(answers).size).toBe(1);
    expect(answers[0]).toContain('403 ');
    // All five counted, so the hour is used up.
    expect((await redeem(ben, await invite(ann, 'link'))).statusCode).toBe(403);

    for (const id of ['%00', '%ED%A0%80', 'unknown']) {
      expect((await call(ben, 'DELETE', `contacts/${id}`)).statusCode).toBeOneOf([400, 404]);
    }
    for (const target of [{ contactId: '\0' }, { userId: '@\0:localhost' }, { contactId: 'x' }]) {
      expect((await call(ben, 'POST', 'blocks', target)).json()).toEqual({ ok: true });
    }
    expect(await listOf(ben, 'blocks')).toEqual([]);
  });

  it('a block looks like a removal to the other person', async () => {
    const [ann, ben] = [await person('Ann'), await person('Ben')];
    const contactId = await connect(ann, ben, 'link');
    expect((await call(ann, 'POST', 'blocks', { contactId })).json()).toEqual({ ok: true });
    expect(await listOf(ann, 'blocks')).toMatchObject([{ displayName: 'Ben', userId: null }]);
    expect([await listOf(ben, 'contacts'), await listOf(ben, 'blocks')]).toEqual([[], []]);
    expect((await redeem(ben, await invite(ann, 'link'))).statusCode).toBe(403);
  });
});

describe('the answer under 13', () => {
  it('ends the session and leaves nothing in the database or the log that says why', async () => {
    const ann = await person('Ann');
    const pair = await renew(await relay.openSession(ann));
    const answer = await call(ann, 'PUT', 'profile', { ageBand: 'under-13' });
    expect(answer.statusCode).toBe(403);
    await eventually(bothEnded(pair));
    expect((await call(ann, 'GET', 'profile')).json()).toMatchObject({
      ageBand: '18+',
      isReviewPending: true,
    });

    for (const path of ['contacts', 'blocks', 'invites', 'status']) {
      expect((await call(ann, 'GET', path)).statusCode).toBe(200);
    }

    // The admin page writes the collected request log to the database first.
    await relay.app.inject({ url: '/v1/admin/logs/http', headers: { cookie: admin } });
    const { rows } = await relay.owner.query<{ route: string }>(
      `SELECT method || ' ' || route AS route FROM http_request_logs WHERE account_id = $1`,
      [ann.accountId],
    );
    const routes = rows.map(({ route }) => route);
    expect(routes).toContain('GET /v1/messenger/status');
    const hidden = /\/v1\/messenger\/(profile|invites|contacts|blocks)/;
    expect(routes.filter((route) => hidden.test(route))).toEqual([]);
    expect(relay.logText()).toContain('/v1/messenger/status');
    expect(relay.logText()).not.toMatch(hidden);
    const history = await relay.owner.query(
      'SELECT old_band, new_band FROM messaging_band_changes WHERE account_id = $1',
      [ann.accountId],
    );
    expect(history.rows).toEqual([{ old_band: null, new_band: '18+' }]);
    expect(relay.logText()).not.toMatch(/under-13|MESSENGER_AGE_BAND_REFUSED/);
  });
});

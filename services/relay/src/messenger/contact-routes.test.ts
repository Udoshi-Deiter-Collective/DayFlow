import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import type { InjectOptions, LightMyRequestResponse } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTACT_ROUTES, readMessagingName } from './contact-routes.js';
import {
  createMessengerHarness,
  type MessengerHarness,
  type SignedIn,
  type SignInOptions,
} from './test-harness.js';

const MINUTE = 60_000;
/** Enough invites for new accounts, and minors on. */
const ENV = {
  DAYFLOW_MESSENGER_MINORS_ENABLED: '1',
  DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY: '50',
  DAYFLOW_MESSENGER_INVITES_PER_DAY: '50',
};
const UNKNOWN_ID = '00000000-0000-4000-8000-000000000000';

let h: MessengerHarness;
afterEach(() => h.app.close());

let requests = 0;
/** A request from an address of its own, clear of the limits per address. */
const call = (
  who: SignedIn | null,
  method: 'GET' | 'PUT' | 'POST' | 'DELETE',
  path: string,
  payload?: InjectOptions['payload'],
  headers: Record<string, string> = {},
): Promise<LightMyRequestResponse> => {
  requests += 1;
  return h.app.inject({
    method,
    url: `/v1/messenger/${path}`,
    remoteAddress: `10.3.${Math.floor(requests / 250)}.${(requests % 250) + 1}`,
    headers: { ...(who ? { authorization: `Bearer ${who.accessToken}` } : {}), ...headers },
    ...(payload === undefined ? {} : { payload }),
  });
};

let people = 0;
const person = (messagingName = 'Someone', options: SignInOptions = {}): Promise<SignedIn> => {
  people += 1;
  return h.signIn(`person${people}@example.test`, { messagingName, ...options });
};
const invite = async (who: SignedIn, kind: 'link' | 'code' = 'link') => {
  const res = await call(who, 'POST', 'invites', { kind });
  expect(res.statusCode).toBe(201);
  return res.json<{ id: string; kind: string; token: string; expiresAt: string }>();
};
const redeem = (who: SignedIn, token: string) => call(who, 'POST', 'invites/redeem', { token });
const request = async (from: SignedIn, to: SignedIn, kind?: 'link' | 'code'): Promise<string> => {
  const res = await redeem(to, (await invite(from, kind)).token);
  expect(res.statusCode).toBe(201);
  return res.json().contactId;
};
const connect = async (from: SignedIn, to: SignedIn, kind?: 'link' | 'code'): Promise<string> => {
  const id = await request(from, to, kind);
  expect((await call(from, 'POST', `contacts/${id}/accept`)).json()).toEqual({ ok: true });
  return id;
};
const contactsOf = async (who: SignedIn) => (await call(who, 'GET', 'contacts')).json().contacts;
const blocksOf = async (who: SignedIn) => (await call(who, 'GET', 'blocks')).json().blocks;
const profileOf = async (who: SignedIn) => (await call(who, 'GET', 'profile')).json();

/** The app's test reads the same file. */
const EXAMPLES = JSON.parse(
  readFileSync(new URL('./messaging-names.json', import.meta.url), 'utf8'),
) as {
  readonly allowed: readonly string[];
  readonly refused: Readonly<Record<string, readonly string[]>>;
};

describe('with the flag off', () => {
  it('every path is 404, also with a valid token and a broken body', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const who = await person();
    expect(CONTACT_ROUTES).toHaveLength(13);
    for (const [method, url] of CONTACT_ROUTES) {
      const path = url.replace('/v1/messenger/', '').replace(':id', UNKNOWN_ID);
      const json = { 'content-type': 'application/json' };
      const answers = [
        await call(who, method, path),
        await call(null, method, path),
        ...(method === 'GET' ? [] : [await call(who, method, path, '{', json)]),
      ];
      for (const res of answers) {
        expect(res.statusCode, `${method} ${url}`).toBe(404);
        expect(res.json().error.code).toBe('NOT_FOUND');
      }
    }
  });
});

describe('with the flag on', () => {
  it('every path needs a signed-in, approved device and is not cached', async () => {
    h = await createMessengerHarness();
    await h.signIn('two@example.test');
    const pending = await h.signIn('two@example.test');
    for (const [method, url] of CONTACT_ROUTES) {
      const path = url.replace('/v1/messenger/', '').replace(':id', UNKNOWN_ID);
      const body = method === 'GET' ? undefined : {};
      const anonymous = await call(null, method, path, body);
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
      expect(anonymous.headers['cache-control']).toBe('no-store');
      expect((await call(pending, method, path, body)).statusCode).toBe(403);
    }
    // Not even with a body that cannot be read, which takes another way.
    const broken = await call(null, 'POST', 'invites/redeem', '{', {
      'content-type': 'application/json',
    });
    expect(broken.statusCode).toBe(401);
  });
});

describe('from invite to contact', () => {
  it('two adults agree by link', async () => {
    h = await createMessengerHarness({ env: ENV });
    const [ann, ben] = [await person('Ann'), await person('Ben')];
    const link = await invite(ann);
    expect(link).toEqual({
      id: expect.any(String),
      kind: 'link',
      token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      expiresAt: expect.any(String),
    });
    const listed = await call(ann, 'GET', 'invites');
    const { token, ...shown } = link;
    expect(listed.json()).toEqual({ invites: [{ ...shown, createdAt: expect.any(String) }] });
    expect(listed.body).not.toContain(token);

    const redeemed = await redeem(ben, token);
    expect(redeemed.statusCode).toBe(201);
    const { contactId, ...rest } = redeemed.json();
    expect(rest).toEqual({});
    const waiting = {
      id: contactId,
      status: 'requested',
      userId: null,
      updatedAt: expect.any(String),
    };
    expect(await contactsOf(ann)).toEqual([
      { ...waiting, displayName: 'Ben', isMineToAnswer: true },
    ]);
    expect(await contactsOf(ben)).toEqual([
      { ...waiting, displayName: 'Ann', isMineToAnswer: false },
    ]);

    // The one who asked cannot answer.
    expect((await call(ben, 'POST', `contacts/${contactId}/accept`)).statusCode).toBe(404);
    expect((await call(ann, 'POST', `contacts/${contactId}/accept`)).json()).toEqual({ ok: true });
    const [annSession, benSession] = [await h.openSession(ann), await h.openSession(ben)];
    expect(await contactsOf(ann)).toMatchObject([
      { status: 'accepted', userId: benSession.userId, isMineToAnswer: false },
    ]);
    expect(await contactsOf(ben)).toMatchObject([
      { status: 'accepted', userId: annSession.userId },
    ]);
  });

  it('an adult and a minor agree by code, typed in any way', async () => {
    h = await createMessengerHarness({ env: ENV });
    const adult = await person('Ann');
    const minor = await person('Mia', { ageBand: '13-15' });
    const { token, expiresAt } = await invite(adult, 'code');
    expect(token).toMatch(/^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/);
    const lifetime = Date.parse(expiresAt) - Date.now();
    expect(lifetime).toBeGreaterThan(4 * MINUTE);
    expect(lifetime).toBeLessThanOrEqual(5 * MINUTE);

    const typed = ` ${token.toLowerCase().replace('-', ' ').replaceAll('1', 'l').replaceAll('0', 'o')}`;
    const { contactId } = (await redeem(minor, typed)).json();
    expect((await call(adult, 'POST', `contacts/${contactId}/accept`)).statusCode).toBe(200);
    expect(await contactsOf(minor)).toMatchObject([{ status: 'accepted', displayName: 'Ann' }]);
  });

  it('declining ends the request for both', async () => {
    h = await createMessengerHarness({ env: ENV });
    const [ann, ben] = [await person(), await person()];
    const id = await request(ann, ben);
    expect((await call(ben, 'POST', `contacts/${id}/decline`)).statusCode).toBe(404);
    expect((await call(ann, 'POST', `contacts/${id}/decline`)).json()).toEqual({ ok: true });
    expect([await contactsOf(ann), await contactsOf(ben)]).toEqual([[], []]);
    expect((await call(ann, 'POST', `contacts/${id}/accept`)).statusCode).toBe(404);
  });

  it('an invite is refused without a band, during a review and over the daily limit', async () => {
    h = await createMessengerHarness({
      env: { ...ENV, DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY: '1' },
    });
    const [ann, unset, reviewed] = [
      await person(),
      await person('', { ageBand: null }),
      await person(),
    ];
    await h.safety.requireReview(reviewed.accountId);
    await invite(ann);
    const answers = [];
    for (const who of [ann, unset, reviewed]) {
      const res = await call(who, 'POST', 'invites', { kind: 'link' });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('MESSENGER_INVITE_UNAVAILABLE');
      answers.push(res.body);
    }
    expect(new Set(answers).size).toBe(1);
  });

  it.each([undefined, {}, { kind: 'qr' }, { kind: 'link', to: 'ben' }, []])(
    'an invite needs a valid body, not %j',
    async (body) => {
      h = await createMessengerHarness({ env: ENV });
      const res = await call(await person(), 'POST', 'invites', body);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('INVALID_REQUEST');
    },
  );
});

describe('a refused redemption', () => {
  it('gives the same answer whatever the reason', async () => {
    h = await createMessengerHarness({ env: ENV });
    const ann = await person('Ann');
    const minor = await person('Mia', { ageBand: '16-17' });
    const used = await invite(ann);
    expect((await redeem(await person(), used.token)).statusCode).toBe(201);
    const revoked = await invite(ann);
    expect((await call(ann, 'DELETE', `invites/${revoked.id}`)).json()).toEqual({ ok: true });
    const expired = await invite(ann, 'code');
    h.letTimePass(6 * MINUTE);

    const [blocked, blocker, friend, reviewed, tired, suspended, waiting] = [
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
      await person(),
    ];
    const blockedContact = await connect(ann, blocked);
    await call(ann, 'POST', 'blocks', { contactId: blockedContact });
    const blockerContact = await connect(ann, blocker);
    await call(blocker, 'POST', 'blocks', { contactId: blockerContact });
    await connect(ann, friend);
    await request(ann, waiting);
    await h.safety.requireReview(reviewed.accountId);
    for (let i = 0; i < 5; i += 1) await redeem(tired, 'wrong');
    const ofSuspended = await invite(suspended);
    await h.app.inject({
      method: 'PATCH',
      url: `/v1/admin/users/${suspended.accountId}`,
      headers: { cookie: await h.signInAdmin() },
      payload: { suspend: true },
    });

    const good = async (): Promise<unknown> => ({ token: (await invite(ann)).token });
    const JSON_TYPE = { 'content-type': 'application/json' };
    const cases: readonly (readonly [string, SignedIn | null, unknown, Record<string, string>?])[] =
      [
        ['unknown link', null, { token: 'a'.repeat(43) }],
        ['unknown code', null, { token: 'A1B0C-DEFGH' }],
        ['malformed', null, { token: 'not a token!' }],
        ['null character', null, { token: '\0' }],
        ['half a character', null, { token: '\ud800' }],
        ['empty', null, { token: '' }],
        ['overlong', null, { token: 'a'.repeat(5000) }],
        ['larger than any body', null, { token: 'a'.repeat(70_000) }],
        ['not a text', null, { token: 5 }],
        ['no token', null, {}],
        ['an extra key', null, { ...((await good()) as object), extra: 1 }],
        ['no body', null, undefined],
        ['an empty body', null, '', JSON_TYPE],
        ['broken JSON', null, '{"token":', JSON_TYPE],
        ['another content type', null, 'token=a', { 'content-type': 'application/x-foo' }],
        ['own', ann, await good()],
        ['used', null, { token: used.token }],
        ['revoked', null, { token: revoked.token }],
        ['expired', null, { token: expired.token }],
        ['an adult’s link for a minor', minor, await good()],
        ['a minor’s link for an adult', null, { token: (await invite(minor)).token }],
        ['blocked by the inviter', blocked, await good()],
        ['blocked the inviter', blocker, await good()],
        ['already a contact', friend, await good()],
        ['already waiting', waiting, await good()],
        ['no band', await person('', { ageBand: null }), await good()],
        ['in review', reviewed, await good()],
        ['over the limit', tired, await good()],
        ['of a suspended person', null, { token: ofSuspended.token }],
      ];
    const answers = [];
    for (const [name, who, body, headers] of cases) {
      const res = await call(
        who ?? (await person()),
        'POST',
        'invites/redeem',
        body as InjectOptions['payload'],
        headers,
      );
      const {
        'content-type': type,
        'content-length': length,
        'cache-control': cache,
      } = res.headers;
      answers.push([name, { status: res.statusCode, body: res.body, type, length, cache }]);
    }
    expect(cases.length).toBeGreaterThanOrEqual(10);
    const expected = {
      status: 403,
      body: '{"error":{"code":"MESSENGER_INVITE_REFUSED","message":"This invite cannot be used."}}',
      type: 'application/json; charset=utf-8',
      length: '85',
      cache: 'no-store',
    };
    expect(answers).toEqual(cases.map(([name]) => [name, expected]));
  });

  it.each([
    ['malformed', { token: '?' }, {}],
    ['of the wrong shape', { code: 'x' }, {}],
    ['unreadable', '{', { 'content-type': 'application/json' }],
  ])('counts as a wrong try when the token is %s', async (_name, body, headers) => {
    h = await createMessengerHarness({ env: ENV });
    const [ann, four, five] = [await person(), await person(), await person()];
    const attempt = (who: SignedIn) => call(who, 'POST', 'invites/redeem', body, headers);
    for (let i = 0; i < 4; i += 1) await attempt(four);
    for (let i = 0; i < 5; i += 1) await attempt(five);
    expect((await redeem(four, (await invite(ann)).token)).statusCode).toBe(201);
    expect((await redeem(five, (await invite(ann)).token)).statusCode).toBe(403);
  });

  it('leaves the invite as it was, so the inviter notices nothing', async () => {
    h = await createMessengerHarness({ env: ENV });
    const [ann, minor] = [await person(), await person('Mia', { ageBand: '13-15' })];
    const { token } = await invite(ann);
    const before = (await call(ann, 'GET', 'invites')).body;
    expect((await redeem(minor, token)).statusCode).toBe(403);
    expect((await call(ann, 'GET', 'invites')).body).toBe(before);
    expect(await contactsOf(ann)).toEqual([]);
    expect((await redeem(await person(), token)).statusCode).toBe(201);
  });

  it('is an error, not a refusal, when the database fails', async () => {
    h = await createMessengerHarness({
      wrapSafety: (safety) => ({
        ...safety,
        redeemInvite: () => Promise.reject(new Error('secret detail')),
      }),
    });
    const who = await person();
    for (const [body, headers] of [
      [{ token: 'x' }, {}],
      ['{', { 'content-type': 'application/json' }],
    ] as const) {
      const res = await call(who, 'POST', 'invites/redeem', body, headers);
      expect(res.statusCode).toBe(500);
      expect(res.body).not.toContain('secret');
    }
  });

  it('is limited to 10 a minute for one address', async () => {
    h = await createMessengerHarness({ env: ENV });
    const who = await person();
    const attempt = () =>
      h.app.inject({
        method: 'POST',
        url: '/v1/messenger/invites/redeem',
        headers: { authorization: `Bearer ${who.accessToken}` },
        payload: { token: 'x' },
      });
    for (let i = 0; i < 10; i += 1) expect((await attempt()).statusCode).toBe(403);
    const res = await attempt();
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
  });
});

describe('what others learn', () => {
  it('is the messaging name, and nothing from the account (D-43)', async () => {
    h = await createMessengerHarness({ env: ENV });
    const ann = await person('Ann');
    const ben = await h.signIn('unique-mail@example.test', {
      messagingName: 'Benny',
      ageBand: '16-17',
    });
    const renamed = await h.app.inject({
      method: 'PATCH',
      url: '/v1/account',
      headers: { authorization: `Bearer ${ben.accessToken}` },
      payload: { displayName: 'Unique Account Name' },
    });
    expect(renamed.statusCode).toBe(200);

    const seen: string[] = [];
    const look = async (method: 'GET' | 'POST', path: string, body?: object) => {
      const res = await call(ann, method, path, body);
      seen.push(res.body);
      return res;
    };
    const lists = async () => {
      for (const list of ['contacts', 'blocks', 'invites', 'profile']) await look('GET', list);
    };
    // Ben asks, then Ann does, so she sees him in both roles.
    const first = await request(ann, ben, 'code');
    await lists();
    expect(seen.join()).toContain('Benny');
    await look('POST', `contacts/${first}/decline`);
    const { token } = await invite(ben, 'code');
    const { contactId } = (await look('POST', 'invites/redeem', { token })).json();
    await lists();
    await call(ben, 'POST', `contacts/${contactId}/accept`);
    await lists();
    await look('POST', 'blocks', { contactId });
    await lists();
    expect(await blocksOf(ann)).toEqual([
      {
        id: expect.any(String),
        displayName: 'Benny',
        userId: null,
        createdAt: expect.any(String),
      },
    ]);

    const all = seen.join('\n');
    for (const secret of [
      'Unique Account Name',
      'unique-mail',
      '16-17',
      ben.accountId,
      ben.deviceId,
    ]) {
      expect(all).not.toContain(secret);
    }
  });

  it('is the same after a block as after a removal', async () => {
    h = await createMessengerHarness({ env: ENV });
    /** Everything Ben sees and can do to this contact afterwards. */
    const story = async (end: (ann: SignedIn, id: string) => Promise<LightMyRequestResponse>) => {
      const [ann, ben] = [await person('Ann'), await person('Ben')];
      const id = await connect(ann, ben);
      const { userId } = await h.openSession(ann);
      expect((await end(ann, id)).json()).toEqual({ ok: true });
      const answers = [
        await call(ben, 'GET', 'contacts'),
        await call(ben, 'GET', 'blocks'),
        await call(ben, 'POST', `contacts/${id}/accept`),
        await call(ben, 'POST', `contacts/${id}/decline`),
        await call(ben, 'DELETE', `contacts/${id}`),
        await redeem(ann, (await invite(ben)).token).then(() => call(ben, 'GET', 'profile')),
        await call(ben, 'POST', 'blocks', { userId }),
        await call(ben, 'POST', 'blocks', { contactId: id }),
        await call(ben, 'GET', 'blocks'),
        await call(ben, 'POST', 'invites', { kind: 'link' }),
        await h.requestSession(ben),
      ];
      return answers.map((res) => ({
        status: res.statusCode,
        body: res.body
          .replaceAll(/@u[0-9a-f]{32}:/g, '@USER:')
          .replaceAll(/[0-9a-f-]{32,36}|[0-9A-HJKMNP-TV-Z]{26}/g, 'ID')
          .replaceAll(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'TIME')
          .replaceAll(/"(token|accessToken|refreshToken)":"[^"]+"/g, '$1'),
      }));
    };
    const afterRemoval = await story((ann, id) => call(ann, 'DELETE', `contacts/${id}`));
    const afterBlock = await story((ann, id) => call(ann, 'POST', 'blocks', { contactId: id }));
    expect(afterBlock).toEqual(afterRemoval);
    expect(afterBlock[0]).toEqual({ status: 200, body: '{"contacts":[]}' });
    expect(afterBlock[1]).toEqual({ status: 200, body: '{"blocks":[]}' });
    expect(afterBlock[2]?.status).toBe(404);
  });
});

describe('blocks', () => {
  it('give the same answer for a hit, a miss and a name of another server', async () => {
    h = await createMessengerHarness({ env: ENV });
    const [ann, ben, zoe] = [await person('Ann'), await person('Ben'), await person('Zoe')];
    const contactId = await connect(ann, ben);
    const { userId } = await h.openSession(zoe);
    const [localpart] = userId.split(':');
    const answers = [];
    // The misses first, so that a wrong hit would show in the list.
    for (const target of [
      { contactId: UNKNOWN_ID },
      { contactId: '' },
      { contactId: '\0' },
      { userId: `@u${'0'.repeat(32)}:localhost` },
      { userId: `${localpart}:elsewhere.example` },
      { userId: `${localpart}:localhost:8448` },
      { userId: 'zoe' },
      { userId: '\0' },
    ]) {
      const res = await call(ann, 'POST', 'blocks', target);
      answers.push([res.statusCode, res.body]);
    }
    expect(await blocksOf(ann)).toEqual([]);
    for (const target of [{ contactId }, { userId }]) {
      const res = await call(ann, 'POST', 'blocks', target);
      answers.push([res.statusCode, res.body]);
    }
    expect(new Set(answers.map(String))).toEqual(new Set(['200,{"ok":true}']));
    const shown = (await blocksOf(ann)) as { displayName: string | null; userId: string | null }[];
    expect(new Set(shown.map((block) => block.displayName ?? block.userId))).toEqual(
      new Set(['Ben', userId]),
    );
    expect(shown.filter((block) => block.displayName && block.userId)).toEqual([]);
  });

  it('can be lifted by the blocker only', async () => {
    h = await createMessengerHarness({ env: ENV });
    const [ann, ben] = [await person('Ann'), await person('Ben')];
    await call(ann, 'POST', 'blocks', { contactId: await connect(ann, ben) });
    const [{ id }] = await blocksOf(ann);
    expect((await call(ben, 'DELETE', `blocks/${id}`)).statusCode).toBe(404);
    expect(await blocksOf(ann)).toHaveLength(1);
    expect((await call(ann, 'DELETE', `blocks/${id}`)).json()).toEqual({ ok: true });
    expect(await blocksOf(ann)).toEqual([]);
    expect(await contactsOf(ann)).toEqual([]);
  });

  it.each([undefined, {}, { contactId: 5 }, { contactId: 'a', userId: 'b' }])(
    'need a valid body, not %j',
    async (body) => {
      h = await createMessengerHarness({ env: ENV });
      expect((await call(await person(), 'POST', 'blocks', body)).statusCode).toBe(400);
    },
  );
});

it('the IDs of other people look like unknown ones', async () => {
  h = await createMessengerHarness({ env: ENV });
  const [ann, ben, eve] = [await person('Ann'), await person('Ben'), await person('Eve')];
  const [contact, asked] = [await connect(ann, ben), await request(ann, await person())];
  const open = await invite(ann);
  await call(ann, 'POST', 'blocks', { contactId: await connect(ann, await person()) });
  const [{ id: block }] = await blocksOf(ann);

  const attempts = (ids: { invite: string; contact: string; asked: string; block: string }) =>
    [
      ['DELETE', `invites/${ids.invite}`],
      ['DELETE', `contacts/${ids.contact}`],
      ['DELETE', `contacts/${ids.asked}`],
      ['POST', `contacts/${ids.asked}/accept`],
      ['POST', `contacts/${ids.asked}/decline`],
      ['DELETE', `blocks/${ids.block}`],
    ] as const;
  const before = [await contactsOf(ann), await blocksOf(ann)];
  const answers = new Set<string>();
  for (const id of [UNKNOWN_ID, '%00', 'a'.repeat(100)]) {
    for (const [method, path] of attempts({ invite: id, contact: id, asked: id, block: id })) {
      const res = await call(eve, method, path);
      answers.add(`${res.statusCode} ${res.body}`);
    }
  }
  for (const [method, path] of attempts({ invite: open.id, contact, asked, block })) {
    const res = await call(eve, method, path);
    answers.add(`${res.statusCode} ${res.body}`);
  }
  expect([...answers]).toEqual(['404 {"error":{"code":"NOT_FOUND","message":"Not found."}}']);
  await call(eve, 'POST', 'blocks', { contactId: contact });
  expect(await blocksOf(eve)).toEqual([]);
  expect([await contactsOf(ann), await blocksOf(ann)]).toEqual(before);
  expect((await redeem(eve, open.token)).statusCode).toBe(201);
});

describe('the messaging profile', () => {
  const put = (who: SignedIn, body: unknown) =>
    call(who, 'PUT', 'profile', body as InjectOptions['payload']);

  it('starts empty, then holds band and name', async () => {
    h = await createMessengerHarness();
    const who = await person('', { ageBand: null });
    expect(await profileOf(who)).toEqual({
      ageBand: null,
      displayName: null,
      isReviewPending: false,
      isAvailable: false,
    });
    const res = await put(who, { ageBand: '18+', displayName: '  Ann  ' });
    const profile = {
      ageBand: '18+',
      displayName: 'Ann',
      isReviewPending: false,
      isAvailable: true,
    };
    expect(res.json()).toEqual(profile);
    expect(await profileOf(who)).toEqual(profile);
    expect((await h.requestSession(who)).statusCode).toBe(200);
  });

  it('is not available for a minor while minors are off', async () => {
    h = await createMessengerHarness();
    const who = await person('', { ageBand: null });
    const res = await put(who, { ageBand: '13-15', displayName: 'Mia' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ageBand: '13-15', isAvailable: false });
  });

  it('changes the name alone without using up the yearly change of band', async () => {
    h = await createMessengerHarness({ env: ENV });
    const who = await person('Old', { ageBand: '13-15' });
    for (const displayName of ['One', 'Two']) {
      expect((await put(who, { ageBand: '13-15', displayName })).json()).toMatchObject({
        displayName,
        isAvailable: true,
      });
    }
    const older = await put(who, { ageBand: '16-17', displayName: 'Three' });
    expect(older.json()).toMatchObject({ ageBand: '16-17', displayName: 'Three' });
    const again = await put(who, { ageBand: '18+', displayName: 'Four' });
    expect(again.statusCode).toBe(403);
    expect(again.json().error.code).toBe('MESSENGER_AGE_BAND_REFUSED');
    expect(await profileOf(who)).toEqual(older.json());
  });

  it('ends sessions at once when an adult becomes younger, and waits for an admin', async () => {
    h = await createMessengerHarness({ env: ENV });
    const who = await person('Ann');
    const session = await h.openSession(who);
    const res = await put(who, { ageBand: '16-17', displayName: 'Ann' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ isReviewPending: true, isAvailable: false });
    // No timer runs here.
    await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));
  });

  it('gives the same answer when a minor becomes 18+ as when an adult becomes younger', async () => {
    h = await createMessengerHarness({ env: ENV });
    const [mia, ann] = [await person('Pat', { ageBand: '16-17' }), await person('Pat')];
    const session = await h.openSession(mia);
    const [older, younger] = [
      await put(mia, { ageBand: '18+', displayName: 'Pat' }),
      await put(ann, { ageBand: '16-17', displayName: 'Pat' }),
    ];
    expect([older.statusCode, older.json()]).toEqual([
      younger.statusCode,
      { ...younger.json(), ageBand: '18+' },
    ]);
    expect(older.json()).toMatchObject({ isReviewPending: true, isAvailable: false });
    await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));
    expect((await h.requestSession(mia)).statusCode).toBe(403);
  });

  it('refuses another band like any other refusal once an admin has set it', async () => {
    h = await createMessengerHarness();
    const [mia, unset] = [await person('Mia'), await person('', { ageBand: null })];
    await h.safety.adminSetAgeBand(mia.accountId, '13-15', 'admin');
    const refused = await put(mia, { ageBand: '18+', displayName: 'Mia' });
    const other = await put(unset, { ageBand: 'under-13' });
    expect([refused.statusCode, refused.body]).toEqual([other.statusCode, other.body]);
    expect(await profileOf(mia)).toMatchObject({ ageBand: '13-15', isAvailable: false });
    expect((await h.requestSession(mia)).statusCode).toBe(403);
    expect((await put(mia, { ageBand: '13-15', displayName: 'M' })).json()).toMatchObject({
      displayName: 'M',
    });
  });

  it.each([
    undefined,
    {},
    { displayName: 'Ann' },
    { ageBand: '12', displayName: 'Ann' },
    { ageBand: '18+', displayName: 5 },
    { ageBand: '18+', displayName: 'Ann', birthDate: '2000-01-01' },
    { ageBand: 'under-13', displayName: 'Ann' },
  ])('refuses the body %j', async (body) => {
    h = await createMessengerHarness();
    const who = await person('', { ageBand: null });
    const res = await put(who, body);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('INVALID_REQUEST');
    expect((await profileOf(who)).ageBand).toBeNull();
  });

  it.each(['13-15', '16-17', '18+'])('needs a valid name with %s', async (ageBand) => {
    h = await createMessengerHarness({ env: ENV });
    const who = await person('', { ageBand: null });
    for (const body of [
      { ageBand },
      { ageBand, displayName: ' ' },
      { ageBand, displayName: 'a@b' },
    ]) {
      const res = await put(who, body);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('MESSENGER_NAME_INVALID');
    }
    expect((await profileOf(who)).ageBand).toBeNull();
  });

  it('cannot be saved outside the list of a trial, and nothing else works without it', async () => {
    h = await createMessengerHarness({ env: ENV });
    const ann = await person('Ann');
    const ben = await person('', { ageBand: null });
    h = await h.restart({ DAYFLOW_MESSENGER_ACCOUNTS: ann.accountId });
    const { token } = await invite(ann);
    for (const body of [
      { ageBand: '18+', displayName: 'Ben' },
      { ageBand: '18+', displayName: '' },
      { ageBand: 'under-13' },
    ]) {
      const res = await call(ben, 'PUT', 'profile', body);
      expect([res.statusCode, res.json().error.code]).toEqual([403, 'MESSENGER_AGE_BAND_REFUSED']);
    }
    expect((await profileOf(ben)).ageBand).toBeNull();
    expect((await call(ben, 'POST', 'invites', { kind: 'link' })).statusCode).toBe(403);
    expect((await redeem(ben, token)).statusCode).toBe(403);
    expect(await contactsOf(ann)).toEqual([]);
    expect(
      (await call(ann, 'PUT', 'profile', { ageBand: '18+', displayName: 'Anna' })).statusCode,
    ).toBe(200);
  });

  describe('after the answer under 13', () => {
    const answer = (who: SignedIn) => put(who, { ageBand: 'under-13' });

    it('refuses alike with and without a band, and turns messages off only with one', async () => {
      h = await createMessengerHarness({ env: ENV });
      const [unset, adult] = [await person('', { ageBand: null }), await person('Ann')];
      const session = await h.openSession(adult);
      const [first, second] = [await answer(unset), await answer(adult)];
      expect(first.statusCode).toBe(403);
      expect(first.json().error.code).toBe('MESSENGER_AGE_BAND_REFUSED');
      expect([second.statusCode, second.body]).toEqual([first.statusCode, first.body]);

      expect(await profileOf(unset)).toMatchObject({ ageBand: null, isReviewPending: false });
      expect(await profileOf(adult)).toMatchObject({
        ageBand: '18+',
        isReviewPending: true,
        isAvailable: false,
      });
      await vi.waitFor(() => expect(h.fake.isLive(session.accessToken)).toBe(false));
      expect((await h.requestSession(adult)).json().error.code).toBe('MESSENGER_NOT_AVAILABLE');
      expect((await h.safety.listBandReviews(10)).map((r) => r.accountId)).toEqual([
        adult.accountId,
      ]);
      // Another answer does not lift the review.
      expect((await put(adult, { ageBand: '16-17', displayName: 'Ann' })).statusCode).toBe(403);
      expect((await put(adult, { ageBand: '18+', displayName: 'Ann' })).json()).toMatchObject({
        isAvailable: false,
      });
    });

    it('leaves no trace in the log or in the request log of the admin interface', async () => {
      const lines: string[] = [];
      h = await createMessengerHarness({
        env: { ...ENV, LOG_LEVEL: 'trace' },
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
      const [unset, adult] = [await person('', { ageBand: null }), await person('Ann')];
      await profileOf(adult);
      for (const who of [unset, adult]) expect((await answer(who)).statusCode).toBe(403);
      // Also not when it goes well: a missing entry would then tell as much.
      expect((await put(unset, { ageBand: '18+', displayName: 'Ulf' })).statusCode).toBe(200);
      expect((await call(unset, 'GET', 'status')).statusCode).toBe(200);

      const logged = await h.app.inject({
        url: '/v1/admin/logs/http?limit=200',
        headers: { cookie },
      });
      const { items } = logged.json<{ items: { method: string; route: string }[] }>();
      const routes = items.map(({ route }) => route);
      expect(routes).toContain('/v1/messenger/status');
      expect(routes).not.toContain('/v1/messenger/profile');
      const live = await h.app.inject({ url: '/v1/admin/overview', headers: { cookie } });
      const text = [logged.body, live.body, lines.join('')].join('\n');
      expect(text).not.toContain('MESSENGER_AGE_BAND_REFUSED');
      expect(text).not.toContain('under-13');
      expect(lines.join('')).toContain('/v1/messenger/status');
      expect(lines.join('')).not.toContain('/v1/messenger/profile');
    });
  });
});

it('no token, name or Matrix name reaches the log', async () => {
  const lines: string[] = [];
  h = await createMessengerHarness({
    env: { ...ENV, LOG_LEVEL: 'trace' },
    options: {
      logDestination: new Writable({
        write(chunk, _encoding, done) {
          lines.push(String(chunk));
          done();
        },
      }),
    },
  });
  const [ann, ben] = [await person('Ann-in-no-log'), await person('Ben-in-no-log')];
  const { token } = await invite(ann, 'code');
  const wrong = 'wrong-token-in-no-log';
  await redeem(ben, wrong);
  const { contactId } = (await redeem(ben, token)).json();
  await call(ann, 'POST', `contacts/${contactId}/accept`);
  const [{ userId }] = await contactsOf(ann);
  await call(ann, 'POST', 'blocks', { userId });
  await call(ann, 'GET', 'status');
  const log = lines.join('');
  expect(log).toContain('/v1/messenger/status');
  for (const secret of [token, token.replace('-', ''), wrong, 'in-no-log', userId.slice(1, 34)]) {
    expect(log.includes(secret)).toBe(false);
  }
});

// Together with its time, any of these paths can show that two people got in touch, or fell out.
describe('the logs of requests (D-58)', () => {
  // Without the first letter, which one request below sends encoded.
  const PRIVATE = /rofile|nvites|ontacts|locks/;
  const recorded = async (isEnabled: boolean) => {
    const lines: string[] = [];
    h = await createMessengerHarness({
      isEnabled,
      env: { ...(isEnabled ? ENV : {}), LOG_LEVEL: 'trace' },
      options: {
        logDestination: new Writable({
          write(chunk, _encoding, done) {
            lines.push(String(chunk));
            done();
          },
        }),
      },
    });
    const who = await h.signIn('log@example.test');
    const headers = { authorization: `Bearer ${who.accessToken}` };
    const id = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
    const requests: InjectOptions[] = CONTACT_ROUTES.flatMap(([method, route]) => {
      const url = route.replace(':id', id);
      const write = method === 'GET' ? {} : { payload: {} };
      return [
        { method, url, headers, ...write }, // whatever comes of it
        { method, url: `${url}?x=1`, ...write }, // without signing in
        // The router still finds the route.
        {
          method,
          url: url.replace(
            /messenger\/(.)/,
            (_, c: string) => `messenger/%${c.charCodeAt(0).toString(16)}`,
          ),
          ...write,
        },
        { method, url, headers: { ...headers, 'content-type': 'application/json' }, payload: '{' },
        // What a browser asks first, and methods and paths without a route.
        {
          method: 'OPTIONS' as const,
          url,
          headers: { origin: 'https://app.example.test', 'access-control-request-method': method },
        },
        { method: 'PATCH' as const, url, headers },
        { method: 'GET' as const, url: `${url}/`, headers },
        { method: 'GET' as const, url: `${url}/more`, headers },
      ];
    });
    for (const request of requests) await h.app.inject(request);
    const status = await h.app.inject({ url: '/v1/messenger/status', headers });
    expect(status.statusCode).toBe(200);
    const cookie = await h.signInAdmin();
    const live = await h.app.inject({ url: '/v1/admin/overview', headers: { cookie } });
    await h.app.close(); // writes the request records
    const { items } = await h.adminRepo.queryHttpLogs({ limit: 500 });
    return { log: lines.join(''), records: JSON.stringify(items), live: live.body };
  };

  it('hold none of these paths, whatever the request and the answer', async () => {
    const { log, records, live } = await recorded(true);
    for (const text of [log, records]) expect(text).toContain('/v1/messenger/status');
    for (const text of [log, records, live]) expect(text).not.toMatch(PRIVATE);
  });

  it('are as they were while the messenger is off', async () => {
    const { log, records } = await recorded(false);
    for (const text of [log, records]) expect(text).toMatch(PRIVATE);
  });
});

describe('what a change means for rooms', () => {
  /** Two contacts with a direct room, in which both have a session. */
  const pairWithRoom = async () => {
    const [ann, ben] = [await person('Ann'), await person('Ben')];
    const contactId = await connect(ann, ben);
    const [me, other] = [await h.openSession(ann), await h.openSession(ben)];
    const roomId = h.fake.addRoom({
      kind: 'direct',
      members: { [me.userId]: 'join', [other.userId]: 'join' },
    });
    return { ann, contactId, roomId, me: me.userId, other: other.userId };
  };

  it('a removal leaves the room', async () => {
    h = await createMessengerHarness();
    const { ann, contactId, roomId, me, other } = await pairWithRoom();
    expect((await call(ann, 'DELETE', `contacts/${contactId}`)).json()).toEqual({ ok: true });
    await vi.waitFor(() => expect(h.fake.membershipOf(roomId, me)).toBe('leave'));
    expect(h.fake.membershipOf(roomId, other)).toBe('join');
    expect(h.fake.ignoreListOf(me)).toBeNull();
  });

  it('a block also ignores, and an unblock takes that back', async () => {
    h = await createMessengerHarness();
    const { ann, contactId, roomId, me, other } = await pairWithRoom();
    await call(ann, 'POST', 'blocks', { contactId });
    await vi.waitFor(() =>
      expect(h.fake.ignoreListOf(me)).toEqual({ ignored_users: { [other]: {} } }),
    );
    expect(h.fake.membershipOf(roomId, me)).toBe('leave');
    const [{ id }] = await blocksOf(ann);
    expect((await call(ann, 'DELETE', `blocks/${id}`)).json()).toEqual({ ok: true });
    await vi.waitFor(() => expect(h.fake.ignoreListOf(me)).toEqual({ ignored_users: {} }));
  });

  it('nobody waits for Synapse', async () => {
    let answer = (): void => {};
    const held = new Promise<void>((resolve) => {
      answer = resolve;
    });
    let isHeld = false;
    h = await createMessengerHarness({
      wrapFetch: (fetch) => async (input, init) => {
        if (isHeld) await held;
        return fetch(input, init);
      },
    });
    const { ann, contactId, roomId, me } = await pairWithRoom();
    isHeld = true;
    expect((await call(ann, 'POST', 'blocks', { contactId })).json()).toEqual({ ok: true });
    const [{ id }] = await blocksOf(ann);
    expect((await call(ann, 'DELETE', `blocks/${id}`)).json()).toEqual({ ok: true });
    expect(h.fake.membershipOf(roomId, me)).toBe('join');
    answer();
    await vi.waitFor(() => expect(h.fake.membershipOf(roomId, me)).toBe('leave'));
  });
});

describe('messaging names', () => {
  it.each([
    ['Ann', 'Ann'],
    ['  Ann Lee ', 'Ann Lee'],
    ['Zoë', 'Zoë'],
    ['Ａｎｎ', 'Ann'],
    ['李小龍', '李小龍'],
    ['نرگس', 'نرگس'],
    ['👩‍👧', '👩‍👧'],
    ['a'.repeat(40), 'a'.repeat(40)],
    ['😀'.repeat(40), '😀'.repeat(40)],
  ])('allow %j', (raw, name) => {
    expect(readMessagingName(raw)).toBe(name);
  });

  it.each([
    ['empty', ''],
    ['blank', ' \u00a0\u3000'],
    ['41 characters', 'a'.repeat(41)],
    ['41 characters once normalized', `${'a'.repeat(38)}\ufb03`],
    ['@', 'ann@example.test'],
    ['full-width @', 'ann＠example'],
    ['small @', 'ann﹫example'],
    ['line feed', 'Ann\nLee'],
    ['carriage return', 'Ann\rLee'],
    ['next line', 'Ann\u0085Lee'],
    ['line separator', 'Ann\u2028Lee'],
    ['paragraph separator', 'Ann\u2029Lee'],
    ['null', 'Ann\0'],
    ['escape', 'Ann\u001b[31m'],
    ['right-to-left override', 'Ann\u202eeeL'],
    ['right-to-left mark', '\u200fAnn'],
    ['isolate', '\u2066Ann\u2069'],
    ['Arabic letter mark', 'Ann\u061c'],
    ['half a character', 'Ann\ud800'],
    ['only a zero-width space', '\u200b'],
    ['only a joiner', '\u200d'],
    ['only an invisible letter', '\u3164'],
    ['only an empty Braille cell', '\u2800'],
  ])('refuse %s', (_name, raw) => {
    expect(readMessagingName(raw)).toBeNull();
  });

  it('agrees with the examples that the app is tested against too', () => {
    for (const name of EXAMPLES.allowed) expect(readMessagingName(name), name).not.toBeNull();
    for (const name of Object.values(EXAMPLES.refused).flat()) {
      expect(readMessagingName(name), JSON.stringify(name)).toBeNull();
    }
  });
});

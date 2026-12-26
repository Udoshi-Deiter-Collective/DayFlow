import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryPresenceStore, PRESENCE_TTL_SECONDS } from '../redis/presence.js';
import { PEOPLE_ROUTES } from './people-routes.js';
import {
  createMessengerHarness,
  type MessengerHarness,
  type SignedIn,
  type SignInOptions,
} from './test-harness.js';

let h: MessengerHarness;
afterEach(() => h.app.close());

let requests = 0;
const call = (
  who: SignedIn | null,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  payload?: object,
) => {
  requests += 1;
  return h.app.inject({
    method,
    url: `/v1/messenger/${path}`,
    remoteAddress: `10.4.${Math.floor(requests / 250)}.${(requests % 250) + 1}`,
    ...(who ? { headers: { authorization: `Bearer ${who.accessToken}` } } : {}),
    ...(payload === undefined ? {} : { payload }),
  });
};

let count = 0;
const person = (messagingName: string, options: SignInOptions = {}) => {
  count += 1;
  return h.signIn(`people${count}@example.test`, { messagingName, ...options });
};
const listed = async (messagingName: string): Promise<SignedIn> => {
  const who = await person(messagingName);
  expect((await call(who, 'POST', 'people/listing')).statusCode).toBe(200);
  return who;
};

interface Row {
  id: string;
  displayName: string;
  isOnline: boolean;
  contact: { id: string; status: string; isMineToAnswer: boolean; userId: string | null } | null;
}
const peopleOf = async (who: SignedIn): Promise<readonly Row[]> =>
  (await call(who, 'GET', 'people')).json().people;
const namesOf = async (who: SignedIn) => (await peopleOf(who)).map((row) => row.displayName);
const rowOf = async (who: SignedIn, name: string): Promise<Row> => {
  const row = (await peopleOf(who)).find((r) => r.displayName === name);
  if (!row) throw new Error(`not listed: ${name}`);
  return row;
};
const ask = (who: SignedIn, personId: string) => call(who, 'POST', 'people/requests', { personId });

describe('People list', () => {
  it('is hidden while the messenger is off', async () => {
    h = await createMessengerHarness({ isEnabled: false });
    const who = await person('Ann');
    for (const [method, url] of PEOPLE_ROUTES) {
      const res = await call(who, method, url.replace('/v1/messenger/', ''), undefined);
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
  });

  it('needs a signed-in, approved device', async () => {
    h = await createMessengerHarness();
    await h.signIn('two@example.test');
    const pending = await h.signIn('two@example.test');
    for (const [method, url] of PEOPLE_ROUTES) {
      const path = url.replace('/v1/messenger/', '');
      expect((await call(null, method, path)).statusCode).toBe(401);
      expect((await call(pending, method, path)).statusCode).toBe(403);
    }
  });

  it('takes a person off the list, with their online mark, until they join again', async () => {
    h = await createMessengerHarness();
    const ann = await person('Ann');
    const bob = await person('Bob');
    for (const who of [ann, bob]) await call(who, 'POST', 'people/listing');
    expect(await rowOf(bob, 'Ann')).toMatchObject({ isOnline: true });

    expect((await call(ann, 'DELETE', 'people/listing')).statusCode).toBe(200);
    expect(await namesOf(bob)).toEqual([]);
    expect((await call(ann, 'GET', 'people')).json()).toEqual({ isNoticeNeeded: true, people: [] });
    expect((await call(ann, 'POST', 'presence')).statusCode).toBe(403);

    // The mark from before is gone too: joining again is a new start.
    await call(ann, 'POST', 'people/listing');
    expect(await namesOf(bob)).toEqual(['Ann']);
  });

  it('lists nobody, and shows nothing, before the notice was seen', async () => {
    h = await createMessengerHarness();
    const ann = await listed('Ann');
    const bob = await person('Bob');
    expect(await namesOf(ann)).toEqual([]);
    expect((await call(bob, 'GET', 'people')).json()).toEqual({ isNoticeNeeded: true, people: [] });
    expect((await call(bob, 'POST', 'presence')).statusCode).toBe(403);
    await call(bob, 'POST', 'people/listing');
    expect(await namesOf(ann)).toEqual(['Bob']);
    expect(await namesOf(bob)).toEqual(['Ann']);
  });

  it('holds no email address or account ID', async () => {
    h = await createMessengerHarness();
    const ann = await listed('Ann');
    const bob = await listed('Bob');
    const body = (await call(ann, 'GET', 'people')).body;
    expect(body).not.toContain('@example.test');
    expect(body).not.toContain(bob.accountId);
    expect(Object.keys(await rowOf(ann, 'Bob')).sort()).toEqual([
      'contact',
      'displayName',
      'id',
      'isOnline',
    ]);
  });

  it('neither lists people under 18 nor shows them the list', async () => {
    h = await createMessengerHarness({ env: { DAYFLOW_MESSENGER_MINORS_ENABLED: '1' } });
    const ann = await listed('Ann');
    const kid = await person('Kid', { ageBand: '16-17' });
    expect((await call(kid, 'GET', 'people')).statusCode).toBe(403);
    expect((await call(kid, 'POST', 'people/listing')).statusCode).toBe(403);
    expect((await call(kid, 'POST', 'presence')).statusCode).toBe(403);
    expect(
      (await ask(kid, (await call(ann, 'GET', 'people')).json().people[0]?.id ?? 'x')).statusCode,
    ).toBe(403);
    expect(await namesOf(ann)).toEqual([]);
  });

  it('hides a blocked pair from each other in both directions', async () => {
    h = await createMessengerHarness();
    const ann = await listed('Ann');
    const bob = await listed('Bob');
    await listed('Cat');
    const bobRow = await rowOf(ann, 'Bob');
    expect((await ask(ann, bobRow.id)).statusCode).toBe(201);
    const { contact } = await rowOf(bob, 'Ann');
    const annRow = await rowOf(bob, 'Ann');
    await call(bob, 'POST', 'blocks', { contactId: contact?.id });
    expect(await namesOf(ann)).toEqual(['Cat']);
    expect(await namesOf(bob)).toEqual(['Cat']);
    // Also with the ID of a row that was seen before.
    expect((await ask(ann, bobRow.id)).statusCode).toBe(403);
    expect((await ask(bob, annRow.id)).statusCode).toBe(403);
  });

  it('goes from request to contact, and only the other person can accept', async () => {
    h = await createMessengerHarness();
    const ann = await listed('Ann');
    const bob = await listed('Bob');
    expect((await ask(ann, (await rowOf(ann, 'Bob')).id)).statusCode).toBe(201);
    const mine = (await rowOf(ann, 'Bob')).contact;
    expect(mine).toMatchObject({ status: 'requested', isMineToAnswer: false, userId: null });
    expect((await call(ann, 'POST', `contacts/${mine?.id}/accept`)).statusCode).toBe(404);
    expect((await rowOf(bob, 'Ann')).contact).toMatchObject({ isMineToAnswer: true });
    expect((await call(bob, 'POST', `contacts/${mine?.id}/accept`)).statusCode).toBe(200);
    expect((await rowOf(ann, 'Bob')).contact).toMatchObject({ status: 'accepted' });
    expect((await rowOf(ann, 'Bob')).contact?.userId).toMatch(/^@/);
  });

  it('does not let a declined person ask again, but the other may', async () => {
    h = await createMessengerHarness();
    const ann = await listed('Ann');
    const bob = await listed('Bob');
    const bobId = (await rowOf(ann, 'Bob')).id;
    const contactId = (await ask(ann, bobId)).json().contactId;
    await call(bob, 'POST', `contacts/${contactId}/decline`);
    expect((await ask(ann, bobId)).statusCode).toBe(403);
    expect((await ask(bob, (await rowOf(bob, 'Ann')).id)).statusCode).toBe(201);
  });

  it('limits how many requests one person sends in a day', async () => {
    h = await createMessengerHarness({
      env: { DAYFLOW_MESSENGER_NEW_ACCOUNT_INVITES_PER_DAY: '1' },
    });
    const ann = await listed('Ann');
    await listed('Bob');
    await listed('Cat');
    const [first, second] = await peopleOf(ann);
    expect((await ask(ann, first?.id ?? '')).statusCode).toBe(201);
    expect((await ask(ann, second?.id ?? '')).statusCode).toBe(403);
  });

  it('shows who is online, those first', async () => {
    let at = 0;
    h = await createMessengerHarness({
      options: { presence: createMemoryPresenceStore(() => at) },
    });
    const ann = await listed('Ann');
    await listed('Bob');
    const zed = await listed('Zed');
    at = PRESENCE_TTL_SECONDS * 1000;
    expect((await call(zed, 'POST', 'presence')).statusCode).toBe(200);
    expect((await peopleOf(ann)).map((r) => [r.displayName, r.isOnline])).toEqual([
      ['Zed', true],
      ['Bob', false],
    ]);
  });
});

describe('presence', () => {
  it('ends by itself unless renewed', async () => {
    h = await createMessengerHarness();
    let at = 0;
    const presence = createMemoryPresenceStore(() => at);
    await presence.beat('a');
    expect([...(await presence.online(['a', 'b']))]).toEqual(['a']);
    at = PRESENCE_TTL_SECONDS * 1000;
    expect([...(await presence.online(['a']))]).toEqual([]);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

/** The open directory: every account may use Matrix at once, with no profile and no contacts. */

let h: MessengerHarness;
afterEach(async () => {
  await h?.app.close();
});

const OPEN = { DAYFLOW_MATRIX_OPEN_DIRECTORY: '1' };
const PLAIN = { ...OPEN, DAYFLOW_MATRIX_PLAINTEXT: '1' };

const signInBare = (email: string) => h.signIn(email, { ageBand: null });

const directory = (who?: SignedIn) =>
  h.app.inject({
    method: 'GET',
    url: '/v1/messenger/directory',
    ...(who ? { headers: { authorization: `Bearer ${who.accessToken}` } } : {}),
  });

interface Listed {
  readonly id: string;
  readonly userId: string;
}

const userIds = async (who: SignedIn): Promise<Map<string, string>> =>
  new Map(((await directory(who)).json().people as Listed[]).map((p) => [p.id, p.userId]));

const policy = (body: unknown) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/internal/messenger/policy',
    headers: { authorization: `Bearer ${h.config.messenger?.policySecret}` },
    payload: body as object,
  });

const ROOM = '!room:localhost';

describe('with the open directory on', () => {
  it('opens a session for someone who never set anything up', async () => {
    h = await createMessengerHarness({ env: OPEN });
    const ann = await signInBare('ann@example.test');
    const res = await h.requestSession(ann);
    expect(res.statusCode).toBe(200);
    expect(res.json().userId).toMatch(/^@u[0-9a-f]{32}:localhost$/);
  });

  it('lists every account with a Matrix ID, also those who have not signed in to Matrix', async () => {
    h = await createMessengerHarness({ env: OPEN });
    const ann = await signInBare('ann@example.test');
    const ben = await signInBare('ben@example.test');
    const ids = await userIds(ann);
    expect([...ids.keys()].sort()).toEqual([ann.accountId, ben.accountId].sort());
    // The ID listed is the one the person later signs in as.
    expect((await h.openSession(ben)).userId).toBe(ids.get(ben.accountId));
    expect(await userIds(ben)).toEqual(ids);
  });

  it('refuses the list without a sign-in', async () => {
    h = await createMessengerHarness({ env: OPEN });
    expect((await directory()).statusCode).toBe(401);
  });

  it('lets two strangers share a room, and leaves a suspended account out', async () => {
    h = await createMessengerHarness({ env: OPEN });
    const ann = await signInBare('ann@example.test');
    const ben = await signInBare('ben@example.test');
    const ids = await userIds(ann);
    const create = {
      action: 'create_room',
      userId: ids.get(ann.accountId),
      roomKind: 'direct',
      invitees: [ids.get(ben.accountId)],
    };
    expect((await policy(create)).json()).toEqual({ allow: true });

    const account = h.relayData.accounts.get(ben.accountId);
    if (!account) throw new Error('no account');
    h.relayData.accounts.set(ben.accountId, { ...account, suspendedAt: new Date().toISOString() });
    expect((await policy(create)).json()).toEqual({ allow: false });
    expect([...(await userIds(ann)).keys()]).toEqual([ann.accountId]);
  });

  it('refuses a name that no account has', async () => {
    h = await createMessengerHarness({ env: OPEN });
    const ann = await signInBare('ann@example.test');
    const ids = await userIds(ann);
    const res = await policy({
      action: 'create_room',
      userId: ids.get(ann.accountId),
      roomKind: 'direct',
      invitees: [`@u${'0'.repeat(32)}:localhost`],
    });
    expect(res.json()).toEqual({ allow: false });
  });
});

describe('a restart of the relay', () => {
  const logouts = () => h.fake.requests.filter((r) => r.url.endsWith('/logout')).length;
  const restartAfterSignIn = async (env: Record<string, string>) => {
    h = await createMessengerHarness({ env: OPEN });
    await h.openSession(await signInBare('ann@example.test'));
    h = await h.restart(env);
    await h.drainLater();
  };

  it('keeps the sessions of people without a profile while the directory is open', async () => {
    await restartAfterSignIn({});
    expect(logouts()).toBe(0);
  });

  it('ends them once the directory is closed again', async () => {
    await restartAfterSignIn({ DAYFLOW_MATRIX_OPEN_DIRECTORY: '0' });
    expect(logouts()).toBeGreaterThan(0);
  });
});

describe('readable events', () => {
  const send = async (eventType: string) => {
    const ann = await signInBare('ann@example.test');
    const ben = await signInBare('ben@example.test');
    const ids = await userIds(ann);
    return policy({
      action: 'send_event',
      eventType,
      userId: ids.get(ann.accountId),
      roomId: ROOM,
      roomKind: 'direct',
      members: [ann, ben].map((p) => ({ userId: ids.get(p.accountId), membership: 'join' })),
    });
  };

  it.each(['m.room.message', 'm.reaction'])(
    'are decided on in plaintext mode: %s',
    async (type) => {
      h = await createMessengerHarness({ env: PLAIN });
      expect((await send(type)).json()).toEqual({ allow: true });
    },
  );

  it.each(['m.room.message', 'm.reaction'])('are not a question otherwise: %s', async (type) => {
    h = await createMessengerHarness({ env: OPEN });
    expect((await send(type)).statusCode).toBe(400);
  });
});

describe('with the open directory off', () => {
  it('asks for a profile as before, and has no list', async () => {
    h = await createMessengerHarness();
    const ann = await signInBare('ann@example.test');
    expect((await h.requestSession(ann)).json().error.code).toBe('MESSENGER_AGE_BAND_REQUIRED');
    expect((await directory(ann)).statusCode).toBe(404);
  });

  it('hides the list while the messenger itself is off', async () => {
    h = await createMessengerHarness({ isEnabled: false, env: OPEN });
    const ann = await signInBare('ann@example.test');
    const res = await directory(ann);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('refuses a switch that is neither 0 nor 1', () => {
    expect(() => createMessengerHarness({ env: { DAYFLOW_MATRIX_OPEN_DIRECTORY: 'yes' } })).toThrow(
      'DAYFLOW_MATRIX_OPEN_DIRECTORY must be 0 or 1',
    );
  });
});

describe('the calls of the old messenger, with the open directory on', () => {
  // Chat's calls run on the same LiveKit, and these would remove everyone in them.
  it('are not there, also where calls are set up', async () => {
    h = await createMessengerHarness({
      env: {
        ...OPEN,
        DAYFLOW_CALLS_ENABLED: '1',
        DAYFLOW_LIVEKIT_URL: 'wss://rtc.example.test',
        DAYFLOW_LIVEKIT_INTERNAL_URL: 'http://127.0.0.1:7880',
        DAYFLOW_LIVEKIT_API_KEY: 'testapikey',
        DAYFLOW_LIVEKIT_API_SECRET: 'x'.repeat(48),
      },
    });
    const ann = await signInBare('ann@example.test');
    const res = await h.app.inject({
      method: 'GET',
      url: '/v1/messenger/calls',
      headers: { authorization: `Bearer ${ann.accessToken}` },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe('a Matrix room that carries a chat', () => {
  it('is for the people of that chat only', async () => {
    let members: string[] = [];
    h = await createMessengerHarness({
      env: { ...PLAIN, DAYFLOW_CHAT_TRANSPORT: 'matrix' },
      options: {
        chatStore: {
          matrixRoomMembers: async (room: string) => (room === ROOM ? members : null),
        } as never,
      },
    });
    const ann = await signInBare('ann@example.test');
    const ben = await signInBare('ben@example.test');
    const eve = await signInBare('eve@example.test');
    const ids = await userIds(ann);
    members = [ann.accountId, ben.accountId];
    const ask = async (body: object) => (await policy(body)).json().allow;
    const invite = (who: SignedIn, roomId: string) => ({
      action: 'invite',
      userId: ids.get(ann.accountId),
      targetUserId: ids.get(who.accountId),
      roomId,
    });
    const join = (who: SignedIn) => ({
      action: 'join_room',
      userId: ids.get(who.accountId),
      roomId: ROOM,
      invited: true,
    });
    expect(await ask(invite(ben, ROOM))).toBe(true);
    expect(await ask(invite(eve, ROOM))).toBe(false);
    expect(await ask(join(ben))).toBe(true);
    expect(await ask(join(eve))).toBe(false);
    // A room that carries no chat is as before.
    expect(await ask(invite(eve, '!other:localhost'))).toBe(true);
  });
});

describe('a chat’s Matrix room after chat went back to the relay', () => {
  it('takes nothing more', async () => {
    h = await createMessengerHarness({
      env: PLAIN,
      options: { chatStore: { matrixRoomMembers: async () => [] } as never },
    });
    const ann = await signInBare('ann@example.test');
    const ids = await userIds(ann);
    const res = await policy({
      action: 'join_room',
      userId: ids.get(ann.accountId),
      roomId: ROOM,
      invited: true,
    });
    expect(res.json().allow).toBe(false);
  });
});

import { jwtVerify } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CALL_LIMIT, UNCONFIRMED_GRACE_MS } from './calls.js';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

const SECRET = 's'.repeat(43);
const CALLS_ON = {
  DAYFLOW_CALLS_ENABLED: '1',
  DAYFLOW_LIVEKIT_URL: 'ws://127.0.0.1:7880',
  DAYFLOW_LIVEKIT_INTERNAL_URL: 'http://127.0.0.1:7880',
  DAYFLOW_LIVEKIT_API_KEY: 'testapikey',
  DAYFLOW_LIVEKIT_API_SECRET: SECRET,
};

/** LiveKit as far as the relay asks it. */
function createFakeLiveKit() {
  const rooms = new Map<string, Set<string>>();
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const method = String(input).split('/').at(-1);
    const { room, identity } = JSON.parse(String(init?.body)) as Record<string, string>;
    const token = String(new Headers(init?.headers).get('authorization')).slice(7);
    await jwtVerify(token, new TextEncoder().encode(SECRET), { issuer: 'testapikey' });
    if (method === 'ListRooms') {
      return Response.json({ rooms: [...rooms.keys()].map((name) => ({ name })) });
    }
    const present = rooms.get(room ?? '') ?? new Set<string>();
    if (method === 'ListParticipants') {
      return Response.json({ participants: [...present].map((id) => ({ identity: id })) });
    }
    present.delete(identity ?? '');
    return Response.json({});
  };
  return {
    fetch,
    of: (room: string): readonly string[] => [...(rooms.get(room) ?? [])],
    enter: (room: string, identity: string) =>
      rooms.set(room, (rooms.get(room) ?? new Set()).add(identity)),
  };
}

let h: MessengerHarness;
let livekit: ReturnType<typeof createFakeLiveKit>;
let skew = 0;
afterEach(async () => {
  skew = 0;
  await h.app.close();
});

async function start(env: Record<string, string> = CALLS_ON): Promise<void> {
  livekit = createFakeLiveKit();
  h = await createMessengerHarness({ env, options: { livekitFetch: livekit.fetch } });
}

const member = async (name: string) => {
  const who = await h.signIn(`${name.toLowerCase()}@example.test`, { messagingName: name });
  const session = await h.openSession(who);
  return { ...who, userId: session.userId, matrixDeviceId: session.deviceId };
};
type Member = Awaited<ReturnType<typeof member>>;

const send = (
  who: SignedIn | null,
  method: 'GET' | 'POST' | 'DELETE',
  url: string,
  payload?: object,
) =>
  h.app.inject({
    method,
    url: `/v1/messenger/${url}`,
    ...(who ? { headers: { authorization: `Bearer ${who.accessToken}` } } : {}),
    ...(payload ? { payload } : {}),
  });
const askToken = (who: Member, roomId: string, matrixDeviceId = who.matrixDeviceId) =>
  send(who, 'POST', 'calls/token', { roomId, matrixDeviceId });

/** Two contacts, made as people make them. */
async function connect(from: Member, to: Member): Promise<string> {
  const invite = await send(from, 'POST', 'invites', { kind: 'link' });
  const redeemed = await send(to, 'POST', 'invites/redeem', { token: invite.json().token });
  const id = redeemed.json().contactId as string;
  expect((await send(from, 'POST', `contacts/${id}/accept`)).statusCode).toBe(200);
  return id;
}
const chatOf = (kind: 'direct' | 'group', ...people: Member[]): string =>
  h.fake.addRoom({ kind, members: Object.fromEntries(people.map((p) => [p.userId, 'join'])) });

async function joined(who: Member, roomId: string): Promise<string> {
  const res = await askToken(who, roomId);
  expect(res.statusCode).toBe(200);
  livekit.enter(roomId, res.json().identity);
  return res.json().identity;
}
/** A round of the check: any change to blocks or contacts starts one. */
const sweep = async (who: Member): Promise<void> => {
  await send(who, 'POST', 'blocks', { contactId: 'none' });
  await new Promise((resolve) => setTimeout(resolve, 100));
};

describe('who gets into a call', () => {
  it('lets members in, with a token for one room, without data', async () => {
    await start();
    const [ann, ben] = [await member('Ann'), await member('Ben')];
    await connect(ann, ben);
    const roomId = chatOf('direct', ann, ben);
    const res = await askToken(ann, roomId);
    expect(res.statusCode).toBe(200);
    const { payload } = await jwtVerify(res.json().token, new TextEncoder().encode(SECRET));
    expect(payload.sub).toBe(`${ann.userId}|${ann.matrixDeviceId}`);
    expect(payload['video']).toMatchObject({ room: roomId, roomJoin: true, canPublishData: false });
    expect((payload.exp ?? 0) - (payload.nbf ?? 0)).toBeLessThanOrEqual(60);
  });

  it('refuses everyone else in one way', async () => {
    await start();
    const [ann, ben, eve] = [await member('Ann'), await member('Ben'), await member('Eve')];
    await connect(ann, ben);
    const direct = chatOf('direct', ann, ben);
    const answers = [
      await askToken(eve, direct),
      await askToken(ann, chatOf('direct', ann, eve)),
      await askToken(ann, '!nowhere:localhost'),
      // Another person's Matrix device.
      await askToken(ann, direct, ben.matrixDeviceId),
    ];
    for (const res of answers) expect([res.statusCode, res.body]).toEqual([404, answers[0]?.body]);
    expect((await askToken(ann, 'nonsense')).statusCode).toBe(400);
    expect((await send(null, 'POST', 'calls/token', {})).statusCode).toBe(401);
  });

  it('refuses when Synapse gives no answer', async () => {
    await start();
    const [ann, ben] = [await member('Ann'), await member('Ben')];
    await connect(ann, ben);
    const roomId = chatOf('direct', ann, ben);
    h.fake.setMode('down');
    expect((await askToken(ann, roomId)).statusCode).toBe(503);
  });

  it(`holds ${CALL_LIMIT} at most`, async () => {
    await start();
    const [ann, ben] = [await member('Ann'), await member('Ben')];
    await connect(ann, ben);
    const roomId = chatOf('direct', ann, ben);
    for (let i = 0; i < CALL_LIMIT; i += 1) livekit.enter(roomId, `other${i}`);
    expect((await askToken(ann, roomId)).statusCode).toBe(409);
  });

  it('has no calls while they are off', async () => {
    await start({});
    const ann = await member('Ann');
    expect((await send(ann, 'GET', 'calls')).statusCode).toBe(404);
    expect((await askToken(ann, '!a:localhost')).statusCode).toBe(404);
  });
});

describe('who stays in a call', () => {
  const pair = async () => {
    await start();
    const [ann, ben] = [await member('Ann'), await member('Ben')];
    const contactId = await connect(ann, ben);
    const roomId = chatOf('direct', ann, ben);
    const identities = [await joined(ann, roomId), await joined(ben, roomId)];
    return { ann, ben, contactId, roomId, identities };
  };

  it('keeps those who may be there', async () => {
    const { ann, roomId, identities } = await pair();
    await sweep(ann);
    expect(livekit.of(roomId)).toEqual(identities);
  });

  it('takes both out of a call of two at a block, and lets neither back', async () => {
    const { ann, ben, contactId, roomId } = await pair();
    expect((await send(ann, 'POST', 'blocks', { contactId })).statusCode).toBeLessThan(300);
    // The sweep that the block starts is not waited for by its answer.
    await vi.waitFor(() => expect(livekit.of(roomId)).toEqual([]));
    for (const who of [ann, ben]) expect((await askToken(who, roomId)).statusCode).toBe(404);
  });

  it('takes out whoever it never gave a token', async () => {
    const { ann, roomId, identities } = await pair();
    livekit.enter(roomId, `@u${'0'.repeat(32)}:localhost|${'0'.repeat(32)}`);
    livekit.enter(roomId, 'nonsense');
    await sweep(ann);
    expect(livekit.of(roomId)).toEqual(identities);
  });

  it('takes out whoever signed out', async () => {
    const { ann, ben, roomId, identities } = await pair();
    await send(ben, 'DELETE', 'session');
    await sweep(ann);
    expect(livekit.of(roomId)).toEqual([identities[0]]);
  });

  it('takes people out once nothing can be asked for too long', async () => {
    const { ann, roomId, identities } = await pair();
    const realNow = Date.now;
    h.fake.setMode('down');
    try {
      Date.now = () => realNow() + skew;
      await sweep(ann);
      expect(livekit.of(roomId)).toEqual(identities);
      skew = UNCONFIRMED_GRACE_MS + 1000;
      await sweep(ann);
      expect(livekit.of(roomId)).toEqual([]);
    } finally {
      Date.now = realNow;
    }
  });
});

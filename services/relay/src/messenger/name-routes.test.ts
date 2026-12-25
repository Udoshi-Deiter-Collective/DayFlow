import { Writable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMessengerHarness, type MessengerHarness, type SignedIn } from './test-harness.js';

let h: MessengerHarness;
afterEach(() => h.app.close());

const ask = (who: SignedIn | null, payload: unknown) =>
  h.app.inject({
    method: 'POST',
    url: '/v1/messenger/names',
    ...(who ? { headers: { authorization: `Bearer ${who.accessToken}` } } : {}),
    payload: payload as object,
  });
const member = async (name: string) => {
  const who = await h.signIn(`${name.toLowerCase()}@example.test`, { messagingName: name });
  return { ...who, name, userId: (await h.openSession(who)).userId };
};
const byId = (a: { userId: string }, b: { userId: string }) => (a.userId < b.userId ? -1 : 1);
const listOf = (...people: readonly { readonly userId: string; readonly name: string }[]) => ({
  people: people.map(({ userId, name }) => ({ userId, displayName: name })).sort(byId),
});

describe('names in a group', () => {
  it('go to those who have joined, about those who have joined', async () => {
    h = await createMessengerHarness();
    const [ann, ben, cem] = [await member('Ann'), await member('Ben'), await member('Cem')];
    const roomId = h.fake.addRoom({
      kind: 'group',
      members: { [ann.userId]: 'join', [ben.userId]: 'join', [cem.userId]: 'invite' },
    });
    for (const who of [ann, ben]) {
      const res = await ask(who, { roomId });
      expect([res.statusCode, res.json()]).toEqual([200, listOf(ann, ben)]);
      expect(res.headers['cache-control']).toBe('no-store');
    }
  });

  it('are refused in one way, whatever the reason', async () => {
    h = await createMessengerHarness();
    const [ann, ben] = [await member('Ann'), await member('Ben')];
    const members = { [ben.userId]: 'join' };
    const noProfile = await h.signIn('none@example.test', { ageBand: null });
    const group = h.fake.addRoom({ kind: 'group', members });
    const answers = [
      await ask(ann, { roomId: group }),
      await ask(noProfile, { roomId: group }),
      ...(await Promise.all(
        [
          h.fake.addRoom({ kind: 'group', members: { ...members, [ann.userId]: 'invite' } }),
          h.fake.addRoom({ kind: 'group', members: { ...members, [ann.userId]: 'leave' } }),
          h.fake.addRoom({ kind: 'direct', members: { ...members, [ann.userId]: 'join' } }),
          h.fake.addRoom({ kind: undefined, members: { ...members, [ann.userId]: 'join' } }),
          '!nowhere:localhost',
          'nonsense',
          '',
          `!${'x'.repeat(300)}`,
          '!\u0000',
        ].map((roomId) => ask(ann, { roomId })),
      )),
    ];
    for (const res of answers) {
      expect([res.statusCode, res.body]).toEqual([404, answers[0]?.body]);
    }
    for (const body of [{}, { roomId: 1 }, { roomId: group, userIds: [ben.userId] }]) {
      expect((await ask(ann, body)).statusCode).toBe(400);
    }
    expect((await ask(null, { roomId: group })).statusCode).toBe(401);
  });

  it('stay the same after a block, a suspension and a review, but not after a deletion', async () => {
    h = await createMessengerHarness();
    const [ann, ben, cem, dan] = [
      await member('Ann'),
      await member('Ben'),
      await member('Cem'),
      await member('Dan'),
    ];
    const members = Object.fromEntries([ann, ben, cem, dan].map((p) => [p.userId, 'join']));
    const roomId = h.fake.addRoom({ kind: 'group', members });
    const before = [(await ask(ann, { roomId })).body, (await ask(ben, { roomId })).body];
    expect(before[0]).toBe(JSON.stringify(listOf(ann, ben, cem, dan)));
    // In the store, because the route would start the job that takes Ann out of the room.
    await h.safety.block(ann.accountId, { localpart: ben.userId.slice(1).split(':')[0] ?? '' });
    await h.adminRepo.updateAccount(cem.accountId, { suspend: true });
    await h.safety.requireReview(dan.accountId);
    const after = [(await ask(ann, { roomId })).body, (await ask(ben, { roomId })).body];
    expect(after).toEqual(before);
    await h.adminRepo.manageAccountDeletion(cem.accountId, 'purge');
    expect((await ask(ben, { roomId })).json()).toEqual(listOf(ann, ben, dan));
  });

  it('are 503 while Synapse does not answer', async () => {
    h = await createMessengerHarness();
    const ann = await member('Ann');
    const roomId = h.fake.addRoom({ kind: 'group', members: { [ann.userId]: 'join' } });
    for (const mode of ['down', 'echo_error', 'rate_limited'] as const) {
      h.fake.setMode(mode);
      const res = await ask(ann, { roomId });
      expect([res.statusCode, res.json().error.code]).toEqual([503, 'MESSENGER_UNAVAILABLE']);
    }
  });

  it('are asked for unrecorded, 60 times a minute', async () => {
    const lines: string[] = [];
    h = await createMessengerHarness({
      env: { LOG_LEVEL: 'trace' },
      options: {
        logDestination: new Writable({
          write(chunk, _encoding, done) {
            lines.push(String(chunk));
            done();
          },
        }),
      },
    });
    const ann = await member('Ann');
    const roomId = h.fake.addRoom({ kind: 'group', members: { [ann.userId]: 'join' } });
    const statuses: number[] = [];
    for (let i = 0; i < 61; i += 1) statuses.push((await ask(ann, { roomId })).statusCode);
    expect(statuses).toEqual([...Array(60).fill(200), 429]);
    await vi.waitFor(() => expect(lines.join('')).toContain('/v1/messenger/session'));
    expect(lines.join('')).not.toContain('messenger/names');
    expect(lines.join('')).not.toContain(roomId);
  });
});

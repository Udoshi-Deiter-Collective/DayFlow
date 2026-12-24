import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SAFETY, type MessengerConfig } from './config.js';
import { createFakeMatrix, type FakeMatrix } from './fake-matrix.js';
import { newMatrixIdentifiers } from './identifiers.js';
import { createMatrixClient, type MatrixFetch, type RoomOverview } from './matrix-client.js';
import { planCleanup, runCleanup } from './room-cleanup.js';
import type { RoomJob } from './safety-store.js';

const { privateKey } = generateKeyPairSync('ed25519');
const config: MessengerConfig = {
  serverName: 'matrix.example.test',
  publicUrl: 'https://matrix.example.test',
  internalUrl: 'http://synapse:8008',
  jwtPrivateKey: privateKey,
  policySecret: 'unused',
  safety: DEFAULT_SAFETY,
};
const { serverName } = config;
const actor = newMatrixIdentifiers();
const otherLocalpart = newMatrixIdentifiers().localpart;
const me = `@${actor.localpart}:${serverName}`;
const other = `@${otherLocalpart}:${serverName}`;
const stranger = `@${newMatrixIdentifiers().localpart}:${serverName}`;

const removal: RoomJob = {
  id: '1',
  version: '1',
  attempts: 1,
  actorLocalpart: actor.localpart,
  otherLocalpart,
  matrixDeviceId: actor.matrixDeviceId,
  isBlocked: false,
  isContact: false,
  isUnignore: false,
};
const block = { ...removal, isBlocked: true };
const unblock = { ...removal, isUnignore: true };
const done = { ok: true, value: null };

describe('planCleanup', () => {
  const room = (roomId: string, kind: 'direct' | 'group' | null, membership: string) => ({
    roomId,
    kind,
    members: [
      { userId: me, membership: 'join' },
      { userId: other, membership },
    ],
  });
  const overview: RoomOverview = {
    joined: [
      room('direct-joined', 'direct', 'join'),
      room('direct-invited', 'direct', 'invite'),
      room('direct-gone', 'direct', 'leave'),
      room('group', 'group', 'join'),
      room('no-kind', null, 'join'),
      {
        roomId: 'direct-stranger',
        kind: 'direct',
        members: [{ userId: stranger, membership: 'join' }],
      },
    ],
    invited: [
      { roomId: 'their-direct', kind: 'direct', inviterId: other },
      { roomId: 'their-group', kind: 'group', inviterId: other },
      { roomId: 'their-odd-room', kind: null, inviterId: other },
      { roomId: 'strangers', kind: 'direct', inviterId: stranger },
      { roomId: 'unknown-inviter', kind: 'direct', inviterId: null },
    ],
  };
  const plan = (job: RoomJob) => planCleanup(job, overview, serverName);

  it.each([
    ['a block', block],
    ['a removal', removal],
    ['an unblock', unblock],
  ])('%s leaves their direct rooms and rejects their invitations, nothing else', (_name, job) => {
    expect(plan(job).leave).toEqual([
      'direct-joined',
      'direct-invited',
      'their-direct',
      'their-group',
      'their-odd-room',
    ]);
  });

  it('leaves nothing when they agreed to be in contact again', () => {
    expect(plan({ ...unblock, isContact: true })).toEqual({ leave: [], ignore: 'remove' });
  });

  it('does not take the same name on another server for the other person', () => {
    expect(planCleanup(removal, overview, 'elsewhere.test').leave).toEqual([]);
  });

  it.each([
    [true, false, 'add'],
    [true, true, 'add'], // unblocked and blocked again (D-51)
    [false, true, 'remove'],
    [false, false, 'keep'],
  ] as const)('blocked %s and unignore %s: %s', (isBlocked, isUnignore, ignore) => {
    expect(plan({ ...removal, isBlocked, isUnignore }).ignore).toBe(ignore);
  });
});

describe('runCleanup', () => {
  let fake: FakeMatrix;
  beforeEach(() => {
    fake = createFakeMatrix({ serverName, publicKey: createPublicKey(privateKey) });
  });
  const run = (job: RoomJob, fetch: MatrixFetch = fake.fetch) =>
    runCleanup(createMatrixClient({ config, fetch, now: Date.now }), job, serverName);
  const direct = () => fake.addRoom({ kind: 'direct', members: { [me]: 'join', [other]: 'join' } });
  const group = () => fake.addRoom({ kind: 'group', members: { [me]: 'join', [other]: 'join' } });
  const invitation = () =>
    fake.addRoom({
      kind: 'direct',
      members: { [other]: 'join', [me]: 'invite' },
      inviterId: other,
    });
  const steps = () =>
    fake.requests.map(({ method, url }) => {
      const parts = new URL(url).pathname.split('/');
      return `${method} ${parts.at(-1)}`;
    });
  /** Answers instead of Synapse where `match` says so, `times` times. */
  const failing =
    (match: (url: string) => boolean, status: number, times = Number.POSITIVE_INFINITY) =>
    async (...[input, init]: Parameters<MatrixFetch>): Promise<Response> => {
      if (times > 0 && match(String(input))) {
        times -= 1;
        return new Response(JSON.stringify({ errcode: 'M_UNKNOWN' }), { status });
      }
      return fake.fetch(input, init);
    };

  it('a block leaves the direct room, rejects the invitation and then ignores', async () => {
    const [room, open, shared] = [direct(), invitation(), group()];
    expect(await run(block)).toEqual(done);
    expect(fake.membershipOf(room, me)).toBe('leave');
    expect(fake.membershipOf(room, other)).toBe('join');
    expect(fake.membershipOf(open, me)).toBe('leave');
    expect(fake.membershipOf(shared, me)).toBe('join');
    expect(fake.ignoreListOf(me)).toEqual({ ignored_users: { [other]: {} } });
    expect(steps()).toEqual([
      'POST login',
      'GET sync',
      'POST leave',
      'POST leave',
      'GET m.ignored_user_list',
      'PUT m.ignored_user_list',
      'POST logout',
    ]);
    expect(fake.openDevices()).toEqual([]);
  });

  it('keeps every other entry and field of the list, on block and on unblock', async () => {
    const before = { ignored_users: { [stranger]: { since: 1 } }, 'x.note': ['kept'] };
    fake.setIgnoreList(me, before);
    await run(block);
    expect(fake.ignoreListOf(me)).toEqual({
      ...before,
      ignored_users: { [stranger]: { since: 1 }, [other]: {} },
    });
    await run(unblock);
    expect(fake.ignoreListOf(me)).toEqual(before);
  });

  it('replaces a list that is no list', async () => {
    for (const ignored_users of [null, 'all', ['x']]) {
      fake.setIgnoreList(me, { ignored_users, 'x.note': 1 });
      expect(await run(block)).toEqual(done);
      expect(fake.ignoreListOf(me)).toEqual({ ignored_users: { [other]: {} }, 'x.note': 1 });
    }
  });

  it('writes nothing when nothing changes', async () => {
    await run(unblock); // no list at all
    fake.setIgnoreList(me, { ignored_users: { [other]: { mine: true } } });
    await run(block);
    expect(steps()).not.toContain('PUT m.ignored_user_list');
    expect(fake.ignoreListOf(me)).toEqual({ ignored_users: { [other]: { mine: true } } });
  });

  it('a removal does not touch the list', async () => {
    const room = direct();
    expect(await run(removal)).toEqual(done);
    expect(fake.membershipOf(room, me)).toBe('leave');
    expect(steps()).not.toContain('GET m.ignored_user_list');
  });

  it.each([403, 404])('counts a room that answers %i as done if it is left by now', async (n) => {
    const room = direct();
    const fetch: MatrixFetch = async (input, init) => {
      const res = await fake.fetch(input, init); // someone else was faster
      return String(input).endsWith('/leave')
        ? new Response(JSON.stringify({ errcode: 'M_FORBIDDEN' }), { status: n })
        : res;
    };
    expect(await run(block, fetch)).toEqual(done);
    expect(fake.membershipOf(room, me)).toBe('leave');
    expect(fake.ignoreListOf(me)).not.toBeNull();
  });

  it.each([403, 404, 429, 500])('fails if a room answers %i and is still there', async (status) => {
    const [stuck, open] = [direct(), invitation()];
    const result = await run(
      block,
      failing((url) => url.endsWith(`${encodeURIComponent(stuck)}/leave`), status),
    );
    expect(result).toMatchObject({ ok: false, status });
    // The others are not held up. The list waits, because it would hide open invitations.
    expect(fake.membershipOf(open, me)).toBe('leave');
    expect(fake.ignoreListOf(me)).toBeNull();
    expect(fake.openDevices()).toEqual([]);
  });

  it('still finds an invitation on the attempt after a failed one', async () => {
    const open = invitation();
    const fetch = failing((url) => url.endsWith('/leave'), 500, 1);
    expect(await run(block, fetch)).toMatchObject({ ok: false });
    expect(await run(block, fetch)).toEqual(done);
    expect(fake.membershipOf(open, me)).toBe('leave');
  });

  it.each(['/sync', 'm.ignored_user_list'])('fails if %s fails, and signs out', async (part) => {
    direct();
    const result = await run(
      block,
      failing((url) => url.includes(`${part}?`) || url.endsWith(part), 500),
    );
    expect(result).toEqual({
      ok: false,
      reason: 'unavailable',
      status: 500,
      errcode: 'M_UNKNOWN',
      retryAfterMs: null,
    });
    expect(fake.openDevices()).toEqual([]);
  });
});

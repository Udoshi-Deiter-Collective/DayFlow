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
  failures: 0,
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
  const group = (roomId: string, ...members: readonly (readonly [string, string])[]) => ({
    roomId,
    kind: 'group' as const,
    members: [[me, 'join'] as const, ...members].map(([userId, membership]) => ({
      userId,
      membership,
    })),
  });
  const overview: RoomOverview = {
    joined: [
      room('direct-joined', 'direct', 'join'),
      room('direct-invited', 'direct', 'invite'),
      room('direct-gone', 'direct', 'leave'),
      room('two-joined', 'group', 'join'),
      room('two-invited', 'group', 'invite'),
      room('two-gone', 'group', 'leave'),
      group('three', [other, 'join'], [stranger, 'join']),
      group('two-and-one-who-left', [other, 'join'], [stranger, 'leave']),
      group('two-and-one-invited', [other, 'join'], [stranger, 'invite']),
      group('without-them', [stranger, 'join']),
      group('invited-by-me', [other, 'invite'], [stranger, 'invite']),
      group('invited-to-us', [other, 'invite'], [stranger, 'join']),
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
  const plan = (job: RoomJob) => planCleanup(job, overview, serverName, new Set());

  it.each([
    ['a block', block],
    ['a removal', removal],
    ['an unblock', unblock],
  ])(
    '%s leaves the rooms of these two and rejects their invitations, nothing else',
    (_name, job) => {
      expect(plan(job).leave).toEqual([
        'direct-joined',
        'direct-invited',
        'two-joined',
        'two-invited',
        'two-and-one-who-left',
        'two-and-one-invited',
        'their-direct',
        'their-group',
        'their-odd-room',
      ]);
    },
  );

  it('does not count deleted accounts as people (D-56)', () => {
    const { localpart } = newMatrixIdentifiers();
    const gone = `@${localpart}:${serverName}`;
    const rooms: RoomOverview = {
      joined: [
        group('two', [other, 'join'], [gone, 'join']),
        group('three', [other, 'join'], [gone, 'join'], [stranger, 'join']),
        group('one', [gone, 'join']),
      ],
      invited: [],
    };
    const leave = (deleted: readonly string[]) =>
      planCleanup(removal, rooms, serverName, new Set(deleted)).leave;
    expect(leave([localpart])).toEqual(['two']);
    expect(leave([])).toEqual([]);
  });

  it('leaves nothing when they agreed to be in contact again', () => {
    expect(plan({ ...unblock, isContact: true })).toEqual({ leave: [], ignore: 'remove' });
  });

  it('does not take the same name on another server for the other person', () => {
    expect(planCleanup(removal, overview, 'elsewhere.test', new Set()).leave).toEqual([]);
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
  let gone: ReadonlySet<string>;
  let asked: (readonly string[])[];
  let isStoreDown: boolean;
  beforeEach(() => {
    gone = new Set();
    asked = [];
    isStoreDown = false;
    fake = createFakeMatrix({ serverName, publicKey: createPublicKey(privateKey) });
  });
  const run = (job: RoomJob, fetch: MatrixFetch = fake.fetch) =>
    runCleanup(createMatrixClient({ config, fetch, now: Date.now }), job, serverName, facts);
  /** Asked about these names, the store says who has no account any more. */
  const facts = {
    policyFacts: async (names: readonly string[]) => {
      asked.push(names);
      if (isStoreDown) throw new Error('no database');
      return {
        people: [],
        contacts: [],
        blocks: [],
        leaving: [],
        deleted: names.filter((n) => gone.has(n)),
      };
    },
  };
  const direct = () => fake.addRoom({ kind: 'direct', members: { [me]: 'join', [other]: 'join' } });
  const group = (...more: readonly string[]) =>
    fake.addRoom({
      kind: 'group',
      members: {
        [me]: 'join',
        [other]: 'join',
        ...Object.fromEntries(more.map((userId) => [userId, 'join'])),
      },
    });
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
    const [room, open, shared] = [direct(), invitation(), group(stranger)];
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

  it.each([
    ['a block', block],
    ['a removal', removal],
  ])('%s leaves a group of these two, also beside a deleted account', async (_name, job) => {
    const { localpart } = newMatrixIdentifiers();
    gone = new Set([localpart]);
    const [two, three, emptied] = [group(), group(stranger), group(`@${localpart}:${serverName}`)];
    expect(await run(job)).toEqual(done);
    expect([two, three, emptied].map((id) => fake.membershipOf(id, me))).toEqual([
      ...['leave', 'join', 'leave'],
    ]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).not.toContain(actor.localpart);
  });

  it('asks the store only about groups with others in them', async () => {
    direct();
    group();
    expect(await run(removal)).toEqual(done);
    expect(asked).toEqual([]);
  });

  it('fails when the store cannot say who is deleted, and signs out', async () => {
    const [shared, room] = [group(stranger), direct()];
    isStoreDown = true;
    expect(await run(block)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(fake.membershipOf(shared, me)).toBe('join');
    expect(fake.openDevices()).toEqual([]);
    isStoreDown = false;
    expect(await run(block)).toEqual(done);
    expect(fake.membershipOf(room, me)).toBe('leave');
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

import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SAFETY, type MessengerConfig } from './config.js';
import { createFakeMatrix, type FakeMatrix } from './fake-matrix.js';
import { newMatrixIdentifiers } from './identifiers.js';
import {
  createMatrixClient,
  type MatrixFetch,
  type Membership,
  type SharedRoom,
} from './matrix-client.js';
import type { AgeBand } from './pair-rules.js';
import type { PolicyFacts } from './policy.js';
import { roomsToLeave, runCleanup } from './room-cleanup.js';
import type { RoomJob } from './safety-store.js';

const { privateKey } = generateKeyPairSync('ed25519');
const config: MessengerConfig = {
  serverName: 'matrix.example.test',
  publicUrl: 'https://matrix.example.test',
  internalUrl: 'http://synapse:8008',
  jwtPrivateKey: privateKey,
  policySecret: 'unused',
  safety: DEFAULT_SAFETY,
  accounts: null,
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

const factsAbout = (
  names: readonly string[],
  gone: ReadonlySet<string> = new Set(),
  bands: Readonly<Record<string, AgeBand>> = {},
): PolicyFacts => ({
  people: names
    .filter((name) => !gone.has(name))
    .map((localpart) => ({ localpart, band: bands[localpart] ?? '18+', isActive: true })),
  contacts: [],
  blocks: [],
  leaving: [],
  deleted: names.filter((name) => gone.has(name)),
});

describe('roomsToLeave', () => {
  const gone = newMatrixIdentifiers().localpart;
  const goneId = `@${gone}:${serverName}`;
  type Members = Readonly<Record<string, Membership>>;
  /** Named by what is in it. The person who acts has joined, unless it says that they are invited. */
  const room = (
    roomId: string,
    kind: SharedRoom['kind'],
    others: Members,
    inviterId: string | null = null,
  ): SharedRoom => {
    const membership = inviterId === null ? 'join' : 'invite';
    const members = Object.entries({ [me]: membership, ...others } as Members);
    return {
      roomId,
      kind,
      membership,
      inviterId,
      members: members.map(([userId, state]) => ({ userId, membership: state })),
    };
  };
  /** Left by everyone who ended a contact. */
  const ofTwo = [
    room('direct', 'direct', { [other]: 'join' }),
    room('direct, offered to them', 'direct', { [other]: 'invite' }),
    room('group of two', 'group', { [other]: 'join' }),
    room('group, offered to them alone', 'group', { [other]: 'invite' }),
    room('group of two and one invited', 'group', { [other]: 'join', [stranger]: 'invite' }),
    room('group of two and a deleted account', 'group', { [other]: 'join', [goneId]: 'join' }),
    room('direct, from them', 'direct', { [other]: 'join' }, other),
    room('group, from them', 'group', { [other]: 'join', [stranger]: 'join' }, other),
    room('group, from them, who have left', 'group', { [stranger]: 'join' }, other),
  ];
  /** Left only if the two may not share a group. */
  const larger = [
    room('group of three', 'group', { [other]: 'join', [stranger]: 'join' }),
    room('without a kind', null, { [other]: 'join' }),
    room('from a third person', 'group', { [other]: 'join', [stranger]: 'join' }, stranger),
    room('offered to both', 'group', { [other]: 'invite', [stranger]: 'join' }, stranger),
  ];
  /** Never left: they are not in there, and are not let in. */
  const notYetShared = [
    room('offered to them too', 'group', { [other]: 'invite', [stranger]: 'join' }),
    room('offered to two', 'group', { [other]: 'invite', [stranger]: 'invite' }),
  ];
  const all = [...ofTwo, ...larger, ...notYetShared];
  const ids = (rooms: readonly SharedRoom[]) => rooms.map(({ roomId }) => roomId);
  const leave = (job: RoomJob, bands: Readonly<Record<string, AgeBand>> = {}, without = [gone]) =>
    roomsToLeave(
      job,
      all,
      serverName,
      factsAbout([actor.localpart, otherLocalpart, gone], new Set(without), bands),
    );

  it.each([
    ['a block', block],
    // It came before the block was carried out, or there is nothing left to leave.
    ['an unblock', unblock],
    ['a block, an unblock and a block', { ...block, isUnignore: true }],
  ])('%s leaves every shared room, whatever the ages (D-62)', (_name, job) => {
    for (const mine of ['13-15', '16-17', '18+'] as const) {
      for (const theirs of ['13-15', '16-17', '18+'] as const) {
        const bands = { [actor.localpart]: mine, [otherLocalpart]: theirs };
        expect(leave(job, bands)).toEqual(ids([...ofTwo, ...larger]));
      }
    }
  });

  it.each([
    ['18+', '18+', false],
    ['13-15', '16-17', false],
    ['18+', '16-17', true],
    ['13-15', '18+', true],
  ] as const)('a removal by %s of %s leaves larger groups: %s', (mine, theirs, isEvery) => {
    const bands = { [actor.localpart]: mine, [otherLocalpart]: theirs };
    expect(leave(removal, bands)).toEqual(ids(isEvery ? [...ofTwo, ...larger] : ofTwo));
  });

  it('a removal of someone whose account is deleted by now stays in larger groups', () => {
    expect(leave(removal, {}, [gone, otherLocalpart])).toEqual(ids(ofTwo));
  });

  it('counts an account that exists as a person (D-56)', () => {
    expect(leave(removal, {}, [])).not.toContain('group of two and a deleted account');
  });

  it('leaves nothing when they agreed to be in contact again', () => {
    for (const job of [removal, unblock]) expect(leave({ ...job, isContact: true })).toEqual([]);
    expect(leave({ ...block, isContact: true })).toEqual(leave(block)); // cannot be, and safe
  });

  it('does not take the same name on another server for the other person', () => {
    const facts = factsAbout([actor.localpart, otherLocalpart]);
    expect(roomsToLeave(block, all, 'elsewhere.test', facts)).toEqual([]);
  });
});

describe('runCleanup', () => {
  let fake: FakeMatrix;
  let gone: ReadonlySet<string>;
  let asked: (readonly string[])[];
  let bands: Readonly<Record<string, AgeBand>>;
  let isStoreDown: boolean;
  beforeEach(() => {
    gone = new Set();
    asked = [];
    bands = {};
    isStoreDown = false;
    fake = createFakeMatrix({ ...config, publicKey: createPublicKey(privateKey) });
  });
  const run = (job: RoomJob, fetch: MatrixFetch = fake.fetch) =>
    runCleanup(createMatrixClient({ config, fetch, now: Date.now }), job, serverName, facts);
  /** Asked about these names, the store says who has no account any more. */
  const facts = {
    policyFacts: async (names: readonly string[]) => {
      asked.push(names);
      if (isStoreDown) throw new Error('no database');
      return factsAbout(names, gone, bands);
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

  it('a block leaves every shared room, rejects the invitations and ignores', async () => {
    const [room, open, shared] = [direct(), invitation(), group(stranger)];
    const fromStranger = fake.addRoom({
      kind: 'group',
      members: { [stranger]: 'join', [other]: 'join', [me]: 'invite' },
      inviterId: stranger,
    });
    const apart = fake.addRoom({ kind: 'group', members: { [me]: 'join', [stranger]: 'join' } });
    expect(await run(block)).toEqual(done);
    for (const roomId of [room, open, shared, fromStranger]) {
      expect(fake.membershipOf(roomId, me)).toBe('leave');
      expect(fake.membershipOf(roomId, other)).toBe('join');
    }
    expect(fake.membershipOf(apart, me)).toBe('join');
    expect(fake.ignoreListOf(me)).toEqual({ ignored_users: { [other]: {} } });
    expect(steps().filter((step) => step === 'POST leave')).toHaveLength(4);
    expect(steps().at(0)).toBe('POST login');
    expect(steps().at(-1)).toBe('POST logout');
    expect(fake.openDevices()).toEqual([]);
  });

  // Synapse leaves such an invitation out of a sync, so an earlier version could not find it.
  it('rejects an invitation from someone who is on the list already', async () => {
    const open = invitation();
    fake.setIgnoreList(me, { ignored_users: { [other]: {} } });
    expect(await run(removal)).toEqual(done);
    expect(fake.membershipOf(open, me)).toBe('leave');
  });

  it.each([
    ['two adults', {}, 'join'],
    ['an adult and a minor', { [otherLocalpart]: '13-15' }, 'leave'],
  ] as const)('a removal between %s: the larger group', async (_name, ages, membership) => {
    const { localpart } = newMatrixIdentifiers();
    gone = new Set([localpart]);
    bands = ages;
    const [two, three, emptied] = [group(), group(stranger), group(`@${localpart}:${serverName}`)];
    expect(await run(removal)).toEqual(done);
    expect([two, three, emptied].map((id) => fake.membershipOf(id, me))).toEqual([
      ...['leave', membership, 'leave'],
    ]);
    expect(asked).toHaveLength(1);
  });

  it('fails when the store cannot say who is deleted, and signs out', async () => {
    const [shared, room] = [group(stranger), direct()];
    isStoreDown = true;
    expect(await run(block)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(fake.membershipOf(shared, me)).toBe('join');
    expect(fake.ignoreListOf(me)).not.toBeNull();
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
    // Neither the other rooms nor the list are held up.
    expect(fake.membershipOf(open, me)).toBe('leave');
    expect(fake.ignoreListOf(me)).toEqual({ ignored_users: { [other]: {} } });
    expect(fake.openDevices()).toEqual([]);
  });

  it('still finds an invitation on the attempt after a failed one', async () => {
    const open = invitation();
    const fetch = failing((url) => url.endsWith('/leave'), 500, 1);
    expect(await run(block, fetch)).toMatchObject({ ok: false });
    expect(await run(block, fetch)).toEqual(done);
    expect(fake.membershipOf(open, me)).toBe('leave');
  });

  it.each([
    ['shared_rooms', 'join', true],
    ['m.ignored_user_list', 'leave', false],
  ] as const)('fails if %s fails, does the rest, and signs out', async (part, me_, isListed) => {
    const room = direct();
    const result = await run(
      block,
      failing((url) => url.endsWith(part), 500),
    );
    expect(fake.membershipOf(room, me)).toBe(me_);
    expect(fake.ignoreListOf(me) !== null).toBe(isListed);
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

import { describe, expect, it } from 'vitest';
import { AGE_BANDS, type AgeBand, type ContactMethod, ruleTable } from './pair-rules.js';
import {
  decide,
  deviceTargets,
  GROUP_LIMIT,
  type Member,
  type PolicyFacts,
  type PolicyRequest,
  type RoomKind,
} from './policy.js';

const ON = ruleTable(true);
const OFF = ruleTable(false);

type Person = PolicyFacts['people'][number];
type Members = readonly Member[];
type World = {
  readonly people?: Readonly<Record<string, AgeBand | null>>;
  readonly inactive?: readonly string[];
  /** `a b` or `a b link`; by code unless the method is named. */
  readonly contacts?: readonly string[];
  /** `blocker blocked` */
  readonly blocks?: readonly string[];
  /** `who from`: the relay still has to take the first out of the rooms with the second. */
  readonly leaving?: readonly string[];
  readonly deleted?: readonly string[];
};

/** Adults a, b, c, d; minors m, n (13-15) and o (16-17). */
const PEOPLE: Readonly<Record<string, AgeBand>> = {
  a: '18+',
  b: '18+',
  c: '18+',
  d: '18+',
  m: '13-15',
  n: '13-15',
  o: '16-17',
};

const facts = ({
  people = {},
  inactive = [],
  contacts = [],
  blocks = [],
  leaving = [],
  deleted = [],
}: World): PolicyFacts => ({
  people: Object.entries({ ...PEOPLE, ...people }).map(
    ([localpart, band]): Person => ({
      localpart,
      band,
      isActive: band !== null && !inactive.includes(localpart),
    }),
  ),
  contacts: contacts.map((contact) => {
    const [a = '', b = '', method = 'code'] = contact.split(' ');
    return { a, b, method: method as ContactMethod };
  }),
  blocks: blocks.map((block) => {
    const [blocker = '', blocked = ''] = block.split(' ');
    return { blocker, blocked };
  }),
  leaving: leaving.map((pair) => {
    const [who = '', from = ''] = pair.split(' ');
    return { who, from };
  }),
  deleted,
});

const joined = (...names: readonly string[]): Members =>
  names.map((localpart) => ({ localpart, membership: 'join' }));
const invited = (...names: readonly string[]): Members =>
  names.map((localpart) => ({ localpart, membership: 'invite' }));
const crowd = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, i) => `x${i}`);
const adults = (names: readonly string[]): Readonly<Record<string, AgeBand>> =>
  Object.fromEntries(names.map((name) => [name, '18+' as const]));

const create = (
  roomKind: RoomKind,
  user: string,
  ...invitees: readonly string[]
): PolicyRequest => ({ action: 'create_room', user, roomKind, invitees });
const send = (roomKind: RoomKind, user: string, members: Members): PolicyRequest => ({
  action: 'send',
  user,
  roomKind,
  members,
});
const invite = (user: string, target: string): PolicyRequest => ({
  action: 'invite',
  user,
  target,
});
const memberInvite = (
  roomKind: RoomKind,
  user: string,
  target: string,
  members: Members,
): PolicyRequest => ({ action: 'member_invite', user, target, roomKind, members });
const memberJoin = (
  roomKind: RoomKind,
  user: string,
  inviter: string,
  members: Members,
): PolicyRequest => ({ action: 'member_join', user, inviter, roomKind, members });

const ab: World = { contacts: ['a b'] };

type Case = readonly [name: string, request: PolicyRequest, world: World, allowed: boolean];
const check = (cases: readonly Case[]): void => {
  it.each(cases)('%s', (_name, request, world, allowed) => {
    expect(decide(request, facts(world), ON)).toBe(allowed);
  });
};

describe('every pair of bands in a direct room', () => {
  // [sender, other, by link, by code] with minors on; then the same with minors off.
  const TABLE: readonly (readonly [AgeBand, AgeBand, boolean, boolean, boolean, boolean])[] = [
    ['13-15', '13-15', true, true, false, false],
    ['13-15', '16-17', true, true, false, false],
    ['13-15', '18+', false, true, false, false],
    ['16-17', '13-15', true, true, false, false],
    ['16-17', '16-17', true, true, false, false],
    ['16-17', '18+', false, true, false, false],
    ['18+', '13-15', false, true, false, false],
    ['18+', '16-17', false, true, false, false],
    ['18+', '18+', true, true, true, true],
  ];
  const request = send('direct', 'p', joined('p', 'q'));

  it('is in the table', () => {
    expect(new Set(TABLE.map(([p, q]) => `${p} ${q}`)).size).toBe(AGE_BANDS.length ** 2);
  });

  it.each(TABLE)('%s to %s', (p, q, linkOn, codeOn, linkOff, codeOff) => {
    const by = (method: ContactMethod) => facts({ people: { p, q }, contacts: [`p q ${method}`] });
    expect(decide(request, by('link'), ON)).toBe(linkOn);
    expect(decide(request, by('code'), ON)).toBe(codeOn);
    expect(decide(request, by('link'), OFF)).toBe(linkOff);
    expect(decide(request, by('code'), OFF)).toBe(codeOff);
    for (const rules of [ON, OFF]) {
      expect(decide(request, facts({ people: { p, q } }), rules)).toBe(false);
    }
  });
});

describe('create_room', () => {
  const many = crowd(50);
  const manyFriends: World = {
    people: adults(many),
    contacts: many.map((name) => `a ${name}`),
  };
  check([
    ['direct with a contact', create('direct', 'a', 'b'), ab, true],
    ['direct with a contact stored the other way round', create('direct', 'b', 'a'), ab, true],
    ['direct with a stranger', create('direct', 'a', 'b'), {}, false],
    ['direct with nobody', create('direct', 'a'), ab, false],
    [
      'direct with two contacts',
      create('direct', 'a', 'b', 'c'),
      { contacts: ['a b', 'a c'] },
      false,
    ],
    ['direct with oneself', create('direct', 'a', 'a'), { contacts: ['a a'] }, false],
    ['by an unknown person', create('group', 'ghost'), {}, false],
    ['by an inactive person', create('group', 'a'), { inactive: ['a'] }, false],
    ['by a person without a band', create('group', 'z'), { people: { z: null } }, false],
    ['with an unknown person', create('direct', 'a', 'ghost'), { contacts: ['a ghost'] }, false],
    ['with an inactive contact', create('direct', 'a', 'b'), { ...ab, inactive: ['b'] }, false],
    [
      'with a contact the user blocked',
      create('direct', 'a', 'b'),
      { ...ab, blocks: ['a b'] },
      false,
    ],
    [
      'with a contact who blocked the user',
      create('direct', 'a', 'b'),
      { ...ab, blocks: ['b a'] },
      false,
    ],
    ['group with nobody yet', create('group', 'a'), {}, true],
    ['group naming someone twice', create('group', 'a', 'b', 'b'), ab, false],
    ['group with one stranger', create('group', 'a', 'b', 'c'), ab, false],
    ['group of 50', create('group', 'a', ...many.slice(0, 49)), manyFriends, true],
    ['group of 51', create('group', 'a', ...many), manyFriends, false],
    [
      'group with two adults who do not know each other',
      create('group', 'a', 'b', 'c'),
      { contacts: ['a b', 'a c'] },
      true,
    ],
    [
      'group with two adults, one of whom blocked the other',
      create('group', 'a', 'b', 'c'),
      { contacts: ['a b', 'a c'], blocks: ['b c'] },
      false,
    ],
    [
      'group with an adult and a minor who are strangers',
      create('group', 'a', 'b', 'm'),
      { contacts: ['a b', 'a m'] },
      false,
    ],
    [
      'group with an adult and a minor who are contacts by code',
      create('group', 'a', 'b', 'm'),
      { contacts: ['a b', 'a m', 'b m'] },
      true,
    ],
    [
      'group with an adult and a minor who are contacts by link',
      create('group', 'a', 'b', 'm'),
      { contacts: ['a b', 'a m', 'b m link'] },
      false,
    ],
    [
      'group with two minors who do not know each other',
      create('group', 'a', 'm', 'n'),
      { contacts: ['a m', 'a n'] },
      true,
    ],
    [
      'group with two minors, one of whom blocked the other',
      create('group', 'a', 'm', 'n'),
      { contacts: ['a m', 'a n'], blocks: ['n m'] },
      false,
    ],
  ]);
});

describe('invite, the second check', () => {
  check([
    ['a contact', invite('a', 'b'), ab, true],
    ['a stranger', invite('a', 'c'), ab, false],
    ['an unknown person', invite('a', 'ghost'), { contacts: ['a ghost'] }, false],
    ['by an unknown person', invite('ghost', 'a'), { contacts: ['a ghost'] }, false],
    ['an inactive contact', invite('a', 'b'), { ...ab, inactive: ['b'] }, false],
    ['by an inactive contact', invite('a', 'b'), { ...ab, inactive: ['a'] }, false],
    ['someone the user blocked', invite('a', 'b'), { ...ab, blocks: ['a b'] }, false],
    ['someone who blocked the user', invite('a', 'b'), { ...ab, blocks: ['b a'] }, false],
    ['oneself', invite('a', 'a'), { contacts: ['a a'] }, false],
  ]);
});

describe('join_room, the second check', () => {
  const join = (user: string, isInvited: boolean): PolicyRequest => ({
    action: 'join_room',
    user,
    invited: isInvited,
  });
  check([
    ['with an invitation', join('a', true), {}, true],
    ['without an invitation', join('a', false), {}, false],
    ['by an unknown person', join('ghost', true), {}, false],
    ['by an inactive person', join('a', true), { inactive: ['a'] }, false],
  ]);

  it('needs the minors setting for a minor', () => {
    expect(decide(join('m', true), facts({}), ON)).toBe(true);
    expect(decide(join('m', true), facts({}), OFF)).toBe(false);
  });
});

describe('send in a direct room', () => {
  check([
    ['to a contact', send('direct', 'a', joined('a', 'b')), ab, true],
    [
      'to a contact who has not joined yet',
      send('direct', 'a', [...joined('a'), ...invited('b')]),
      ab,
      true,
    ],
    [
      'by someone who has not joined yet',
      send('direct', 'b', [...joined('a'), ...invited('b')]),
      ab,
      false,
    ],
    ['alone', send('direct', 'a', joined('a')), ab, false],
    [
      'with a third member',
      send('direct', 'a', joined('a', 'b', 'c')),
      { contacts: ['a b', 'a c'] },
      false,
    ],
    ['by someone who is not a member', send('direct', 'a', joined('b', 'c')), ab, false],
    [
      'with the same member twice',
      send('direct', 'a', joined('a', 'a')),
      { contacts: ['a a'] },
      false,
    ],
    ['after a removal', send('direct', 'a', joined('a', 'b')), {}, false],
    ['after blocking', send('direct', 'a', joined('a', 'b')), { ...ab, blocks: ['a b'] }, false],
    [
      'after being blocked',
      send('direct', 'a', joined('a', 'b')),
      { ...ab, blocks: ['b a'] },
      false,
    ],
    [
      'to an inactive person',
      send('direct', 'a', joined('a', 'b')),
      { ...ab, inactive: ['b'] },
      false,
    ],
    [
      'by an inactive person',
      send('direct', 'a', joined('a', 'b')),
      { ...ab, inactive: ['a'] },
      false,
    ],
    [
      'to an unknown person',
      send('direct', 'a', joined('a', 'ghost')),
      { contacts: ['a ghost'] },
      false,
    ],
  ]);
});

describe('send in a group', () => {
  const many = crowd(50);
  const big: World = { people: adults(many) };
  const am: World = { contacts: ['a m'] };
  check([
    [
      'among adults who do not know each other',
      send('group', 'a', joined('a', 'b', 'c')),
      {},
      true,
    ],
    ['alone', send('group', 'a', joined('a')), {}, true],
    ['by someone who is not a member', send('group', 'a', joined('b', 'c')), {}, false],
    [
      'by someone who has not joined yet',
      send('group', 'a', [...joined('b'), ...invited('a')]),
      {},
      false,
    ],
    ['by an inactive member', send('group', 'a', joined('a', 'b')), { inactive: ['a'] }, false],
    ['by an unknown member', send('group', 'ghost', joined('ghost', 'b')), {}, false],
    ['with the same member twice', send('group', 'a', joined('a', 'b', 'b')), {}, false],
    ['with 50 members', send('group', 'a', joined('a', ...many.slice(0, 49))), big, true],
    ['with 51 members', send('group', 'a', joined('a', ...many)), big, false],
    [
      'with a deleted account in it',
      send('group', 'a', joined('a', 'b', 'c', 'gone')),
      { deleted: ['gone'] },
      true,
    ],
    [
      'with a member the facts do not name',
      send('group', 'a', joined('a', 'b', 'ghost')),
      {},
      false,
    ],
    [
      'by a minor with a member the facts do not name, whom they blocked',
      send('group', 'm', joined('m', 'ghost')),
      { blocks: ['m ghost'] },
      false,
    ],
    [
      'with one deleted member and one the facts do not name',
      send('group', 'a', joined('a', 'gone', 'ghost')),
      { deleted: ['gone'] },
      false,
    ],
    [
      'by an adult with an unknown minor whom the facts also call deleted',
      send('group', 'b', joined('b', 'm')),
      { deleted: ['m'] },
      false,
    ],
    [
      'by a deleted account',
      send('group', 'gone', joined('gone', 'a')),
      { deleted: ['gone'] },
      false,
    ],
    [
      'with a suspended adult in it',
      send('group', 'a', joined('a', 'b', 'c')),
      { inactive: ['c'] },
      true,
    ],
    [
      'with a member whose band is not known',
      send('group', 'a', joined('a', 'b', 'z')),
      { people: { z: null } },
      false,
    ],
    [
      'by a minor with a member whose band is not known',
      send('group', 'm', joined('m', 'n', 'z')),
      { people: { z: null } },
      false,
    ],
    ['by an adult to a minor contact', send('group', 'a', joined('a', 'b', 'm')), am, true],
    ['by a minor to an adult contact', send('group', 'm', joined('a', 'm', 'n')), am, true],
    ['by an adult with an unknown minor', send('group', 'b', joined('a', 'b', 'm')), am, false],
    ['by a minor with an unknown adult', send('group', 'm', joined('a', 'b', 'm')), am, false],
    [
      'by an adult with an unknown minor who is only invited',
      send('group', 'b', [...joined('a', 'b', 'c'), ...invited('m')]),
      am,
      true,
    ],
    [
      'by an adult with a minor contact made by link',
      send('group', 'a', joined('a', 'b', 'm')),
      { contacts: ['a m link'] },
      false,
    ],
    [
      'by an adult with a suspended unknown minor',
      send('group', 'a', joined('a', 'b', 'm')),
      { inactive: ['m'] },
      false,
    ],
    ['by a minor with an unknown minor', send('group', 'm', joined('m', 'n', 'o')), {}, true],
    [
      'by a bystander while a minor and an adult are blocked',
      send('group', 'b', joined('a', 'b', 'm')),
      { contacts: ['b m'], blocks: ['m a'] },
      true,
    ],
  ]);

  it('is refused to adults who share the group with a minor while minors are off', () => {
    const request = send('group', 'a', joined('a', 'b', 'm'));
    const world = facts({ contacts: ['a m', 'b m'] });
    expect(decide(request, world, ON)).toBe(true);
    expect(decide(request, world, OFF)).toBe(false);
  });
});

/**
 * D-62: whoever ends it leaves, and until the relay has done that, the other is refused nothing. `p`
 * blocks `q`, or ends the contact with them, in a group with a third person.
 */
describe('send in a group that one of them is leaving (D-62)', () => {
  const bands = AGE_BANDS.flatMap((p) => AGE_BANDS.map((q) => [p, q] as const));
  const together = joined('p', 'q', 'c');
  const from = (user: string, world: World, people: Readonly<Record<string, AgeBand>>) =>
    // Contacts of the third person, so that only p and q matter.
    decide(
      send('group', user, together),
      facts({ ...world, contacts: ['p c', 'q c', ...(world.contacts ?? [])], people }),
      ON,
    );

  it.each(bands)('%s blocks %s: the other writes on, and the blocker does not', (p, q) => {
    const block: World = { blocks: ['p q'], leaving: ['p q'] };
    expect(from('q', block, { p, q })).toBe(true);
    expect(from('p', block, { p, q })).toBe(false);
    // Whoever blocks back is a blocker too.
    const both: World = { blocks: ['p q', 'q p'], leaving: ['p q', 'q p'] };
    expect(from('q', both, { p, q })).toBe(false);
    expect(from('p', both, { p, q })).toBe(false);
  });

  it.each(bands)('%s ends the contact with %s: the other writes on', (p, q) => {
    const isMixed = (p === '18+') !== (q === '18+');
    const removal: World = { leaving: ['p q'] };
    expect(from('q', removal, { p, q })).toBe(true);
    // Only an adult and a minor have to be contacts, so only then does the first one leave.
    expect(from('p', removal, { p, q })).toBe(!isMixed);
    expect(from('c', removal, { p, q })).toBe(true);
  });

  it.each(bands)('%s and %s without contact, and nobody leaves', (p, q) => {
    const isMixed = (p === '18+') !== (q === '18+');
    expect(from('p', {}, { p, q })).toBe(!isMixed);
    expect(from('q', {}, { p, q })).toBe(!isMixed);
  });

  check([
    [
      'the blocked person is only invited: the blocker writes',
      send('group', 'a', [...joined('a', 'c', 'd'), ...invited('b')]),
      { blocks: ['a b'] },
      true,
    ],
    [
      'the other leaves somebody else: an adult and an unknown minor',
      send('group', 'a', joined('a', 'c', 'm')),
      { leaving: ['m c', 'c a'] },
      false,
    ],
    [
      'a second minor stays, whom the adult does not know',
      send('group', 'a', joined('a', 'm', 'n')),
      { leaving: ['m a'] },
      false,
    ],
  ]);
});

describe('send in a group that holds only two people (D-56)', () => {
  const removed: World = {};
  const relations: readonly (readonly [string, World, boolean])[] = [
    ['contacts', ab, true],
    ['after a removal, or never contacts', removed, false],
    ['after the sender blocked', { blocks: ['a b'] }, false],
    ['after the other blocked', { blocks: ['b a'] }, false],
    ['after both blocked', { blocks: ['a b', 'b a'] }, false],
    ['contacts in the facts, but the sender blocked', { ...ab, blocks: ['a b'] }, false],
    ['contacts in the facts, but the other blocked', { ...ab, blocks: ['b a'] }, false],
    ['contacts, the other suspended', { ...ab, inactive: ['b'] }, false],
  ];
  const gone: World = { deleted: ['gone', 'gone2'] };
  /** Rooms with nobody else, whatever the state of the other memberships. Someone who left is not named. */
  const rooms: readonly (readonly [string, Members])[] = [
    ['both joined', joined('a', 'b')],
    ['the other only invited', [...joined('a'), ...invited('b')]],
    ['beside a deleted member', joined('a', 'b', 'gone')],
    ['beside a deleted person who is invited', [...joined('a', 'b'), ...invited('gone')]],
    ['invited, beside deleted members', [...joined('a', 'gone', 'gone2'), ...invited('b')]],
    ['beside an open invitation to a third', [...joined('a', 'b'), ...invited('c')]],
    ['beside many open invitations', [...joined('a', 'b'), ...invited('c', 'd', 'gone')]],
  ];
  check(
    rooms.flatMap(([room, members]) =>
      relations.map(
        ([relation, world, isAllowed]): Case => [
          `${relation}; ${room}`,
          send('group', 'a', members),
          { ...gone, ...world },
          isAllowed,
        ],
      ),
    ),
  );
  // As soon as a third has joined, only a block of the sender's own counts (D-62).
  check(
    relations.map(
      ([relation, world]): Case => [
        `${relation}; with a third who joined`,
        send('group', 'a', joined('a', 'b', 'c')),
        world,
        !(world.blocks ?? []).includes('a b'),
      ],
    ),
  );
  check([
    ['alone', send('group', 'a', joined('a')), {}, true],
    ['alone with a deleted member', send('group', 'a', joined('a', 'gone')), gone, true],
    [
      'alone, two strangers invited',
      send('group', 'a', [...joined('a'), ...invited('b', 'c')]),
      {},
      true,
    ],
    [
      'alone, one stranger invited',
      send('group', 'a', [...joined('a'), ...invited('b')]),
      {},
      false,
    ],
    [
      'contacts beside an invited minor whom the sender does not know',
      send('group', 'a', [...joined('a', 'b'), ...invited('m')]),
      ab,
      true,
    ],
    ['two minors who never were contacts', send('group', 'm', joined('m', 'n')), {}, false],
    [
      'two minors who are contacts',
      send('group', 'm', joined('m', 'n')),
      { contacts: ['m n link'] },
      true,
    ],
    [
      'an adult and a minor by link',
      send('group', 'a', joined('a', 'm')),
      { contacts: ['a m link'] },
      false,
    ],
    [
      'a minor who blocked the adult',
      send('group', 'm', joined('a', 'm')),
      { blocks: ['m a'] },
      false,
    ],
    ['someone the facts do not name', send('group', 'a', joined('a', 'ghost')), {}, false],
  ]);
});

describe('member_invite', () => {
  const many = crowd(49);
  const big: World = { ...ab, people: adults(many) };
  // The two who are in the room are contacts, or nobody could enter it (D-60).
  const abc: World = { contacts: ['a b', 'a c'] };
  check([
    ['direct: a contact', memberInvite('direct', 'a', 'b', joined('a')), ab, true],
    ['direct: a stranger', memberInvite('direct', 'a', 'c', joined('a')), ab, false],
    ['direct: into a full room', memberInvite('direct', 'a', 'b', joined('a', 'c')), abc, false],
    ['group: a contact', memberInvite('group', 'a', 'b', joined('a', 'c')), abc, true],
    ['group: a stranger', memberInvite('group', 'a', 'd', joined('a', 'c')), abc, false],
    [
      'group: a contact of another member',
      memberInvite('group', 'c', 'b', joined('a', 'c')),
      abc,
      false,
    ],
    [
      'group: by someone who is not a member',
      memberInvite('group', 'a', 'b', joined('c')),
      ab,
      false,
    ],
    [
      'group: by someone who has not joined yet',
      memberInvite('group', 'a', 'b', [...joined('c'), ...invited('a')]),
      ab,
      false,
    ],
    [
      'group: someone who is a member',
      memberInvite('group', 'a', 'b', joined('a', 'b')),
      ab,
      false,
    ],
    [
      'group: someone invited',
      memberInvite('group', 'a', 'b', [...joined('a'), ...invited('b')]),
      ab,
      false,
    ],
    [
      'group: with the same member twice',
      memberInvite('group', 'a', 'b', joined('a', 'c', 'c')),
      ab,
      false,
    ],
    [
      'group: an unknown person',
      memberInvite('group', 'a', 'ghost', joined('a')),
      { contacts: ['a ghost'] },
      false,
    ],
    [
      'group: an inactive contact',
      memberInvite('group', 'a', 'b', joined('a')),
      { ...ab, inactive: ['b'] },
      false,
    ],
    [
      'group: by an inactive member',
      memberInvite('group', 'a', 'b', joined('a')),
      { ...ab, inactive: ['a'] },
      false,
    ],
    [
      'group: after blocking them',
      memberInvite('group', 'a', 'b', joined('a')),
      { ...ab, blocks: ['a b'] },
      false,
    ],
    [
      'group: after being blocked',
      memberInvite('group', 'a', 'b', joined('a')),
      { ...ab, blocks: ['b a'] },
      false,
    ],
    [
      'group: the 50th member',
      memberInvite('group', 'a', 'b', joined('a', ...many.slice(0, 48))),
      big,
      true,
    ],
    ['group: the 51st member', memberInvite('group', 'a', 'b', joined('a', ...many)), big, false],
    [
      'group: beside a deleted account',
      memberInvite('group', 'a', 'b', joined('a', 'gone')),
      { ...ab, deleted: ['gone'] },
      true,
    ],
    [
      'group: beside a member the facts do not name',
      memberInvite('group', 'a', 'b', joined('a', 'ghost')),
      ab,
      false,
    ],
    [
      'group: a deleted account',
      memberInvite('group', 'a', 'gone', joined('a')),
      { contacts: ['a gone'], deleted: ['gone'] },
      false,
    ],
    [
      'group: beside a member whose band is not known',
      memberInvite('group', 'a', 'b', joined('a', 'z')),
      { ...ab, people: { z: null } },
      false,
    ],
    [
      'group: beside an adult who blocked them',
      memberInvite('group', 'a', 'b', joined('a', 'c')),
      { ...abc, blocks: ['c b'] },
      false,
    ],
    [
      'group: beside an adult whom they blocked',
      memberInvite('group', 'a', 'b', joined('a', 'c')),
      { ...abc, blocks: ['b c'] },
      false,
    ],
    [
      'group: beside an invited adult who blocked them',
      memberInvite('group', 'a', 'b', [...joined('a'), ...invited('c')]),
      { ...abc, blocks: ['c b'] },
      false,
    ],
    [
      'group: an adult beside an unknown minor',
      memberInvite('group', 'a', 'b', joined('a', 'm')),
      { contacts: ['a b', 'a m'] },
      false,
    ],
    [
      'group: an adult beside an unknown minor who is only invited',
      memberInvite('group', 'a', 'b', [...joined('a'), ...invited('m')]),
      { contacts: ['a b', 'a m'] },
      false,
    ],
    [
      'group: a minor beside an unknown adult',
      memberInvite('group', 'a', 'm', joined('a', 'b')),
      { contacts: ['a b', 'a m'] },
      false,
    ],
    [
      'group: an adult beside a minor contact',
      memberInvite('group', 'a', 'b', joined('a', 'm')),
      { contacts: ['a b', 'a m', 'b m'] },
      true,
    ],
    [
      'group: a minor beside an unknown minor',
      memberInvite('group', 'a', 'm', joined('a', 'n')),
      { contacts: ['a m', 'a n'] },
      true,
    ],
    [
      'group: a minor beside a minor they blocked',
      memberInvite('group', 'a', 'm', joined('a', 'n')),
      { contacts: ['a m', 'a n'], blocks: ['m n'] },
      false,
    ],
    [
      'group: a minor beside a minor who blocked them',
      memberInvite('group', 'a', 'm', joined('a', 'n')),
      { contacts: ['a m', 'a n'], blocks: ['n m'] },
      false,
    ],
  ]);
});

describe('member_join', () => {
  const many = crowd(49);
  const big: World = { ...ab, people: adults(many) };
  // The two who are in the room are contacts, or nobody could enter it (D-60).
  const abc: World = { contacts: ['a b', 'a c'] };
  const waiting = (...others: readonly string[]): Members => [
    ...joined('a', ...others),
    ...invited('b'),
  ];
  check([
    ['direct: invited by a contact', memberJoin('direct', 'b', 'a', waiting()), ab, true],
    ['direct: with a third member', memberJoin('direct', 'b', 'a', waiting('c')), abc, false],
    ['direct: invited by a stranger', memberJoin('direct', 'b', 'a', waiting()), {}, false],
    ['group: invited by a contact', memberJoin('group', 'b', 'a', waiting('c')), abc, true],
    ['group: invited by a stranger', memberJoin('group', 'b', 'c', waiting('c')), abc, false],
    ['group: without an invitation', memberJoin('group', 'b', 'a', joined('a')), ab, false],
    ['group: when already joined', memberJoin('group', 'b', 'a', joined('a', 'b')), ab, false],
    [
      'group: after the inviter left',
      memberJoin('group', 'b', 'a', [...joined('c'), ...invited('b')]),
      ab,
      false,
    ],
    [
      'group: with an inviter who has not joined',
      memberJoin('group', 'b', 'a', [...joined('c'), ...invited('a', 'b')]),
      ab,
      false,
    ],
    [
      'group: after blocking',
      memberJoin('group', 'b', 'a', waiting()),
      { ...ab, blocks: ['b a'] },
      false,
    ],
    [
      'group: after being blocked',
      memberJoin('group', 'b', 'a', waiting()),
      { ...ab, blocks: ['a b'] },
      false,
    ],
    [
      'group: by an inactive person',
      memberJoin('group', 'b', 'a', waiting()),
      { ...ab, inactive: ['b'] },
      false,
    ],
    [
      'group: with an inactive inviter',
      memberJoin('group', 'b', 'a', waiting()),
      { ...ab, inactive: ['a'] },
      false,
    ],
    [
      'group: with an unknown inviter',
      memberJoin('group', 'b', 'ghost', [...joined('ghost'), ...invited('b')]),
      { contacts: ['b ghost'] },
      false,
    ],
    [
      'group: with the same member twice',
      memberJoin('group', 'b', 'a', waiting('c', 'c')),
      ab,
      false,
    ],
    [
      'group: as the 50th member',
      memberJoin('group', 'b', 'a', waiting(...many.slice(0, 48))),
      big,
      true,
    ],
    ['group: as the 51st member', memberJoin('group', 'b', 'a', waiting(...many)), big, false],
    [
      'group: beside a deleted account',
      memberJoin('group', 'b', 'a', waiting('gone')),
      { ...ab, deleted: ['gone'] },
      true,
    ],
    [
      'group: beside a member the facts do not name',
      memberJoin('group', 'b', 'a', waiting('ghost')),
      ab,
      false,
    ],
    [
      'group: beside an adult they blocked',
      memberJoin('group', 'b', 'a', waiting('c')),
      { ...abc, blocks: ['b c'] },
      false,
    ],
    [
      'group: beside an adult who blocked them',
      memberJoin('group', 'b', 'a', waiting('c')),
      { ...abc, blocks: ['c b'] },
      false,
    ],
    [
      'group: an adult beside an unknown minor',
      memberJoin('group', 'b', 'a', waiting('m')),
      { contacts: ['a b', 'a m'] },
      false,
    ],
    [
      'group: an adult beside a minor contact',
      memberJoin('group', 'b', 'a', waiting('m')),
      { contacts: ['a b', 'a m', 'b m'] },
      true,
    ],
    [
      'group: an adult beside a minor who blocked them',
      memberJoin('group', 'b', 'a', waiting('m')),
      { contacts: ['a b', 'a m', 'b m'], blocks: ['m b'] },
      false,
    ],
  ]);
});

/**
 * D-60. Ann (a) and Ben (b) have ended their contact, and the relay has not left their room yet.
 * Cem (c) is a contact of both, and could be a second account of either.
 */
describe('a third person in a group that holds only two people (D-60)', () => {
  const others = ['a c', 'b c'];
  const both: World = { contacts: ['a b', ...others] };
  const relations: readonly (readonly [string, World, boolean])[] = [
    ['contacts', both, true],
    ['after a removal, or never contacts', { contacts: others }, false],
    ['after one blocked', { contacts: others, blocks: ['a b'] }, false],
    ['after the other blocked', { contacts: others, blocks: ['b a'] }, false],
    ['after both blocked', { contacts: others, blocks: ['a b', 'b a'] }, false],
    ['contacts in the facts, but one blocked', { ...both, blocks: ['a b'] }, false],
    ['contacts in the facts, but the other blocked', { ...both, blocks: ['b a'] }, false],
    // One is an adult now, and a link is not enough for an adult and a minor.
    [
      'contacts by a method their bands no longer allow',
      { contacts: ['a b link', ...others], people: { b: '16-17', c: '16-17' } },
      false,
    ],
  ];
  const gone: World = { deleted: ['gone', 'gone2'] };
  const rooms: readonly (readonly [string, Members])[] = [
    ['alone', joined('a', 'b')],
    ['beside deleted members', joined('gone', 'a', 'b', 'gone2')],
    ['beside an open invitation to a fourth', [...joined('a', 'b'), ...invited('d')]],
    ['beside a deleted person who is invited', [...joined('a', 'b'), ...invited('gone')]],
  ];
  for (const [room, members] of rooms) {
    for (const by of ['a', 'b']) {
      check(
        relations.flatMap(([relation, world, isAllowed]): readonly Case[] => [
          [
            `${relation}; ${room}: ${by} invites`,
            memberInvite('group', by, 'c', members),
            { ...gone, ...world },
            isAllowed,
          ],
          [
            `${relation}; ${room}: joins, invited earlier by ${by}`,
            memberJoin('group', 'c', by, [...members, ...invited('c')]),
            { ...gone, ...world },
            isAllowed,
          ],
        ]),
      );
    }
  }
  // Nothing of this may disturb a larger group, someone alone, or two whose contact is only paused.
  const removed: World = { contacts: [...others, 'a d', 'b d', 'c d'] };
  check(
    [removed, { ...removed, blocks: ['a b'] }].flatMap((world): readonly Case[] => [
      [
        'three who joined: invites',
        memberInvite('group', 'b', 'd', joined('a', 'b', 'c')),
        world,
        true,
      ],
      [
        'three who joined: joins',
        memberJoin('group', 'd', 'b', [...joined('a', 'b', 'c'), ...invited('d')]),
        world,
        true,
      ],
      [
        'one joined, the other only invited: invites',
        memberInvite('group', 'a', 'c', [...joined('a'), ...invited('b')]),
        world,
        true,
      ],
      [
        'one joined, the other only invited: joins',
        memberJoin('group', 'c', 'a', [...joined('a'), ...invited('b', 'c')]),
        world,
        true,
      ],
      [
        'one left: invites',
        memberInvite('group', 'b', 'c', joined('b', 'gone')),
        { ...gone, ...world },
        true,
      ],
      [
        'one left: joins',
        memberJoin('group', 'c', 'b', [...joined('b', 'gone'), ...invited('c')]),
        { ...gone, ...world },
        true,
      ],
    ]),
  );
  check(
    ['gone', 'ghost'].map(
      (name): Case => [
        `beside ${name}, who is not named as living`,
        memberInvite('group', 'a', 'c', joined('a', name)),
        { ...gone, ...both },
        name === 'gone',
      ],
    ),
  );
  check([
    [
      'the other is suspended or under review: invites',
      memberInvite('group', 'a', 'c', joined('a', 'b')),
      { ...both, inactive: ['b'] },
      true,
    ],
    [
      'the other has no band: invites',
      memberInvite('group', 'a', 'c', joined('a', 'b')),
      { ...both, people: { b: null } },
      false,
    ],
  ]);
});

describe('facts that miss somebody', () => {
  it('refuse every request, whoever is missing', () => {
    const world = facts({ contacts: ['a b', 'a c', 'b c'] });
    const requests: readonly PolicyRequest[] = [
      create('direct', 'a', 'b'),
      create('group', 'a', 'b'),
      invite('a', 'b'),
      send('direct', 'a', joined('a', 'b')),
      send('group', 'a', joined('a', 'b')),
      memberInvite('group', 'a', 'c', joined('a', 'b')),
      memberJoin('group', 'b', 'a', [...joined('a'), ...invited('b')]),
    ];
    for (const request of requests) {
      expect(decide(request, world, ON)).toBe(true);
      for (const missing of ['a', 'b']) {
        const people = world.people.filter((person) => person.localpart !== missing);
        expect(decide(request, { ...world, people }, ON)).toBe(false);
      }
    }
  });
});

describe('requests of an unknown form', () => {
  const world = facts({ contacts: ['a b'] });
  it.each([
    { action: 'delete_room', user: 'a' },
    { action: 'constructor', user: 'a' },
    { action: 'create_room', user: 'a', roomKind: 'space', invitees: ['b'] },
    { action: 'send', user: 'a', roomKind: 'space', members: joined('a', 'b') },
    { action: 'member_invite', user: 'a', target: 'b', roomKind: 'space', members: joined('a') },
    memberJoin('space' as RoomKind, 'b', 'a', [...joined('a'), ...invited('b')]),
    { action: 'join_room', user: 'a', invited: 'yes' },
  ])('are refused: %j', (request) => {
    expect(decide(request as unknown as PolicyRequest, world, ON)).toBe(false);
  });
});

describe('deviceTargets', () => {
  const targets = (user: string, asked: readonly string[], world: World, rules = ON) =>
    deviceTargets(user, asked, facts(world), rules);

  it.each<readonly [string, string, string, World, boolean]>([
    ['between adults without contact', 'a', 'b', {}, true],
    ['from a blocked adult to the blocker', 'a', 'b', { blocks: ['b a'] }, false],
    ['from the blocker to a blocked adult', 'a', 'b', { blocks: ['a b'] }, false],
    ['from a minor who is leaving to the adult', 'm', 'a', { leaving: ['m a'] }, false],
    ['from an adult to a minor who is leaving', 'a', 'm', { leaving: ['m a'] }, false],
    ['between minors without contact', 'm', 'n', {}, true],
    ['from a blocked minor to the blocker', 'm', 'n', { blocks: ['n m'] }, false],
    ['from the blocker to a blocked minor', 'm', 'n', { blocks: ['m n'] }, false],
    ['from an adult to an unknown minor', 'a', 'm', {}, false],
    ['from a minor to an unknown adult', 'm', 'a', {}, false],
    ['from an adult to a minor contact', 'a', 'm', { contacts: ['a m'] }, true],
    ['from a minor to an adult contact', 'm', 'a', { contacts: ['a m'] }, true],
    ['from an adult to a contact by link', 'a', 'm', { contacts: ['a m link'] }, false],
    [
      'from an adult to a minor contact who blocked them',
      'a',
      'm',
      { contacts: ['a m'], blocks: ['m a'] },
      false,
    ],
    [
      'from a minor to an adult contact they blocked',
      'm',
      'a',
      { contacts: ['a m'], blocks: ['m a'] },
      false,
    ],
    ['to an unknown person', 'a', 'ghost', {}, false],
    ['to a deleted account', 'a', 'gone', { deleted: ['gone'] }, false],
    ['from a deleted account', 'gone', 'a', { deleted: ['gone'] }, false],
    ['to a person whose band is not known', 'a', 'z', { people: { z: null } }, false],
    ['from an unknown person', 'ghost', 'a', {}, false],
    ['from an inactive person', 'a', 'b', { inactive: ['a'] }, false],
    ['to a suspended adult', 'a', 'b', { inactive: ['b'] }, true],
    ['to the own other devices', 'a', 'a', {}, true],
  ])('%s', (_name, user, target, world, delivered) => {
    expect(targets(user, [target], world)).toEqual(delivered ? [target] : []);
  });

  it('keeps the order and drops only who may not be reached', () => {
    const world: World = { contacts: ['a m'], blocks: ['c a'] };
    expect(targets('a', ['m', 'ghost', 'd', 'n', 'c', 'b'], world)).toEqual(['m', 'd', 'b']);
  });

  it('reaches no minor, and no minor reaches anyone, while minors are off', () => {
    const world: World = { contacts: ['a m'] };
    expect(targets('a', ['b', 'm'], world, OFF)).toEqual(['b']);
    expect(targets('m', ['a', 'n'], world, OFF)).toEqual([]);
  });
});

it('limits a group to 50 people', () => {
  expect(GROUP_LIMIT).toBe(50);
});

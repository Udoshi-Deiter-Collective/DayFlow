import { beforeAll, describe, expect, it } from 'vitest';
import { createRoom, expectRefused, joinedRooms, V3 } from './rooms.js';
import { createRoomBody, type Json, login, matrix, setPolicy } from './support.js';

/**
 * Every way to ask for a room that the rules do not allow (D-26, D-47). The policy service says yes
 * to everything, so each refusal comes from the module's own check of the request. Each body is the
 * accepted one with one change, so that it can fail for one reason only.
 */

const BOB = `@u${'b'.repeat(32)}:localhost`;
const GOOD = createRoomBody('group');
const KIND = { 'my.dayflow.room_kind': 'group' };
const GUESTS = {
  type: 'm.room.guest_access',
  state_key: '',
  content: { guest_access: 'forbidden' },
};

const without = (key: string): Json =>
  Object.fromEntries(Object.entries(GOOD).filter(([name]) => name !== key));
const creation = (content: Json): Json => ({ ...GOOD, creation_content: content });
const withState = (type: string, content: Json, more: Json = {}): Json => ({
  ...GOOD,
  initial_state: [GUESTS, { type, state_key: '', content, ...more }],
});

const REFUSED: readonly (readonly [string, Json])[] = [
  ['power_level_content_override', { ...GOOD, power_level_content_override: { invite: 100 } }],
  ['room_version 10', { ...GOOD, room_version: '10' }],
  ['room_version 12, the default', { ...GOOD, room_version: '12' }],
  [
    'invite_3pid',
    {
      ...GOOD,
      invite_3pid: [
        { id_server: 'x.test', id_access_token: 'x', medium: 'email', address: 'a@x.test' },
      ],
    },
  ],
  ['initial join_rules public', withState('m.room.join_rules', { join_rule: 'public' })],
  ['preset trusted_private_chat', { ...GOOD, preset: 'trusted_private_chat' }],
  ['additional_creators', creation({ ...KIND, additional_creators: [BOB] })],
  ['preset public_chat', { ...GOOD, preset: 'public_chat' }],
  ['no preset', without('preset')],
  ['visibility public', { ...GOOD, visibility: 'public' }],
  ['a name', { ...GOOD, name: 'HEY' }],
  ['a topic', { ...GOOD, topic: 'HEY' }],
  ['room_alias_name', { ...GOOD, room_alias_name: 'hey' }],
  ['no kind', without('creation_content')],
  ['an unknown kind', creation({ 'my.dayflow.room_kind': 'public' })],
  ['a space', creation({ ...KIND, type: 'm.space' })],
  ['no guest_access', without('initial_state')],
  [
    'guest_access can_join',
    { ...GOOD, initial_state: [{ ...GUESTS, content: { guest_access: 'can_join' } }] },
  ],
  [
    'history world_readable',
    withState('m.room.history_visibility', { history_visibility: 'world_readable' }),
  ],
  ['another algorithm', withState('m.room.encryption', { algorithm: 'm.none' })],
  ['an unknown key', { ...GOOD, 'my.note': 'HEY' }],
  ['an invitee twice', { ...GOOD, invite: [BOB, BOB] }],
  ['an empty body', {}],
  // Not in the plan.
  ['another room_version inside creation_content', creation({ ...KIND, room_version: '1' })],
  ['a predecessor', creation({ ...KIND, predecessor: { room_id: '!x', event_id: '$x' } })],
  ['m.federate', creation({ ...KIND, 'm.federate': true })],
  ['a name as initial state', withState('m.room.name', { name: 'HEY' })],
  ['initial power levels', withState('m.room.power_levels', { users: { [BOB]: 100 } })],
  ['an initial member', withState('m.room.member', { membership: 'join' }, { state_key: BOB })],
  ['a custom initial state', withState('my.note', { text: 'HEY' })],
  [
    'text beside an allowed initial value',
    withState('m.room.join_rules', { join_rule: 'invite', text: 'HEY' }),
  ],
  [
    'a state_key on an allowed initial value',
    withState('m.room.join_rules', { join_rule: 'invite' }, { state_key: 'HEY' }),
  ],
  ['is_direct as text', { ...GOOD, is_direct: 'HEY' }],
];

beforeAll(() => setPolicy('allow'));

describe('a new room', () => {
  it('is made in the accepted form', async () => {
    const person = await login();
    expect((await createRoom(person, GOOD)).status).toBe(200);
    expect(await joinedRooms(person)).toHaveLength(1);
  });

  it.each(REFUSED)('is refused with %s', async (_name, body) => {
    const person = await login();
    const answer = await createRoom(person, body);
    expect(await joinedRooms(person)).toEqual([]);
    expectRefused(answer);
  });

  it.each(['api/v1', 'r0', 'unstable'])('is checked under /%s/ too', async (version) => {
    const person = await login();
    const path = `${V3.replace('v3', version)}/createRoom`;
    const { token } = person;
    expectRefused(await matrix('POST', path, { token, body: { ...GOOD, name: 'HEY' } }));
    expect(await joinedRooms(person)).toEqual([]);
    expect((await matrix('POST', path, { token, body: GOOD })).status).toBe(200);
  });
});

import { afterEach, describe, expect, it } from 'vitest';
import {
  endWithoutJob,
  jobsOf,
  type Member,
  memberContent,
  questionsIn,
  synapseLog,
  synapseSql,
  useRealRelay,
} from './real-relay.js';
import { eventually } from './relay-harness.js';
import {
  as,
  at,
  createRoom,
  deviceInbox,
  expectDelivered,
  expectNoEffect,
  expectRefused,
  invitationsOf,
  invite,
  join,
  joinedRooms,
  leave,
  patiently,
  roomPath,
  send,
  sendToDevice,
  sharedRoom,
  V3,
  write,
} from './rooms.js';
import {
  type Answer,
  compose,
  createRoomBody,
  type Json,
  object,
  synapseHealthy,
  text,
} from './support.js';

/**
 * Who can reach whom, with the relay as shipped and direct calls to Synapse, as a modified client
 * would make them. The routes alone are in contact-api.itest.ts.
 */

const relay = useRealRelay();
const { api, connect, newMember, redeem } = relay;

const direct = (whom: Member): Json => createRoomBody('direct', [whom.userId]);
const newRoom = async (by: Member, body: Json = createRoomBody('group')): Promise<string> => {
  const { status, json } = await createRoom(by, body);
  expect(status).toBe(200);
  return text(json['room_id']);
};
const block = async (by: Member, contactId: string): Promise<void> => {
  expect((await api(by.person, 'POST', 'messenger/blocks', { contactId })).status).toBe(200);
};
const unblockAll = async (by: Member): Promise<void> => {
  const { json } = await api(by.person, 'GET', 'messenger/blocks');
  const blocks = json['blocks'] as readonly Json[];
  expect(blocks.length).toBeGreaterThan(0);
  for (const { id } of blocks) {
    expect((await api(by.person, 'DELETE', `messenger/blocks/${text(id)}`)).status).toBe(200);
  }
};
const settled = (who: Member): Promise<number> =>
  eventually(async () => (await jobsOf(relay.live(), who)) === 0);

/** Refused, and neither of them has a room more, joined or offered. */
async function expectNoNewRoom(by: Member, whom: Member, body: Json): Promise<void> {
  const state = async () => [
    await joinedRooms(by),
    await joinedRooms(whom),
    await invitationsOf(whom),
  ];
  const before = await state();
  expectRefused(await createRoom(by, body));
  expect(await state()).toEqual(before);
}
/** Neither can offer the other a room, by either way. */
async function expectNoWayToInvite(one: Member, other: Member): Promise<void> {
  for (const [by, whom] of [
    [one, other],
    [other, one],
  ] as const) {
    await expectNoNewRoom(by, whom, direct(whom));
    await expectNoNewRoom(by, whom, createRoomBody('group', [whom.userId]));
    const own = await newRoom(by);
    await expectNoEffect(by, own, () => invite(by, own, whom));
    expect(await invitationsOf(whom)).not.toContain(own);
  }
}

// Also after a failure: the next test needs it.
afterEach(() => relay.start());

describe('two people who agreed', () => {
  it('write to each other, and the invite works only once', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    const token = await relay.invite(ann.person, 'link');
    const redeemed = await redeem(ben.person, token);
    expect(redeemed.status).toBe(201);
    const accept = `messenger/contacts/${text(redeemed.json['contactId'])}/accept`;
    expect((await api(ben.person, 'POST', accept)).status).toBe(404); // not theirs to answer
    expect((await api(ann.person, 'POST', accept)).status).toBe(200);

    const asked = questionsIn(await relay.log());
    const roomId = await sharedRoom('direct', ann, ben);
    await expectDelivered(ann, ben, roomId);
    await expectDelivered(ben, ann, roomId);
    // The answers came from this relay, and not from anything else.
    expect(questionsIn(await relay.log())).toBeGreaterThanOrEqual(asked + 4);

    expect((await redeem(cem.person, token)).status).toBe(403);
    expect((await api(cem.person, 'GET', 'messenger/contacts')).json).toEqual({ contacts: [] });
  });

  it('cannot use an invite that has expired', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const token = await relay.invite(ann.person, 'link');
    await relay
      .live()
      .owner.query(
        "UPDATE messenger_invites SET expires_at = NOW() - INTERVAL '1 second' WHERE inviter_account_id = $1",
        [ann.person.accountId],
      );
    expect((await redeem(ben.person, token)).status).toBe(403);
    expect((await api(ann.person, 'GET', 'messenger/contacts')).json).toEqual({ contacts: [] });
  });
});

describe('a stranger with direct calls to Synapse', () => {
  it('cannot create, invite, join, send or reach a device', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    await expectNoWayToInvite(cem, ann);
    await expectNoEffect(ann, roomId, () => join(cem, roomId));
    await expectNoEffect(ann, roomId, () => as(cem, 'POST', `${roomPath(roomId)}/join`, {}));
    await expectNoEffect(ann, roomId, () => write(cem, roomId));

    const inbox = deviceInbox(ann);
    await inbox();
    expect((await sendToDevice(cem, ann)).status).toBe(200);
    expect(await inbox()).toEqual([]);
    // The same request from a contact in a room together arrives, so the inbox works.
    expect((await sendToDevice(ben, ann)).status).toBe(200);
    expect(await inbox()).toEqual([ben.userId]);
  });

  it('is not brought into a group by someone who is not their contact', async () => {
    const [ann, ben, cem] = [await newMember(), await newMember(), await newMember()];
    await connect(ann, ben);
    await connect(ann, cem);
    const group = await sharedRoom('group', ann, ben);
    await expectNoEffect(ann, group, () => invite(ben, group, cem));
    expect(await invitationsOf(cem)).toEqual([]);
    expect((await invite(ann, group, cem)).status).toBe(200);
  });

  it('needs the confirmation: a pending request opens nothing', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const redeemed = await redeem(ben.person, await relay.invite(ann.person, 'link'));
    expect(redeemed.status).toBe(201);
    await expectNoWayToInvite(ann, ben);
    const inbox = deviceInbox(ann);
    await inbox();
    expect((await sendToDevice(ben, ann)).status).toBe(200);
    expect(await inbox()).toEqual([]);

    const accept = `messenger/contacts/${text(redeemed.json['contactId'])}/accept`;
    expect((await api(ann.person, 'POST', accept)).status).toBe(200);
    await expectDelivered(ann, ben, await sharedRoom('direct', ann, ben));
  });
});

describe('a block', () => {
  it('holds at once, while the rooms are still as they were', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    const offered = [await newRoom(ann, direct(ben)), await newRoom(ben, direct(ann))] as const;
    await expectDelivered(ben, ann, roomId);

    const release = await endWithoutJob(relay.live(), ann, contactId);
    await expectNoEffect(ann, roomId, () => write(ben, roomId));
    await expectNoEffect(ann, roomId, () => write(ann, roomId));
    await expectNoEffect(ann, offered[0], () => join(ben, offered[0]));
    await expectNoEffect(ben, offered[1], () => join(ann, offered[1]));
    await expectNoWayToInvite(ann, ben);
    expect((await memberContent(ben, roomId, ann))['membership']).toBe('join');

    await release();
    await settled(ann);
    for (const room of [roomId, offered[1]]) {
      expect((await memberContent(ben, room, ann))['membership']).toBe('leave');
    }
    expect(await synapseLog()).not.toContain('Policy check failed');
  });

  it('through the API ends the direct room within 60 seconds, without a reason', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    const since = performance.now();
    await block(ann, contactId);
    expectRefused(await write(ben, roomId));
    const ms = await eventually(
      async () => (await memberContent(ben, roomId, ann))['membership'] === 'leave',
      { since },
    );
    console.log(`Milliseconds from the block to the leave: ${ms}`);
    const { displayname = ann.localpart, ...content } = await memberContent(ben, roomId, ann);
    expect([content, displayname]).toEqual([{ membership: 'leave' }, ann.localpart]);
  });

  it('ends when the two agree again, and not with the unblock', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const old = await sharedRoom('direct', ann, ben);
    // With a third person in it, or the job would leave it and with that end the offer.
    const cem = await newMember();
    await connect(ann, cem);
    const offered = await newRoom(ann, createRoomBody('group', [ben.userId, cem.userId]));
    expect((await join(cem, offered)).status).toBe(200);
    // Ann hides Ben with her own client, so the job cannot see what he has offered (D-53).
    const hidden = await newRoom(ben, direct(ann));
    const list = `${V3}/user/${at(ann.userId)}/account_data/m.ignored_user_list`;
    const ignoring = { ignored_users: { [ben.userId]: {} } };
    expect((await as(ann, 'PUT', list, ignoring)).status).toBe(200);

    const expectNothing = async (): Promise<void> => {
      await expectNoWayToInvite(ann, ben);
      expectRefused(await write(ben, old));
      expectRefused(await join(ben, offered));
      expectRefused(await join(ann, hidden));
      expectRefused(await invite(ben, old, ann));
    };
    await block(ann, contactId);
    await settled(ann);
    await expectNothing();
    await unblockAll(ann);
    await settled(ann);
    expect((await as(ann, 'GET', list)).json).toEqual({ ignored_users: {} });
    await expectNothing();

    await connect(ben, ann);
    const roomId = await sharedRoom('direct', ann, ben);
    await expectDelivered(ann, ben, roomId);
    await expectDelivered(ben, ann, roomId);
    // Known limit: invitations that stayed open work again.
    expect((await patiently(() => join(ben, offered))).status).toBe(200);
    expect((await patiently(() => join(ann, hidden))).status).toBe(200);
    await expectDelivered(ann, ben, hidden);
  });
});

/** Without what must differ between two pairs of people: IDs, times and tokens. */
function withoutIds(value: unknown, names: ReadonlyMap<string, string>): unknown {
  const named = [...names].reduce(
    (json, [id, name]) => json.replaceAll(id, name),
    JSON.stringify(value),
  );
  const blind = named
    .replace(/\$[\w-]{43}/g, '$event')
    .replace(/"(age|origin_server_ts|ts)":\d+/g, '"$1":0')
    .replace(/"(next_batch|prev_batch|start|end|transaction_id|updatedAt)":"[^"]+"/g, '"$1":""');
  return sorted(JSON.parse(blind));
}
/** The order of keys, and of the state events in a sync, means nothing. */
function sorted(value: unknown, key = ''): unknown {
  if (Array.isArray(value)) {
    const items = value.map((item) => sorted(item));
    const isState = items.every((item) => 'state_key' in object(item));
    return isState || key === 'joined_rooms'
      ? items.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
      : items;
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, item]) => [name, sorted(item, name)]),
  );
}

/** Synapse answers a repeated sync from its cache for minutes. Another waiting time is a new question. */
let syncs = 0;
const freshSync = (more: string): string => {
  syncs += 1;
  return `sync?timeout=${syncs}${more}`;
};

describe('the other person', () => {
  /** All that Ben can read, and the answers to all that he can try. */
  const seenByBen = async (end: 'block' | 'removal') => {
    const [ann, ben] = [await newMember({ name: 'Ann' }), await newMember({ name: 'Ben' })];
    const contactId = await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    // A third person, or it would end like the direct room.
    const cem = await newMember({ name: 'Cem' });
    await connect(ann, cem);
    const group = await sharedRoom('group', ann, ben);
    expect((await invite(ann, group, cem)).status).toBe(200);
    expect((await join(cem, group)).status).toBe(200);
    const pair = await sharedRoom('group', ann, ben);
    const rooms = [roomId, group, pair];
    const offered = await newRoom(ann, direct(ben));
    const message = { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x', session_id: 'y' };
    const unread = async (): Promise<readonly unknown[]> => {
      const { json } = await as(ben, 'GET', `${V3}/${freshSync('&full_state=true')}`);
      const joined = object(object(json['rooms'])['join']);
      return rooms.map(
        (room) => object(object(joined[room])['unread_notifications'])['notification_count'],
      );
    };
    for (const room of rooms) {
      for (const by of [ben, ann]) {
        const sent = await patiently(() => send(by, room, 'm.room.encrypted', message));
        expect(sent.status).toBe(200);
        if (by === ben) continue;
        const receipt = `${roomPath(room)}/receipt/m.read/${at(text(sent.json['event_id']))}`;
        expect((await as(ben, 'POST', receipt, {})).status).toBe(200);
      }
    }
    // Synapse counts behind the scenes, so the count is compared from a known state.
    await eventually(async () => (await unread()).every((count) => count === 0));
    const names = new Map([
      [ann.localpart, 'ann'],
      [ben.localpart, 'ben'],
      [ben.deviceId, 'device'],
      [roomId, '!direct'],
      [cem.localpart, 'cem'],
      [group, '!group'],
      [pair, '!pair'],
      [offered, '!offered'],
      [contactId, 'contact'],
    ]);
    const first = await as(ben, 'GET', `${V3}/${freshSync('')}`);
    const read = async () => {
      const answers: Json[] = [];
      for (const path of ['contacts', 'blocks', 'invites', 'profile']) {
        answers.push({ ...(await api(ben.person, 'GET', `messenger/${path}`)) });
      }
      for (const path of [
        freshSync(`&since=${at(text(first.json['next_batch']))}`),
        freshSync('&full_state=true'),
        'joined_rooms',
        ...rooms.flatMap((room) => [
          `rooms/${at(room)}/messages?dir=b&limit=100`,
          `rooms/${at(room)}/members`,
          `rooms/${at(room)}/joined_members`,
        ]),
        `profile/${at(ann.userId)}`,
      ]) {
        answers.push({ path, ...(await as(ben, 'GET', `${V3}/${path}`)) });
      }
      const keys = await as(ben, 'POST', `${V3}/keys/query`, { device_keys: { [ann.userId]: [] } });
      // Without the token of the first sync, which is part of the path.
      return withoutIds([...answers.map(({ path: _, ...rest }) => rest), keys], names);
    };
    const before = await read();

    if (end === 'block') await block(ann, contactId);
    else {
      const path = `messenger/contacts/${contactId}`;
      expect((await api(ann.person, 'DELETE', path)).status).toBe(200);
    }
    await settled(ann);
    const after = await read();
    const own = await newRoom(ben);
    const tried: readonly Answer[] = [
      await write(ben, roomId),
      await createRoom(ben, direct(ann)),
      await createRoom(ben, createRoomBody('group', [ann.userId])),
      await invite(ben, own, ann),
      await invite(ben, roomId, ann),
      await join(ben, offered),
      await sendToDevice(ben, ann),
      await api(ben.person, 'DELETE', `messenger/contacts/${contactId}`),
    ];
    // The room of three adults goes on. Only the ID of the new message differs.
    expect((await patiently(() => write(ben, group))).status).toBe(200);
    return { before, after, tried: withoutIds(tried, names) };
  };

  // Several times, because a difference could depend on timing.
  it('sees and gets the same after a block as after a removal', { repeats: 4 }, async () => {
    const [blocked, removed] = [await seenByBen('block'), await seenByBen('removal')];
    expect(blocked.before).toEqual(removed.before);
    expect(blocked.after).toEqual(removed.after);
    expect(blocked.tried).toEqual(removed.tried);
    // The comparison can see a change at all.
    expect(blocked.after).not.toEqual(blocked.before);
    // In the two syncs too, and not only in the answers about one room.
    // Keys are sorted, so this is the content of the event itself.
    const leftBy = '"content":{"membership":"leave"}';
    const syncsOf = (view: unknown): readonly string[] =>
      (view as readonly unknown[]).slice(4, 6).map((answer) => JSON.stringify(answer));
    for (const sync of syncsOf(blocked.after)) expect(sync).toContain(leftBy);
    for (const sync of syncsOf(blocked.before)) {
      expect(sync).toContain('"next_batch"');
      expect(sync).not.toContain(leftBy);
    }
  });
});

describe('with the relay stopped', () => {
  it('nothing goes in, everybody can leave, and it works again after a start', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    const group = await newRoom(ann);
    const offered = await newRoom(ann, direct(ben));
    const toLeave = await sharedRoom('group', ann, ben);

    await relay.stop();
    await expectNoEffect(ann, roomId, () => write(ann, roomId));
    await expectNoEffect(ann, group, () => invite(ann, group, ben));
    await expectNoEffect(ann, offered, () => join(ben, offered));
    await expectNoNewRoom(ann, ben, direct(ben));
    expect((await leave(ben, toLeave)).status).toBe(200);

    await relay.start();
    await expectDelivered(ann, ben, roomId);
    await expectDelivered(ben, ann, roomId);
  });

  // Shows that the other tests watch the workers of the container, not some in the test process.
  it('a block waits, and the container does the work when it starts', async () => {
    const [ann, ben] = [await newMember(), await newMember()];
    const contactId = await connect(ann, ben);
    const roomId = await sharedRoom('direct', ann, ben);
    await relay.stop();
    const { app } = relay.live();
    const answer = await app.inject({
      method: 'POST',
      url: '/v1/messenger/blocks', // also wakes the worker in the test process
      remoteAddress: ann.person.remoteAddress,
      headers: { authorization: `Bearer ${ann.person.accessToken}` },
      payload: { contactId },
    });
    expect(answer.statusCode).toBe(200);
    await new Promise((done) => setTimeout(done, 8_000)); // a worker looks every 5 seconds
    expect(await jobsOf(relay.live(), ann)).toBe(1);
    expect(await joinedRooms(ann)).toEqual([roomId]);

    await relay.start();
    await settled(ann);
    expect(await joinedRooms(ann)).toEqual([]);
  });
});

describe('a relay killed in the middle of a job', () => {
  const RELEASE = `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE pid <> pg_backend_pid() AND query LIKE '%pg_sleep(100)%'`;
  /** Synapse can read this table, and every write to it waits. Returns the way to end that. */
  const holdWrites = async (table: 'events' | 'account_data') => {
    const held = synapseSql(
      `BEGIN; LOCK TABLE ${table} IN EXCLUSIVE MODE; SELECT pg_sleep(100); ROLLBACK`,
    ).catch(() => undefined);
    await eventually(
      async () =>
        (
          await synapseSql(
            `SELECT count(*) FROM pg_locks WHERE granted AND mode = 'ExclusiveLock'
             AND relation = '${table}'::regclass`,
          )
        ).trim() === '1',
    );
    return async () => {
      await synapseSql(RELEASE);
      await held;
    };
  };
  const devicesOf = async (who: Member): Promise<readonly unknown[]> => {
    const { json } = await as(who, 'GET', `${V3}/devices`);
    return (json['devices'] as readonly unknown[]).map((device) => object(device)['device_id']);
  };

  it.each([
    ['before it has left the room', 'events'],
    ['after leaving, before the ignore list is written', 'account_data'],
  ] as const)(
    '%s, finishes after the next start',
    async (_, table) => {
      const [ann, ben] = [await newMember(), await newMember()];
      const contactId = await connect(ann, ben);
      const roomId = await sharedRoom('direct', ann, ben);

      const release = await holdWrites(table);
      try {
        await block(ann, contactId);
        // Signed in as Ann, and stuck at the write.
        await eventually(async () => (await devicesOf(ann)).length === 2, { everyMs: 20 });
        if (table === 'account_data') {
          await eventually(async () => ((await joinedRooms(ann)) as []).length === 0, {
            everyMs: 20,
          });
        }
        await relay.kill();
        expect(await devicesOf(ann)).toHaveLength(2);
        expect(await jobsOf(relay.live(), ann)).toBe(1);
        // Synapse would otherwise finish the request that the dead relay had sent.
        await compose('kill', 'synapse');
      } finally {
        await release();
        await compose('start', 'synapse');
        await synapseHealthy();
      }
      expect(await joinedRooms(ann)).toEqual(table === 'events' ? [roomId] : []);
      expect(
        (await as(ann, 'GET', `${V3}/user/${at(ann.userId)}/account_data/m.ignored_user_list`))
          .status,
      ).toBe(404);

      await relay.start();
      // The new relay may take the job once the claim of the dead one has ended, after 60 seconds.
      const ms = await eventually(async () => (await jobsOf(relay.live(), ann)) === 0, {
        timeoutMs: 90_000,
      });
      console.log(`Milliseconds from the new start to the end of the job: ${ms}`);
      expect(await joinedRooms(ann)).toEqual([]);
      const list = `${V3}/user/${at(ann.userId)}/account_data/m.ignored_user_list`;
      expect((await as(ann, 'GET', list)).json).toEqual({ ignored_users: { [ben.userId]: {} } });
      expect(await devicesOf(ann)).toEqual([ann.deviceId]);
      expectRefused(await write(ben, roomId));
    },
    300_000,
  );
});

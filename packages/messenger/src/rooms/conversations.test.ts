import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ChatStore, openChatStore } from '../chat/chat-store.js';
import type {
  MessengerConversations,
  Readable,
  RelayPort,
  SendBlock,
  Unsent,
} from '../contract.js';
import { createObservable } from '../observable.js';
import { silenceGlobalLoggers } from '../session/silent-loggers.js';
import { createConversations } from './conversations.js';
import { ANN, BEN, type FakeHomeserver, startHomeserver } from './homeserver.test-support.js';

const [CEM, DAN] = ['@cem:test', '@dan:test'];
const R = '!one:test';
let server: FakeHomeserver;
let chats: MessengerConversations;
let unsent: Readable<Unsent>;
let chat: ChatStore;
let stopping: AbortController;
const groupNames = vi.fn<NonNullable<RelayPort['groupNames']>>();

const items = (roomId = R) => chats.timeline(roomId).getSnapshot();
const chatOf = (roomId: string) => chats.list.getSnapshot().find((c) => c.roomId === roomId);
const until = (check: () => void) => vi.waitFor(check, { timeout: 9_000, interval: 10 });
const sent = async (text: string, roomId = R): Promise<string> => {
  await chats.send(roomId, { kind: 'text', text });
  await until(() =>
    expect(items(roomId).at(-1)).toMatchObject({ body: { text }, delivery: 'sent' }),
  );
  return items(roomId).at(-1)?.eventId ?? '';
};
const sends = () => server.writes.filter((w) => w.path.includes('/send/m.room.encrypted'));
const refusal = (status: number) => Response.json({ errcode: 'M_UNKNOWN' }, { status });

let count = 0;
beforeEach(async () => {
  silenceGlobalLoggers();
  groupNames.mockReset().mockResolvedValue(null);
  server = await startHomeserver();
  chat = await openChatStore(`chat-${++count}`, new Uint8Array(32));
  stopping = new AbortController();
  const running = createConversations({
    ...{ matrix: server.matrix, now: Date.now, chat, relay: { groupNames } },
    ...{ ownBlock: createObservable<SendBlock | null>(null), stopped: stopping.signal },
  });
  chats = running.conversations;
  unsent = running.unsent;
  server.addRoom(R, 'direct', [ANN, BEN]);
  await server.matrix.startClient({ initialSyncLimit: 30 });
  await until(() => expect(chatOf(R)?.blockedBy).toBeNull());
});
afterEach(() => {
  stopping.abort();
  server.matrix.stopClient();
  chat.close();
});

describe('sending', () => {
  it('says that a message was refused, keeps the next one behind it, and sends both on request', async () => {
    server.answer = () => refusal(403);
    const key = await chats.send(R, { kind: 'text', text: 'one' });
    await chats.send(R, { kind: 'text', text: 'two' });
    await until(() => expect(items().map((i) => i.delivery)).toEqual(['not_sent', 'waiting']));
    server.answer = () => null;
    await chats.retry(key);
    await until(() => expect(items().map((i) => i.delivery)).toEqual(['sent', 'sent']));
    expect(items().map((i) => i.body)).toMatchObject([{ text: 'one' }, { text: 'two' }]);
    expect(items()[0]?.key).toBe(key);
  });

  it('counts what a deletion of the local data would lose', async () => {
    const seen: Unsent[] = [];
    unsent.subscribe(() => seen.push(unsent.getSnapshot()));
    server.answer = () => refusal(403);
    const key = await chats.send(R, { kind: 'text', text: 'one' });
    await chats.send(R, { kind: 'text', text: 'two' });
    await chats.setDraft(R, 'three');
    await until(() => expect(items()[0]?.delivery).toBe('not_sent'));
    expect(unsent.getSnapshot()).toEqual({ messages: 2, drafts: 1 });
    server.answer = () => null;
    await chats.retry(key);
    await chats.setDraft(R, '');
    await until(() => expect(unsent.getSnapshot()).toEqual({ messages: 0, drafts: 0 }));
    expect(seen.length).toBeGreaterThan(2);
  });

  it('removes a refused message only here', async () => {
    server.answer = () => refusal(403);
    const key = await chats.send(R, { kind: 'text', text: 'one' });
    await until(() => expect(items()[0]?.delivery).toBe('not_sent'));
    await chats.discard(key);
    expect(items()).toEqual([]);
    expect(chat.all('outbox').size).toBe(0);
  });

  it('repeats after an outage by itself, and once although the answer was lost', async () => {
    server.answer = () => refusal(502);
    await chats.send(R, { kind: 'text', text: 'one' });
    await until(() => expect(sends()).toHaveLength(1));
    expect(items()[0]?.delivery).not.toBe('not_sent');
    server.answer = () => 'lost';
    await until(() => expect(sends()).toHaveLength(2));
    await until(() => expect(items()).toMatchObject([{ delivery: 'sent' }]));
    server.answer = () => null;
    await until(() => expect(chat.all('outbox').size).toBe(0));
    expect(items()).toHaveLength(1);
  }, 20_000);

  it('keeps a failed edit at its message, where it can be repeated', async () => {
    const id = await sent('one');
    const key = items()[0]?.key ?? '';
    server.answer = () => refusal(403);
    await chats.send(R, { kind: 'edit', target: id, text: 'two' });
    await until(() =>
      expect(items()).toMatchObject([{ key, body: { text: 'two' }, delivery: 'not_sent' }]),
    );
    await chats.discard(key);
    expect(items()).toMatchObject([{ body: { text: 'one' }, isEdited: false, delivery: 'sent' }]);
  });

  it('is refused in an unknown chat and after everyone else has left', async () => {
    const send = (roomId: string) => chats.send(roomId, { kind: 'text', text: 'x' });
    await expect(send('!unknown')).rejects.toMatchObject({ code: 'sending_blocked' });
    server.member(R, BEN, 'leave', BEN);
    await until(() => expect(chatOf(R)?.blockedBy).toBe('left_alone'));
    await expect(send(R)).rejects.toMatchObject({ code: 'sending_blocked' });
  });

  it('waits until somebody has joined', async () => {
    server.addRoom('!new:test', 'direct', [ANN]);
    server.member('!new:test', DAN, 'invite', ANN);
    await until(() => expect(chatOf('!new:test')?.blockedBy).toBe('waiting_for_member'));
    await chats.send('!new:test', { kind: 'text', text: 'early' });
    await until(() => expect(items('!new:test')[0]?.delivery).toBe('waiting'));
    expect(sends()).toEqual([]);
    server.member('!new:test', DAN, 'join', DAN);
    await until(() => expect(items('!new:test').at(-1)?.delivery).toBe('sent'));
  });
});

describe('groups', () => {
  const G = '!group:test';

  it('are made in the only form that the policy accepts, with 1 to 10 people', async () => {
    const roomId = await chats.createGroup(' Hiking ', [BEN, CEM, BEN, ANN]);
    expect(server.writes.at(-1)).toMatchObject({
      path: 'createRoom',
      body: { invite: [BEN, CEM], creation_content: { 'my.dayflow.room_kind': 'group' } },
    });
    // The server hears nothing of a name.
    expect(JSON.stringify(server.writes)).not.toContain('Hiking');
    expect(chat.get('group_name', roomId)).toMatchObject({ name: 'Hiking' });
    const many = Array.from({ length: 11 }, (_, i) => `@p${i}:test`);
    for (const people of [[], [ANN], many]) {
      await expect(chats.createGroup('x', people)).rejects.toMatchObject({ code: 'not_possible' });
    }
  });

  it('get their name again when somebody whom I invited has joined', async () => {
    await chat.put('group_name', G, { name: 'Hiking', setAt: 5 });
    server.addRoom(G, 'group', [ANN]);
    server.member(G, BEN, 'invite', ANN);
    await until(() => expect(chatOf(G)?.name).toBe('Hiking'));
    expect(sends()).toEqual([]);
    server.member(G, BEN, 'join', BEN);
    await until(() => expect(sends()).toHaveLength(1));
    // Invited by somebody else, who sends it.
    server.member(G, CEM, 'invite', BEN);
    server.member(G, CEM, 'join', CEM);
    await until(() => expect(chatOf(G)?.joinedIds).toEqual([ANN, BEN, CEM]));
    server.member(G, DAN, 'invite', ANN);
    server.member(G, DAN, 'join', DAN);
    await until(() => expect(sends()).toHaveLength(2));
    // No line in the chat: the name is the same.
    const kinds = () => items(G).map((i) => i.body.kind);
    await until(() => expect(kinds()).toEqual(['joined', 'joined', 'joined']));
  });

  it('get the names of their people from the relay, and keep them', async () => {
    groupNames.mockResolvedValue([{ userId: BEN, displayName: 'Ben B.' }]);
    server.addRoom(G, 'group', [ANN, BEN]);
    await until(() => expect(chats.names.getSnapshot()).toEqual({ [BEN]: 'Ben B.' }));
    await sent('x', G);
    expect(groupNames).toHaveBeenCalledTimes(1);
    await until(() => expect(chat.get('name', BEN)).toBe('Ben B.'));
  });

  it('only the one who made a group can remove somebody, and without a reason', async () => {
    server.addRoom(G, 'group', [ANN, BEN]);
    server.addRoom('!theirs:test', 'group', [BEN, ANN, CEM]);
    await until(() => expect(chatOf('!theirs:test')).toBeDefined());
    const theirs = chats.removeFromGroup('!theirs:test', CEM);
    await expect(theirs).rejects.toMatchObject({ code: 'not_possible' });
    await expect(chats.removeFromGroup(R, BEN)).rejects.toMatchObject({ code: 'not_possible' });
    await until(() => expect(chatOf(G)).toBeDefined());
    await chats.removeFromGroup(G, BEN);
    expect(server.writes.at(-1)).toEqual({ path: `rooms/${G}/kick`, body: { user_id: BEN } });
  });
});

describe('the list', () => {
  it('opens the chat with a person that is there already', async () => {
    expect(await chats.createDirect(BEN)).toBe(R);
    expect(server.writes).toEqual([]);
    expect(await chats.createDirect(CEM)).toBe('!new:test');
  });

  it('takes a chat off at once when it is hidden or left', async () => {
    server.addRoom('!two:test', 'direct', [ANN, CEM]);
    await until(() => expect(chatOf('!two:test')).toBeDefined());
    await chats.setDraft('!two:test', 'unsent');
    await chats.hide(['!two:test']);
    expect(chatOf('!two:test')).toBeUndefined();
    await chats.leave(R);
    expect(chatOf(R)).toBeUndefined();
    expect(server.writes.at(-1)).toEqual({ path: `rooms/${R}/leave`, body: {} });
    server.member('!two:test', ANN, 'leave', ANN);
    await until(() => expect(chat.get('hidden', '!two:test')).toBeUndefined());
    await until(() => expect(chat.get('draft', '!two:test')).toBeUndefined());
  });

  it('says what waits for me, until I say that there is nothing to answer', async () => {
    // Nobody else's keys are here, so the text stays closed. It waits for an answer all the same.
    const content = { algorithm: 'm.megolm.v1.aes-sha2', ciphertext: 'x', session_id: 's' };
    const add = () => server.add(R, { type: 'm.room.encrypted', sender: BEN, content });
    const id = add();
    await until(() => expect(chatOf(R)).toMatchObject({ isWaitingForMe: true, hasNew: true }));
    await chats.nothingToAnswer(R);
    expect(server.writes.at(-1)?.body).toEqual({ event_id: id });
    await until(() => expect(chatOf(R)?.isWaitingForMe).toBe(false));
    add();
    await until(() => expect(chatOf(R)?.isWaitingForMe).toBe(true));
  });

  it('is kept for the next start', async () => {
    await sent('last words');
    await until(() =>
      expect(chat.get('list', '')).toMatchObject([{ roomId: R, last: { text: 'last words' } }]),
    );
  });
});

describe('deleting', () => {
  it('announces it, then empties every edit and the message, and goes on where it stopped', async () => {
    const id = await sent('one');
    await chats.send(R, { kind: 'edit', target: id, text: 'two' });
    await until(() => expect(items()[0]).toMatchObject({ isEdited: true, delivery: 'sent' }));
    server.writes.length = 0;
    const redactions = () => server.writes.filter((w) => w.path.includes('/redact/'));

    server.answer = (path) =>
      path.includes(`/redact/${encodeURIComponent(id)}`) ? refusal(500) : null;
    await expect(chats.deleteForEveryone(R, id)).rejects.toThrow();
    await until(() => expect(items()[0]?.body).toEqual({ kind: 'text', text: 'one' }));
    expect(redactions()).toHaveLength(2);
    server.answer = () => null;
    await chats.deleteForEveryone(R, id);
    await until(() => expect(items()).toMatchObject([{ eventId: id, body: { kind: 'deleted' } }]));
    expect(redactions()).toHaveLength(3);
    expect(redactions().at(-1)?.path).toContain(id);
    // The announcement went out once.
    expect(server.writes.filter((w) => w.path.includes('/send/'))).toHaveLength(1);
    for (const { body } of redactions()) expect(body).toEqual({});
  });

  it('is refused for what somebody else wrote', async () => {
    const id = server.add(R, { type: 'm.room.encrypted', sender: BEN, content: {} });
    await until(() => expect(items()).toHaveLength(1));
    await expect(chats.deleteForEveryone(R, id)).rejects.toMatchObject({ code: 'not_yours' });
    const edit = chats.send(R, { kind: 'edit', target: id, text: 'x' });
    await expect(edit).rejects.toMatchObject({ code: 'not_yours' });
  });
});

describe('reactions', () => {
  it('are taken back by pressing them again', async () => {
    const id = await sent('one');
    await chats.react(R, id, 'heart');
    await until(() =>
      expect(items()[0]?.reactions).toEqual([{ reaction: 'heart', userIds: [ANN] }]),
    );
    await chats.react(R, id, 'heart');
    await until(() => expect(items()[0]?.reactions).toEqual([]));
    expect(server.writes.at(-1)?.path).toContain('/redact/');
  });
});

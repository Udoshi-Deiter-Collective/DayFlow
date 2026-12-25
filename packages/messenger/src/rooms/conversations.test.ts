import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SendBlock } from '../contract.js';
import { createObservable } from '../observable.js';
import { silenceGlobalLoggers } from '../session/silent-loggers.js';
import { createConversations, type OpenedConversations } from './conversations.js';
import { ANN, BEN, type FakeHomeserver, startHomeserver } from './homeserver.test-support.js';

const R = '!one:test';
let server: FakeHomeserver;
let chats: OpenedConversations;

const items = () => chats.timeline(R).getSnapshot();
const until = (check: () => void) => vi.waitFor(check, { timeout: 4_000, interval: 10 });
const sent = async (text: string): Promise<string> => {
  await chats.send(R, { kind: 'text', text });
  await until(() => expect(items().at(-1)).toMatchObject({ body: { text }, delivery: 'sent' }));
  return items().at(-1)?.eventId ?? '';
};

beforeEach(async () => {
  silenceGlobalLoggers();
  server = await startHomeserver();
  chats = createConversations({
    ...{ matrix: server.matrix, now: Date.now },
    ownBlock: createObservable<SendBlock | null>(null),
  });
  server.addRoom(R, 'direct', [ANN, BEN]);
  await server.matrix.startClient({ initialSyncLimit: 30 });
  await until(() => expect(chats.list.getSnapshot()[0]?.blockedBy).toBeNull());
});
afterEach(() => server.matrix.stopClient());

describe('sending', () => {
  it('says that a message was not sent, and sends it on request', async () => {
    server.answer = () => Response.json({ errcode: 'M_FORBIDDEN' }, { status: 403 });
    const key = await chats.send(R, { kind: 'text', text: 'later' });
    await until(() => expect(items()).toMatchObject([{ key, delivery: 'not_sent' }]));
    server.answer = () => null;
    await chats.retry(key);
    await until(() => expect(items()).toMatchObject([{ key, delivery: 'sent' }]));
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
      path.includes(`/redact/${encodeURIComponent(id)}`)
        ? Response.json({ errcode: 'M_UNKNOWN' }, { status: 500 })
        : null;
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

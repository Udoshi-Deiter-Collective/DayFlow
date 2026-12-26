import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMessengerHarness, type MessengerHarness } from '../messenger/test-harness.js';

/** An encrypted chat takes nothing that the server can read. */

const ROOM = 'a'.repeat(24);
let h: MessengerHarness;
let files: string;
let posted: string[];
let marked: boolean[];
let members: string[];
let encrypted: boolean;
let sealedRows: { id: string; roomId: string; size: number }[];

beforeEach(async () => {
  files = await mkdtemp(join(tmpdir(), 'df-enc-'));
  posted = [];
  marked = [];
  members = [];
  encrypted = false;
  sealedRows = [];
});
afterEach(async () => {
  await h?.app.close();
  await rm(files, { recursive: true, force: true });
});

const start = async (env: Record<string, string>) => {
  h = await createMessengerHarness({
    env: {
      DAYFLOW_MATRIX_PLAINTEXT: '1',
      DAYFLOW_MATRIX_OPEN_DIRECTORY: '1',
      DAYFLOW_CHAT_TRANSPORT: 'matrix',
      DAYFLOW_CHAT_FILES_DIR: files,
      ...env,
    },
    options: {
      chatStore: {
        members: async () => members,
        isEncrypted: async () => encrypted,
        addSealedFile: async (roomId: string, _by: string, file: { id: string; size: number }) => {
          sealedRows.push({ roomId, ...file });
        },
        hasSealedFile: async (roomId: string, id: string) =>
          sealedRows.some((f) => f.roomId === roomId && f.id === id),
        file: async (id: string) => {
          const found = sealedRows.find((f) => f.id === id);
          return found
            ? { id, name: 'file', mime: 'application/octet-stream', size: found.size }
            : null;
        },
        setMatrixRoom: async (_room: string, id: string, isEncrypted: boolean) => {
          marked.push(isEncrypted);
          return id;
        },
        post: async () => {
          posted.push('post');
          throw new Error('stored');
        },
      } as never,
    },
  });
  const ann = await h.signIn('ann@example.test', { ageBand: null });
  members = [ann.accountId];
  const headers = { authorization: `Bearer ${ann.accessToken}` };
  return {
    text: () =>
      h.app.inject({
        method: 'POST',
        url: `/v1/chat/rooms/${ROOM}/messages`,
        headers,
        payload: { text: 'readable', clientId: crypto.randomUUID() },
      }),
    file: () =>
      h.app.inject({
        method: 'POST',
        url: `/v1/chat/rooms/${ROOM}/files?name=a.txt&clientId=${crypto.randomUUID()}`,
        headers: { ...headers, 'content-type': 'text/plain' },
        payload: 'readable',
      }),
    sealed: (bytes: string) =>
      h.app.inject({
        method: 'POST',
        url: `/v1/chat/rooms/${ROOM}/sealed`,
        headers: { ...headers, 'content-type': 'application/octet-stream' },
        payload: bytes,
      }),
    link: (fileId: string) =>
      h.app.inject({
        method: 'GET',
        url: `/v1/chat/rooms/${ROOM}/sealed/${fileId}`,
        headers,
      }),
    leave: () => {
      members = [];
    },
    setRoom: () =>
      h.app.inject({
        method: 'PUT',
        url: `/v1/chat/rooms/${ROOM}/matrix`,
        headers,
        payload: { matrixRoomId: '!r:localhost', encrypted: true },
      }),
  };
};

describe('an encrypted chat', () => {
  it('takes no readable words or files', async () => {
    const api = await start({ DAYFLOW_CHAT_ENCRYPTION: '1' });
    encrypted = true;
    for (const send of [api.text, api.file]) {
      const res = await send();
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('ENCRYPTED_CHAT');
    }
    expect(posted).toEqual([]);
    expect(await readdir(files)).toEqual([]);
  });

  it('stays closed to them after encryption is switched off again', async () => {
    const api = await start({});
    encrypted = true;
    expect((await api.text()).statusCode).toBe(409);
  });

  it('is marked only where encryption is on', async () => {
    await (await start({ DAYFLOW_CHAT_ENCRYPTION: '1' })).setRoom();
    await h.app.close();
    await (await start({})).setRoom();
    expect(marked).toEqual([true, false]);
  });

  it('keeps sealed files as bytes, for members to fetch by ranges, and posts nothing', async () => {
    const api = await start({ DAYFLOW_CHAT_ENCRYPTION: '1' });
    encrypted = true;
    const stored = await api.sealed('0123456789');
    expect(stored.statusCode).toBe(200);
    const { id } = stored.json();
    expect(await readdir(files)).toEqual([id]);
    const { url } = (await api.link(id)).json();
    const part = await h.app.inject({ method: 'GET', url, headers: { range: 'bytes=2-4' } });
    expect(part.statusCode).toBe(206);
    expect(part.body).toBe('234');
    expect(part.headers['content-type']).toBe('application/octet-stream');
    expect(posted).toEqual([]);
    expect((await api.link('nothing-here')).statusCode).toBe(404);
    api.leave();
    expect((await api.link(id)).statusCode).toBe(404);
    expect((await api.sealed('x')).statusCode).toBe(404);
  });

  it('is the only kind of chat that takes sealed files', async () => {
    const api = await start({ DAYFLOW_CHAT_ENCRYPTION: '1' });
    expect((await api.sealed('x')).statusCode).toBe(409);
    expect(await readdir(files)).toEqual([]);
  });
});

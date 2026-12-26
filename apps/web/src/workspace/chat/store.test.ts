import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  send: vi.fn(),
  upload: vi.fn(),
  uploadSealed: vi.fn(async () => ({ id: 'f1' })),
  rooms: vi.fn(),
}));
vi.mock('./api', async (original) => ({
  ...(await original<typeof import('./api')>()),
  upload: api.upload,
  uploadSealed: api.uploadSealed,
  chatApi: {
    directory: async () => ({ me: 'ann', transport: 'matrix', encryption: true, people: [] }),
    rooms: api.rooms,
    messages: async () => ({ messages: [] }),
    send: api.send,
  },
}));
// Matrix never answers: the time before it connects, or while it cannot.
vi.mock('./matrix/connect', () => ({ connectMatrixTransport: () => new Promise(() => undefined) }));
vi.mock('./crypto/open', () => ({ prepareStreaming: () => undefined }));

import { createChatStore } from './store';

const room = (encrypted: boolean) => ({
  id: 'r1',
  isGroup: false,
  title: null,
  members: ['ann', 'ben'],
  unread: 0,
  lastAt: '2026-01-01T00:00:00.000Z',
  last: null,
  matrixRoomId: '!a:x',
  ...(encrypted && { encrypted: true }),
});

beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  });
  vi.stubGlobal('document', {
    hidden: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  });
  // The relay's stream, open and silent.
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream()));
  api.send.mockReset();
  api.upload.mockReset();
});
afterEach(() => vi.unstubAllGlobals());

const started = async (encrypted: boolean) => {
  api.rooms.mockResolvedValue({ rooms: [room(encrypted)] });
  const store = createChatStore(() => 'token');
  await vi.waitFor(() => expect(store.getSnapshot().rooms).toHaveLength(1));
  return store;
};

describe('an encrypted chat before Matrix answers', () => {
  it('sends no words to the relay', async () => {
    const store = await started(true);
    await expect(store.send('r1', 'ward four')).rejects.toThrow('encrypted');
    expect(api.send).not.toHaveBeenCalled();
    store.dispose();
  });

  it('sends no readable file, also when the server now says it is not encrypted', async () => {
    (await started(true)).dispose();
    const store = await started(false);
    await expect(store.send('r1', 'ward four')).rejects.toThrow('encrypted');
    store.sendFile('r1', new File(['ward four'], 'note.txt'));
    await vi.waitFor(() => expect(store.getSnapshot().uploads[0]?.error).toBeTruthy());
    expect(api.send).not.toHaveBeenCalled();
    expect(api.upload).not.toHaveBeenCalled();
    store.dispose();
  });
});

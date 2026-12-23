import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type {
  ContentChange,
  ContentClient,
  ContentStatus,
} from '../../content-host/content-client';
import { PAGE_FORMAT } from '../../content-host/page-types';
import { createBodySession, createBodySessions } from './bodySession';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

/** A stand-in database holding one body. */
const createServer = () => {
  const stored = new Y.Doc();
  const listeners = new Set<(c: ContentChange) => void>();
  const saves: { opId: string; update: Uint8Array }[] = [];
  const state = {
    status: 'ready' as ContentStatus,
    failing: false,
    formatVersion: 1,
    gate: null as Promise<void> | null,
  };
  const emit = (c: ContentChange): void => {
    for (const fn of [...listeners]) fn(c);
  };
  const request = vi.fn(async (type: string, payload: unknown): Promise<unknown> => {
    const p = payload as { since: Uint8Array | null; opId: string; update: Uint8Array };
    if (state.failing) throw new Error('no answer');
    if (type === 'page-read') {
      return {
        update: Y.encodeStateAsUpdate(stored, p.since ?? undefined),
        formatVersion: state.formatVersion,
      };
    }
    await state.gate;
    saves.push({ opId: p.opId, update: p.update });
    Y.applyUpdate(stored, p.update);
    emit({ scope: 'guest', topic: 'body', id: 'p1' });
    return { recordChanged: false };
  });
  const client: ContentClient = {
    status: () => state.status,
    request: request as unknown as ContentClient['request'],
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    dispose: () => {},
  };
  return { client, stored, saves, state, emit, request, listeners };
};
const words = (doc: Y.Doc): string => doc.getText('t').toString();
const type = (doc: Y.Doc, text: string): void => doc.getText('t').insert(words(doc).length, text);

describe('body session', () => {
  let server: ReturnType<typeof createServer>;
  const open = async () => {
    const s = createBodySession(server.client, 'guest', 'p1');
    await settle();
    return s;
  };
  beforeEach(() => {
    vi.useFakeTimers();
    server = createServer();
  });
  afterEach(() => vi.useRealTimers());

  it('loads the stored text without saving it back', async () => {
    type(server.stored, 'hello');
    const s = await open();
    expect(words(s.doc)).toBe('hello');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.saves).toEqual([]);
    expect(s.getState()).toEqual({ save: 'saved', readOnly: false });
  });

  it('saves a burst of typing once, shortly after it ends', async () => {
    const s = await open();
    for (const c of 'abc') type(s.doc, c);
    expect(s.getState().save).toBe('saving');
    await vi.advanceTimersByTimeAsync(599);
    expect(server.saves).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(server.saves).toHaveLength(1);
    expect(words(server.stored)).toBe('abc');
    expect(s.getState().save).toBe('saved');
  });

  it('saves at least every 5 seconds during steady typing', async () => {
    const s = await open();
    for (let i = 0; i < 12; i++) {
      type(s.doc, 'x');
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(server.saves.length).toBeGreaterThanOrEqual(1);
  });

  it('resends a failed save with the same id, then what was typed meanwhile', async () => {
    const s = await open();
    server.state.failing = true;
    type(s.doc, 'one ');
    await vi.advanceTimersByTimeAsync(600);
    expect(s.getState().save).toBe('failed');
    const first = server.request.mock.calls.at(-1)?.[1] as { opId: string };
    type(s.doc, 'two');
    server.state.failing = false;
    await s.flush();
    expect(server.saves.map((x) => x.opId)[0]).toBe(first.opId);
    expect(server.saves).toHaveLength(2);
    expect(words(server.stored)).toBe('one two');
  });

  it('retries by itself', async () => {
    const s = await open();
    server.state.failing = true;
    type(s.doc, 'x');
    await vi.advanceTimersByTimeAsync(600);
    server.state.failing = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(words(server.stored)).toBe('x');
    expect(s.hasUnsaved()).toBe(false);
  });

  it('takes in another tab’s edit and keeps its own', async () => {
    const s = await open();
    type(s.doc, 'mine');
    type(server.stored, 'theirs');
    server.emit({ scope: 'guest', topic: 'body', id: 'p1' });
    await settle();
    expect(words(s.doc)).toContain('mine');
    expect(words(s.doc)).toContain('theirs');
    await vi.advanceTimersByTimeAsync(600);
    expect(words(server.stored)).toBe(words(s.doc));
  });

  it('is read-only for a page from a newer version', async () => {
    server.state.formatVersion = PAGE_FORMAT + 1;
    type(server.stored, 'newer');
    const s = await open();
    expect(s.getState().readOnly).toBe(true);
    // The editor may strip what it does not know from the copy it was given; nothing is sent.
    s.doc.getText('t').delete(0, 5);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(server.saves).toEqual([]);
    expect(s.hasUnsaved()).toBe(false);
  });

  it('switches to a copy when a page becomes newer while it is open', async () => {
    type(server.stored, 'old ');
    const s = await open();
    const before = s.doc;
    server.state.formatVersion = PAGE_FORMAT + 1;
    type(server.stored, 'new');
    server.emit({ scope: 'guest', topic: 'body', id: 'p1' });
    await settle();
    expect(s.getState().readOnly).toBe(true);
    expect(s.doc).not.toBe(before);
    expect(words(s.doc)).toBe('old new');
    expect(words(before)).toBe('old ');
  });

  it('reports a page that did not load, and loads it on retry', async () => {
    server.state.failing = true;
    const s = await open();
    expect(s.getState().save).toBe('load-failed');
    server.state.failing = false;
    await s.flush();
    expect(s.getState().save).toBe('saved');
  });

  it('keeps a closed page alive until its text is stored, and reuses it if reopened', async () => {
    const sessions = createBodySessions(() => server.client);
    const s = sessions.acquire('guest', 'p1');
    await settle();
    server.state.failing = true;
    type(s.doc, 'unsaved');
    sessions.release('guest', 'p1');
    await settle();
    expect(sessions.hasUnsaved()).toBe(true);
    expect(sessions.acquire('guest', 'p1')).toBe(s);
    sessions.release('guest', 'p1');
    server.state.failing = false;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(words(server.stored)).toBe('unsaved');
    expect(sessions.hasUnsaved()).toBe(false);
    expect(server.listeners.size).toBe(0);
  });

  it('saves every open page on request, and says when it could not', async () => {
    const server = createServer();
    const sessions = createBodySessions(() => server.client);
    const s = sessions.acquire('guest', 'p1');
    await settle();
    type(s.doc, 'last words');
    await sessions.flushAll();
    expect(words(server.stored)).toBe('last words');
    expect(sessions.hasUnsaved()).toBe(false);
    server.state.failing = true;
    type(s.doc, 'more ');
    await sessions.flushAll();
    expect(sessions.hasUnsaved()).toBe(true);
  });
});

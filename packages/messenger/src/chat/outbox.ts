import type { OutgoingContent } from '../contract.js';
import { MessengerError } from '../errors.js';
import type { ChatStore } from './chat-store.js';
import { isFileSize, readFileSource, type SentFile } from './files.js';

/** A file gets here only after its upload is complete. */
export type WaitingContent = OutgoingContent | SentFile;

export interface OutboxEntry {
  /** Also the ID inside the message and of the transaction. */
  readonly id: string;
  readonly roomId: string;
  readonly content: WaitingContent;
  readonly writtenAt: number;
  readonly state: 'waiting' | 'failed';
  /** In which order they were written, on every clock. */
  readonly order: number;
}

/**
 * `done`: the server has confirmed it. `later`: nothing is known, or it is not its turn yet.
 * `refused`: a repeat would not help by itself.
 */
export type SendResult =
  | { readonly kind: 'done' | 'refused'; readonly afterMs?: undefined }
  | { readonly kind: 'later'; readonly afterMs?: number };

export interface OutboxOptions {
  readonly store: Pick<ChatStore, 'all' | 'put' | 'remove'>;
  /** Must find out by itself whether an earlier try has arrived. */
  readonly send: (entry: OutboxEntry) => Promise<SendResult>;
  readonly now: () => number;
  readonly onChange: (roomId: string) => void;
}

export interface Outbox {
  /** Of one chat, in the order they were written. */
  of(roomId: string): readonly OutboxEntry[];
  /** In all chats. */
  count(): number;
  isSending(id: string): boolean;
  /** Resolves with its ID once it is stored. */
  add(id: string, roomId: string, content: WaitingContent): Promise<void>;
  retry(id: string): Promise<void>;
  discard(id: string): Promise<void>;
  /** I have left this chat: nothing of it can be sent any more. */
  forget(roomId: string): Promise<void>;
  /** Something has changed, so that what waits may go out now. */
  wake(roomId?: string): void;
  /** Sends nothing before. */
  start(): void;
  stop(): void;
}

const FIRST_PAUSE_MS = 2_000;
const LONGEST_PAUSE_MS = 60_000;

type Check = (value: unknown) => boolean;
const isText: Check = (v) => typeof v === 'string';

function readEntry(value: unknown): OutboxEntry | null {
  if (typeof value !== 'object' || value === null) return null;
  const entry = value as OutboxEntry;
  const { content } = entry;
  const isFile = (file: Partial<SentFile>): boolean =>
    isText(file.name) && isFileSize(file.size) && readFileSource(file.source) !== null;
  const isContent =
    typeof content === 'object' &&
    content !== null &&
    isText(content.text) &&
    (content.kind === 'text' ||
      (content.kind === 'edit' && isText(content.target)) ||
      (content.kind === 'file' && isFile(content)));
  const isEntry = isText(entry.id) && isText(entry.roomId) && Number.isFinite(entry.order);
  return isContent && isEntry ? entry : null;
}

interface Turn {
  readonly isRunning: boolean;
  /** Woken while it ran: what it saw may be old. */
  readonly isWoken: boolean;
  /** The server has said when it will listen again. */
  readonly isHeld: boolean;
  readonly pauseMs: number;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
}
const RESTING: Turn = {
  ...{ isRunning: false, isWoken: false, isHeld: false },
  ...{ pauseMs: FIRST_PAUSE_MS, timer: undefined },
};

export function createOutbox({ store, send, now, onChange }: OutboxOptions): Outbox {
  const turns = new Map<string, Turn>();
  /** Confirmed, also if the disk refused to forget them. */
  const done = new Set<string>();
  const sending = new Set<string>();
  let isStarted = false;
  let lastOrder = 0;

  const all = (): readonly OutboxEntry[] =>
    [...store.all('outbox').values()]
      .flatMap((value) => readEntry(value) ?? [])
      .filter(({ id }) => !done.has(id))
      .sort((a, b) => a.order - b.order);
  const of = (roomId: string) => all().filter((entry) => entry.roomId === roomId);
  const turnOf = (roomId: string): Turn => turns.get(roomId) ?? RESTING;
  const change = (roomId: string, over: Partial<Turn>): void =>
    void turns.set(roomId, { ...turnOf(roomId), ...over });

  /** One message. True: the next one may go. */
  const sendFirst = async (roomId: string): Promise<boolean> => {
    const entry = of(roomId)[0];
    // Whatever was written later must not overtake one that failed.
    if (entry === undefined || entry.state === 'failed') return false;
    sending.add(entry.id);
    onChange(roomId);
    const result = await send(entry).catch((): SendResult => ({ kind: 'later' }));
    sending.delete(entry.id);
    if (!store.all('outbox').has(entry.id)) return true; // forgotten meanwhile
    if (result.kind === 'done') {
      done.add(entry.id);
      await store.remove('outbox', entry.id).catch(() => undefined);
      change(roomId, { pauseMs: FIRST_PAUSE_MS });
    } else if (result.kind === 'refused') {
      await store.put('outbox', entry.id, { ...entry, state: 'failed' });
    } else if (isStarted) {
      const { pauseMs } = turnOf(roomId);
      change(roomId, {
        pauseMs: Math.min(LONGEST_PAUSE_MS, pauseMs * 2),
        isHeld: result.afterMs !== undefined,
        timer: setTimeout(() => {
          change(roomId, { isHeld: false });
          void run(roomId);
        }, result.afterMs ?? pauseMs),
      });
    }
    onChange(roomId);
    return result.kind === 'done';
  };

  const run = async (roomId: string): Promise<void> => {
    if (!isStarted || turnOf(roomId).isHeld) return;
    if (turnOf(roomId).isRunning) return change(roomId, { isWoken: true });
    clearTimeout(turnOf(roomId).timer);
    change(roomId, { isRunning: true, isWoken: false });
    let goesOn = true;
    while (isStarted && goesOn) goesOn = await sendFirst(roomId).catch(() => false);
    const { isWoken } = turnOf(roomId);
    change(roomId, { isRunning: false });
    if (isWoken) await run(roomId);
  };
  const wake = (roomId?: string): void => {
    const rooms = roomId === undefined ? new Set(all().map((e) => e.roomId)) : [roomId];
    for (const id of rooms) {
      change(id, { pauseMs: FIRST_PAUSE_MS });
      void run(id);
    }
  };
  const failed = (id: string): OutboxEntry => {
    const entry = all().find((e) => e.id === id);
    if (entry?.state !== 'failed') throw new MessengerError('not_waiting');
    return entry;
  };

  return {
    of,
    count: () => all().length,
    wake,
    isSending: (id) => sending.has(id),
    add: async (id, roomId, content) => {
      // Known before it is stored, because the next one may be written meanwhile.
      const order = Math.max(lastOrder, ...all().map((e) => e.order)) + 1;
      lastOrder = order;
      const entry: OutboxEntry = {
        ...{ id, roomId, content, order },
        ...{ writtenAt: now(), state: 'waiting' },
      };
      await store.put('outbox', id, entry);
      onChange(roomId);
      wake(roomId);
    },
    retry: async (id) => {
      const entry = failed(id);
      await store.put('outbox', id, { ...entry, state: 'waiting' });
      onChange(entry.roomId);
      wake(entry.roomId);
    },
    discard: async (id) => {
      const { roomId } = failed(id);
      await store.remove('outbox', id);
      onChange(roomId);
      wake(roomId);
    },
    forget: async (roomId) => {
      for (const { id } of of(roomId)) await store.remove('outbox', id);
      onChange(roomId);
    },
    start: () => {
      if (isStarted) return;
      isStarted = true;
      wake();
    },
    stop: () => {
      isStarted = false;
      for (const { timer } of turns.values()) clearTimeout(timer);
    },
  };
}

/**
 * Encryption keys must have one writer, so of the tabs of a browser only one runs Matrix. The others
 * ask it, and one of them takes over when it goes.
 */

import type { Message } from '../api';
import type { MessageTransport } from '../transport';
import type { MatrixListeners } from './transport';

export interface TabLocks {
  /** Runs `work` now if no tab holds the lock, and says whether it does. */
  ifFree(work: () => Promise<void>): Promise<boolean>;
  /** Runs `work` when the lock comes free. */
  wait(work: () => Promise<void>): void;
}

export const browserLocks = (name: string): TabLocks => ({
  ifFree: (work) =>
    new Promise((resolve) => {
      void navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
        resolve(lock !== null);
        if (lock) await work();
      });
    }),
  wait: (work) => void navigator.locks.request(name, work),
});

/** A request that gets no answer in this time is given up. */
const ANSWER_MS = 120_000;

type Method =
  | 'rooms'
  | 'createRoom'
  | 'messages'
  | 'send'
  | 'react'
  | 'seals'
  | 'sendSealed'
  | 'read'
  | 'shared'
  | 'membersAdded'
  | 'keyStatus'
  | 'saveRecoveryKey'
  | 'unlock'
  | 'startAgain'
  | 'approve';

type Wire =
  | { kind: 'hello' }
  | { kind: 'ready'; leader: string }
  | { kind: 'call'; from: string; id: number; method: Method; args: unknown[] }
  | {
      kind: 'result';
      to: string;
      id: number;
      value?: unknown;
      error?: { message: string; code?: unknown };
    }
  | { kind: 'event'; event: keyof MatrixListeners; value: unknown };

export interface ShareOptions {
  readonly name: string;
  readonly locks: TabLocks;
  readonly listeners: MatrixListeners;
  /** Numbers a message the same way in every tab. */
  readonly fromRelay: (message: Message) => Message;
  readonly create: (listeners: MatrixListeners) => Promise<MessageTransport>;
}

interface Waiting {
  readonly send: () => void;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  /** The leader it was sent to. */
  to: string | null;
}

export async function shareAcrossTabs(options: ShareOptions): Promise<MessageTransport> {
  const { name, locks, listeners, create } = options;
  const channel = new BroadcastChannel(name);
  const me = crypto.randomUUID();
  const waiting = new Map<number, Waiting>();
  let real: MessageTransport | null = null;
  let leader: string | null = null;
  let isClosed = false;
  let letGo: () => void = () => undefined;
  let count = 0;

  const post = (message: Wire): void => {
    if (!isClosed) channel.postMessage(message);
  };

  /** What this tab's Matrix says goes to this tab and to the others. */
  const tell = <E extends keyof MatrixListeners>(event: E) =>
    ((value: never) => {
      (listeners[event] as (v: never) => void)(value);
      post({ kind: 'event', event, value });
    }) as MatrixListeners[E];

  const lead = async (): Promise<() => Promise<void>> => {
    const held = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    real = await create({
      message: tell('message'),
      changed: tell('changed'),
      rooms: tell('rooms'),
      health: tell('health'),
      approval: tell('approval'),
    });
    leader = me;
    post({ kind: 'ready', leader: me });
    return () => held;
  };

  const serve = async (call: Extract<Wire, { kind: 'call' }>): Promise<void> => {
    const answer = { kind: 'result' as const, to: call.from, id: call.id };
    try {
      const method = real?.[call.method] as ((...a: unknown[]) => Promise<unknown>) | undefined;
      if (!method) return;
      post({ ...answer, value: await method(...call.args) });
    } catch (error) {
      const { message, code } = error as { message?: string; code?: unknown };
      post({ ...answer, error: { message: message ?? 'Failed', code } });
    }
  };

  channel.onmessage = ({ data }: MessageEvent<Wire>) => {
    if (real) {
      if (data.kind === 'hello') post({ kind: 'ready', leader: me });
      if (data.kind === 'call') void serve(data);
      return;
    }
    if (data.kind === 'ready') {
      leader = data.leader;
      for (const [id, one] of waiting) {
        // What an earlier leader was asked may have been done. It is not asked twice.
        if (one.to === null) one.send();
        else if (one.to !== leader) {
          waiting.delete(id);
          one.reject(new Error('The chat moved to another tab. Try again.'));
        }
      }
    } else if (data.kind === 'event') {
      (listeners[data.event] as (v: unknown) => void)(data.value);
    } else if (data.kind === 'result' && data.to === me) {
      const one = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.error)
        one?.reject(Object.assign(new Error(data.error.message), { code: data.error.code }));
      else one?.resolve(data.value);
    }
  };

  let failed: unknown;
  let started: () => void = () => undefined;
  const first = new Promise<void>((resolve) => {
    started = resolve;
  });
  const isLeader = await locks.ifFree(async () => {
    try {
      const held = await lead();
      started();
      await held();
    } catch (error) {
      failed = error;
      started();
    }
  });
  if (isLeader) {
    await first;
    if (failed) {
      channel.close();
      throw failed;
    }
  } else {
    post({ kind: 'hello' });
    locks.wait(async () => {
      if (isClosed) return;
      try {
        const held = await lead();
        // This tab's lists were numbered by the one that went: load them again.
        listeners.rooms();
        await held();
      } catch {
        listeners.health(false);
      }
    });
  }

  const call = (method: Method, args: unknown[]): Promise<unknown> => {
    if (real) return (real[method] as (...a: unknown[]) => Promise<unknown>)(...args);
    return new Promise((resolve, reject) => {
      const id = ++count;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('The chat is not answering'));
      }, ANSWER_MS);
      const one: Waiting = {
        to: null,
        send: () => {
          one.to = leader;
          post({ kind: 'call', from: me, id, method, args });
        },
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      waiting.set(id, one);
      if (leader) one.send();
    });
  };

  const through =
    <M extends Method>(method: M) =>
    (...args: Parameters<MessageTransport[M]>) =>
      call(method, args) as ReturnType<MessageTransport[M]>;

  return {
    rooms: through('rooms'),
    createRoom: through('createRoom'),
    messages: through('messages'),
    send: through('send'),
    react: through('react'),
    seals: through('seals'),
    sendSealed: through('sendSealed'),
    read: through('read'),
    shared: through('shared'),
    membersAdded: through('membersAdded'),
    keyStatus: through('keyStatus'),
    saveRecoveryKey: through('saveRecoveryKey'),
    unlock: through('unlock'),
    startAgain: through('startAgain'),
    approve: through('approve'),
    fromRelay: (message) => real?.fromRelay(message) ?? options.fromRelay(message),
    dispose() {
      real?.dispose();
      for (const one of waiting.values()) one.reject(new Error('Closed'));
      waiting.clear();
      isClosed = true;
      channel.close();
      letGo();
    },
  };
}

import type { RelayPort, SessionResult } from './contract.js';

/** Web Locks as far as the package uses them: exclusive, shared, `ifAvailable` and `signal`. */
export function fakeLocks(): Pick<LockManager, 'request'> {
  type Mode = LockMode;
  interface Wait {
    readonly mode: Mode;
    readonly start: () => void;
  }
  const states = new Map<string, { held: Mode[]; waiting: Wait[] }>();
  const free = (held: readonly Mode[], mode: Mode): boolean =>
    held.length === 0 || (mode === 'shared' && held.every((m) => m === 'shared'));

  const request = async (
    name: string,
    options: LockOptions,
    callback: LockGrantedCallback<unknown>,
  ): Promise<unknown> => {
    const state = states.get(name) ?? { held: [], waiting: [] };
    states.set(name, state);
    const mode = options.mode ?? 'exclusive';
    await Promise.resolve();
    if (!free(state.held, mode)) {
      if (options.ifAvailable) return callback(null);
      await new Promise<void>((start, reject) => {
        const wait = { mode, start };
        state.waiting.push(wait);
        const giveUp = (): void => {
          state.waiting = state.waiting.filter((other) => other !== wait);
          reject(options.signal?.reason);
        };
        options.signal?.addEventListener('abort', giveUp);
        if (options.signal?.aborted) giveUp();
      });
    }
    state.held.push(mode);
    try {
      return await callback({ name, mode });
    } finally {
      state.held.splice(state.held.indexOf(mode), 1);
      while (state.waiting[0] && free(state.held, state.waiting[0].mode)) {
        state.waiting.shift()?.start();
        await Promise.resolve();
      }
    }
  };
  return { request: request as LockManager['request'] };
}

export function fakeStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() {
      return values.size;
    },
    key: (index) => [...values.keys()][index] ?? null,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
    removeItem: (key) => void values.delete(key),
    clear: () => values.clear(),
  };
}

export interface FakeRelay extends RelayPort {
  readonly asked: (string | null)[];
}

/** Answers in this order; the last answer repeats. */
export function fakeRelay(...answers: readonly SessionResult[]): FakeRelay {
  const asked: (string | null)[] = [];
  return {
    asked,
    openSession: async (resumeDeviceId) => {
      const answer = answers[Math.min(asked.length, answers.length - 1)];
      asked.push(resumeDeviceId);
      if (answer === undefined) throw new Error('no answer prepared');
      return answer;
    },
    bindIdentityReset: async () => false,
  };
}

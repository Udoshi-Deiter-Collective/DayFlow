import type {
  KeyPath,
  KeyProblem,
  MessengerKeys,
  PathResult,
  Progress,
  Readable,
  RescueResult,
  RestoreResult,
  SendBlock,
} from '../contract.js';
import { MessengerError } from '../errors.js';
import type { LocalState } from '../local/local-state.js';
import { createObservable } from '../observable.js';
import { inspect } from './inspect.js';
import { confirmedKey, type KeyBytes, prepareKey, readKeyText } from './recovery-key.js';
import type { Rescue } from './rescue.js';
import { confirmDevice, fetchBackup, problemWith } from './restore.js';
import { finish, type KeyPathDeps, setUp } from './setup.js';

const FIRST_LOOK_AGAIN_MS = 2_000;
const LONGEST_LOOK_AGAIN_MS = 60_000;

type HasProblem = { readonly kind: 'problem' };

/** The paths that exist so far. The others come with plans 12 and 18. */
export type OpenedKeys = Pick<
  MessengerKeys,
  | 'inspect'
  | 'prepare'
  | 'checkText'
  | 'restore'
  | 'continueRestore'
  | 'rescue'
  | 'settleKeptStores'
  | 'hasKeptStore'
> & {
  run(
    path: Extract<KeyPath, { readonly kind: 'setup' | 'finish' }>,
    ...rest: Parameters<MessengerKeys['run']> extends [unknown, ...infer Rest] ? Rest : never
  ): ReturnType<MessengerKeys['run']>;
};

export interface KeysOptions extends KeyPathDeps {
  readonly local: KeyPathDeps['local'] & Pick<LocalState, 'setRestoring'>;
  /** Resolves after the first sync, when this device's own keys are on the server. */
  readonly whenSynced: Promise<void>;
  readonly rescue: Rescue;
}

export interface RunningKeys {
  readonly keys: OpenedKeys;
  /** Why this device may not send, or null (D-10, D-32). `offline` until the server has answered. */
  readonly ownBlock: Readable<SendBlock | null>;
}

export function createKeys(options: KeysOptions): RunningKeys {
  const { matrix, crypto, local, rescue, scope, stopped, whenSynced } = options;
  const ownBlock = createObservable<SendBlock | null>('offline');
  /** Kept between "paused" and the next try, and until the client closes. */
  let entered: KeyBytes | null = null;
  let isBusy = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const lookAgain = async (waitMs = FIRST_LOOK_AGAIN_MS): Promise<void> => {
    clearTimeout(timer);
    await whenSynced;
    let state = await inspect(matrix, crypto);
    if (state.kind === 'complete' && state.thisDevice === 'unsigned') {
      // It holds the keys, so only the signature is missing. No one needs to be asked for that.
      await crypto.crossSignDevice(matrix.getDeviceId() ?? '').catch(() => undefined);
      state = await inspect(matrix, crypto);
    }
    if (stopped.aborted) return;
    if (state.kind === 'complete') {
      ownBlock.set(state.thisDevice === 'ready' ? null : 'unconfirmed_device');
    } else if (state.kind !== 'no_answer') {
      ownBlock.set('no_recovery_key');
    } else {
      const next = Math.min(LONGEST_LOOK_AGAIN_MS, waitMs * 2);
      timer = setTimeout(() => void lookAgain(next).catch(() => undefined), waitMs);
    }
  };
  stopped.addEventListener('abort', () => {
    clearTimeout(timer);
    entered = null;
  });
  // Rejects only if the client closes before its first sync.
  void lookAgain().catch(() => undefined);

  /** Two paths at once would change the same keys. */
  const alone = async <T>(use: () => Promise<T>, whileBusy: T): Promise<T> => {
    if (isBusy) return whileBusy;
    isBusy = true;
    try {
      await whenSynced;
      return await use();
    } finally {
      isBusy = false;
      await lookAgain().catch(() => undefined);
    }
  };

  const goOn = async (onProgress: Progress): Promise<Exclude<RestoreResult, HasProblem>> => {
    try {
      await local.setRestoring(scope, true);
      if (entered !== null) await confirmDevice(options, entered);
      const kind = await fetchBackup(options, onProgress);
      const saved = await rescue.run();
      if (kind === 'restored') entered = null;
      // What a setup left behind here is void now.
      await local.setRecord(scope, null);
      await local.setRestoring(scope, false);
      return { kind, rescue: saved };
    } catch {
      return { kind: 'paused' };
    }
  };

  const problem = (found: KeyProblem) => ({ kind: 'problem', problem: found }) as const;
  return {
    ownBlock,
    keys: {
      inspect: async () => {
        await whenSynced;
        return inspect(matrix, crypto);
      },
      prepare: () => prepareKey(crypto),
      run: async (path, prepared, onStep) => {
        const key = confirmedKey(prepared);
        if (key === null) return { kind: 'refused' };
        const run = path.kind === 'setup' ? setUp : finish;
        return alone<PathResult>(
          async () => {
            const result = await run(options, key, onStep);
            if (result !== 'done') return result;
            // The key works by now. To finish again repeats only the test and the rescue.
            return rescue.run().then(
              (saved) => ({ kind: 'done', variant: 'setup', rescue: saved }),
              () => ({ kind: 'uncertain' }),
            );
          },
          { kind: 'refused' },
        );
      },
      checkText: (text) => {
        const read = readKeyText(text);
        return read.kind === 'key' ? null : read.problem;
      },
      restore: async (text, onProgress) => {
        const read = readKeyText(text);
        if (read.kind === 'problem') return problem(read.problem);
        return alone(
          async () => {
            const found = await problemWith(options, read.bytes).catch(
              (): KeyProblem => ({ kind: 'no_answer' }),
            );
            if (found !== null) return problem(found);
            entered = read.bytes;
            return goOn(onProgress);
          },
          problem({ kind: 'no_answer' }),
        );
      },
      continueRestore: async (onProgress) =>
        (await alone(() => goOn(onProgress), { kind: 'paused' } as const)).kind,
      rescue: () =>
        alone<RescueResult | null>(() => rescue.run(), null).then((result) => {
          if (result === null) throw new MessengerError('no_answer');
          return result;
        }),
      settleKeptStores: () => rescue.settle(),
      hasKeptStore: rescue.hasKeptStore,
    },
  };
}

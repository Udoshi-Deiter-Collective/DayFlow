import type {
  BackupState,
  KeyProblem,
  MessengerKeys,
  NewKeyConditions,
  PathResult,
  Progress,
  Readable,
  RescueResult,
  RestoreResult,
  Resume,
  SendBlock,
} from '../contract.js';
import { MessengerError } from '../errors.js';
import type { LocalState } from '../local/local-state.js';
import { createObservable } from '../observable.js';
import { findOut, inspect, marksOf } from './inspect.js';
import { conditionsNow, type NewKeyDeps, newKey, newKeyRule } from './new-key.js';
import { confirmedKey, type KeyBytes, prepareKey, readKeyText } from './recovery-key.js';
import type { Rescue } from './rescue.js';
import { confirmDevice, fetchBackup, problemWith } from './restore.js';
import { type Judged, judge, UNREADABLE } from './resume.js';
import { type BackupRule, type Ended, finish, type OnStep, ruleFor, setUp } from './setup.js';
import { startAgain } from './start-again.js';

const FIRST_LOOK_AGAIN_MS = 2_000;
const LONGEST_LOOK_AGAIN_MS = 60_000;

type HasProblem = { readonly kind: 'problem' };

export interface KeysOptions extends NewKeyDeps {
  readonly local: NewKeyDeps['local'] & Pick<LocalState, 'setRestoring' | 'setUnopenable'>;
  /** Resolves after the first sync, when this device's own keys are on the server. */
  readonly whenSynced: Promise<void>;
  readonly rescue: Rescue;
  readonly backupState: Readable<BackupState>;
}

export interface RunningKeys {
  readonly keys: MessengerKeys;
  /** Why this device may not send, or null (D-10, D-32). `offline` until the server has answered. */
  readonly ownBlock: Readable<SendBlock | null>;
  /** Something outside the paths changed what this device is, for example a comparison of emoji. */
  readonly lookAgain: () => void;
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
      const { kind, version, unopenable } = await fetchBackup(options, onProgress);
      const saved = await rescue.run();
      if (kind === 'restored') {
        entered = null;
        // "Someone may have seen my key" is open only to a device that has all of the backup.
        if (version !== null) await local.setUnopenable(scope, { version, count: unopenable });
      }
      // What a setup left behind here is void now.
      await local.setRecord(scope, null);
      await local.setRestoring(scope, false);
      return { kind, rescue: saved };
    } catch {
      return { kind: 'paused' };
    }
  };

  /** A change that stopped half way goes on by the rule of the path that began it. */
  const ruleOfRecord = async (): Promise<BackupRule> => {
    const record = await local.record(scope);
    if (record?.path === 'start_again') return ruleFor({ kind: 'start_again' });
    if (record?.path === 'new_key' && record.reason !== null) {
      return newKeyRule(options, record.reason, false);
    }
    return ruleFor({ kind: 'setup' });
  };
  const walk = async (
    path: Parameters<MessengerKeys['run']>[0],
    key: KeyBytes,
    onStep: OnStep,
  ): Promise<Ended> => {
    switch (path.kind) {
      case 'setup':
        return setUp(options, key, onStep);
      case 'finish':
        return finish(
          options,
          key,
          await ruleOfRecord().catch(() => ruleFor({ kind: 'setup' })),
          onStep,
        );
      case 'new_key':
        return newKey(options, key, path.reason, onStep);
      case 'start_again':
        return startAgain(options, key, path.permissionId, onStep);
    }
  };
  /** Fresh answers, with the signature of this device added if only that is missing. */
  const judged = async (record: Parameters<typeof judge>[0]): Promise<Judged> => {
    const fresh = () => findOut(matrix, crypto).catch(() => null);
    let found = await fresh();
    if (found?.state.kind === 'complete' && found.state.thisDevice === 'unsigned') {
      await crypto.crossSignDevice(matrix.getDeviceId() ?? '').catch(() => undefined);
      found = await fresh();
    }
    return judge(
      record,
      found === null ? null : { state: found.state, marks: marksOf(found.answers) },
    );
  };
  const NO_ANSWER: Judged = { kind: 'no_answer' };

  const problem = (found: KeyProblem) => ({ kind: 'problem', problem: found }) as const;
  return {
    ownBlock,
    lookAgain: () => void lookAgain().catch(() => undefined),
    keys: {
      inspect: async () => {
        await whenSynced;
        return inspect(matrix, crypto);
      },
      prepare: () => prepareKey(crypto),
      resume: async (): Promise<Resume | null> => {
        // Unknown is never "absent": a record that cannot be read stays, and nothing is certain.
        const record = await local.record(scope).catch(() => 'unreadable' as const);
        if (record === 'unreadable') return UNREADABLE;
        if (record === null) return null;
        const { path, reason } = record;
        const found = await alone(() => judged(record), NO_ANSWER).catch(() => NO_ANSWER);
        if (found.kind === 'obsolete') await local.setRecord(scope, null);
        return { path, reason, ...found };
      },
      run: async (path, prepared, onStep) => {
        const key = confirmedKey(prepared);
        if (key === null) return { kind: 'refused' };
        return alone<PathResult>(
          async () => {
            const variant = await walk(path, key, onStep);
            if (typeof variant !== 'string') return variant;
            // The key works by now. To finish again repeats only the test and the rescue.
            return rescue.run().then(
              (saved) => ({ kind: 'done', variant, rescue: saved }),
              () => ({ kind: 'uncertain' }),
            );
          },
          { kind: 'refused' },
        );
      },
      newKeyConditions: async (): Promise<NewKeyConditions> => {
        const busy: NewKeyConditions = { lost: 'offline', seen: 'offline', hasBackup: false };
        return alone(() => conditionsNow(options), busy).catch(() => busy);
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

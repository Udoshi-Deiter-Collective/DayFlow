import type { KeyProblem, Readable, RescueResult } from '@dayflow/messenger';
import type { AppKeys } from './clientHolder';
import { createObservable } from './observable';
import {
  ENTER_KEY,
  RESTORING,
  type RestoreEvent,
  type RestoreReason,
  type RestoreState,
  restoreFlow,
} from './restoreFlow';

/** Runs R1 to R3 against the package. It outlives the dialog, because a restore goes on after closing. */
export interface RestoreSession {
  readonly state: Readable<RestoreState>;
  readonly reason: RestoreReason;
  /** The key goes to the package and is not kept here. */
  submit(text: string): void;
  tryAgain(): void;
  /** Whether the dialog shows this course. To hide it on R1 or R3 ends it. */
  setShown(isShown: boolean): void;
  stop(): void;
}

export type RestoreKeys = Pick<
  AppKeys,
  'checkText' | 'restore' | 'continueRestore' | 'rescue' | 'settleKeptStores'
>;

const TRY_AGAIN_MS = 30_000;
const NO_ANSWER: KeyProblem = { kind: 'no_answer' };

/**
 * `reason`: null goes on with a restore that a closed page interrupted. The package has the key of
 * the backup by then, but not the recovery key.
 */
export function createRestoreSession(
  keys: RestoreKeys,
  reason: RestoreReason | null,
  onOver: () => void,
): RestoreSession {
  const state = createObservable<RestoreState>(reason === null ? RESTORING : ENTER_KEY);
  let isStopped = false;
  let isShown = true;
  let isWorking = false;
  let mayNeedKey = reason === null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const send = (event: RestoreEvent): void => {
    if (!isStopped) state.set(restoreFlow(state.getSnapshot(), event));
  };
  const onProgress = (percent: number | null): void => send({ type: 'progress', percent });
  const end = (): void => {
    const { screen } = state.getSnapshot();
    send({ type: 'left' });
    stop();
    // Only now has the person been told what could not be saved.
    if (screen === 'R3') void keys.settleKeptStores().catch(() => undefined);
    onOver();
  };
  const finish = (kind: 'restored' | 'partly', rescue: RescueResult): void => {
    clearTimeout(timer);
    send({ type: 'finished', isWhole: kind === 'restored', someLost: rescue === 'some_lost' });
  };
  const pause = (): void => {
    send({ type: 'paused' });
    clearTimeout(timer);
    if (!isStopped) timer = setTimeout(() => void goOn(), TRY_AGAIN_MS);
  };
  /** Done only when the backup was fetched and every older store was asked. */
  const goOn = async (): Promise<void> => {
    if (isWorking || isStopped || state.getSnapshot().screen !== 'R2') return;
    isWorking = true;
    clearTimeout(timer);
    try {
      const kind = await keys.continueRestore(onProgress);
      if (kind === 'paused') pause();
      else finish(kind, await keys.rescue());
    } catch {
      pause();
    } finally {
      isWorking = false;
    }
  };
  const refuse = (problem: KeyProblem): void => {
    send({ type: 'problem', problem });
    if (!isShown) end();
  };
  const restore = async (text: string): Promise<void> => {
    const result = await keys.restore(text, onProgress).catch(() => null);
    mayNeedKey = false;
    if (result === null) {
      if (state.getSnapshot().screen === 'R1') refuse(NO_ANSWER);
      else pause();
    } else if (result.kind === 'problem') refuse(result.problem);
    else if (result.kind === 'paused') pause();
    else finish(result.kind, result.rescue);
  };
  const stop = (): void => {
    isStopped = true;
    clearTimeout(timer);
    globalThis.removeEventListener('online', whenOnline);
  };
  const whenOnline = (): void => {
    const now = state.getSnapshot();
    if (now.screen === 'R2' && now.isPaused) void goOn();
  };
  globalThis.addEventListener('online', whenOnline);
  if (reason === null) void goOn();

  return {
    state,
    reason: reason ?? 'new_device',
    submit: (text) => {
      const now = state.getSnapshot();
      if (now.screen !== 'R1' || now.isChecking) return;
      const problem = keys.checkText(text);
      if (problem !== null) return refuse(problem);
      send({ type: 'submitted' });
      void restore(text);
    },
    tryAgain: () => {
      // If it stopped before the backup's key had arrived, only the recovery key helps.
      if (mayNeedKey) {
        clearTimeout(timer);
        if (!isWorking) send({ type: 'key_needed' });
        return;
      }
      send({ type: 'try_again' });
      void goOn();
    },
    setShown: (next) => {
      isShown = next;
      const now = state.getSnapshot();
      if (next || isStopped) return;
      if (now.screen === 'R3' || (now.screen === 'R1' && !now.isChecking)) end();
    },
    stop,
  };
}

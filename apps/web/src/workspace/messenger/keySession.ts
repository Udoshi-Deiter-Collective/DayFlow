import type { KeyDraft, Readable, RealState } from '@dayflow/messenger';
import type { AppKeys } from './clientHolder';
import {
  type Checked,
  type KeyEvent,
  type KeyFlowPath,
  type KeyNotice,
  type KeyState,
  keyFlow,
  startKeyFlow,
} from './keyFlow';
import { createObservable } from './observable';

/**
 * Runs the key screens against the package. It outlives the dialog, because the work of K3 goes on
 * after closing it. The key itself stays in a closure here: no component state, developer tool or
 * error report shows it (T-03-59).
 */

export type ConfirmProblem = 'length' | 'capitals' | 'wrong';

export interface KeySession {
  readonly state: Readable<KeyState>;
  /** The key to show on K1, or null while it is being made. */
  readonly text: Readable<string | null>;
  send(event: KeyEvent): void;
  /** Null: right. The work starts at once. */
  confirm(typed: string): ConfirmProblem | null;
  /** Asks the server again. Resolves with its answer. */
  checkAgain(): Promise<void>;
  /** Forgets the key. */
  stop(): void;
}

const LAST_GROUPS_LENGTH = 8;
const compact = (text: string): string => text.replace(/\s+/g, '');

export function problemWith(
  draft: Pick<KeyDraft, 'text' | 'confirms'>,
  typed: string,
): ConfirmProblem | null {
  const given = compact(typed);
  if (given.length !== LAST_GROUPS_LENGTH) return 'length';
  if (draft.confirms(typed)) return null;
  const end = compact(draft.text).slice(-LAST_GROUPS_LENGTH);
  return given.toLowerCase() === end.toLowerCase() ? 'capitals' : 'wrong';
}

/** Which row of "Real state found" holds. A complete setup counts only once the key has proved it. */
const readState = (real: RealState): Checked => {
  switch (real.kind) {
    case 'no_answer':
      return 'no_answer';
    case 'no_keys':
      return 'unchanged';
    case 'no_usable_setup':
      return real.holdsKeys ? 'finish' : 'needs_reset';
    case 'complete':
      return real.thisDevice === 'ready' || real.thisDevice === 'unsigned' ? 'finish' : 'obsolete';
  }
};

const askBeforeLeaving = (event: BeforeUnloadEvent): void => event.preventDefault();

export type SetupKeys = Pick<AppKeys, 'inspect' | 'prepare' | 'run' | 'settleKeptStores'>;

export function createKeySession(
  keys: SetupKeys,
  path: Extract<KeyFlowPath, { readonly kind: 'setup' | 'finish' }>,
  notice: KeyNotice | null,
): KeySession {
  const state = createObservable<KeyState>(startKeyFlow(path, notice));
  const text = createObservable<string | null>(null);
  let draft: KeyDraft | null = null;
  let isStopped = false;

  const makeKey = async (): Promise<void> => {
    draft = null;
    text.set(null);
    const made = await keys.prepare();
    if (isStopped) return;
    draft = made;
    text.set(made.text);
  };
  const forget = (): void => {
    draft = null;
    text.set(null);
  };

  const work = async (): Promise<void> => {
    const { path: current } = state.getSnapshot();
    if (draft === null || (current.kind !== 'setup' && current.kind !== 'finish')) return;
    window.addEventListener('beforeunload', askBeforeLeaving);
    const result = await keys
      .run(current, draft.prepared, (step) => send({ type: 'step', step }))
      .catch(() => ({ kind: 'uncertain' }) as const)
      .finally(() => window.removeEventListener('beforeunload', askBeforeLeaving));
    send({ type: 'finished', result });
  };
  const check = async (): Promise<void> => {
    const real = await keys.inspect().catch((): RealState => ({ kind: 'no_answer' }));
    send({ type: 'checked', found: readState(real) });
  };

  function send(event: KeyEvent): void {
    if (isStopped) return;
    const before = state.getSnapshot();
    const after = keyFlow(before, event);
    if (after === before) return;
    state.set(after);
    if (after.screen === before.screen) return;
    // Only now has the person been told what could not be saved.
    if (before.screen === 'K4') void keys.settleKeptStores().catch(() => undefined);
    if (after.screen === 'K3') void work();
    else if (after.screen === 'checking') void check();
    else if (after.screen === 'K4' || after.screen === 'left') forget();
    // A key whose path did not go through is never shown again.
    else if (after.screen === 'K1' && before.screen !== 'K2' && before.screen !== 'X1') {
      void begin();
    }
  }
  const begin = (): Promise<void> =>
    makeKey().catch(() => {
      // Trying again is left to the person: by itself it could go on for ever.
      if (!isStopped) state.set({ ...state.getSnapshot(), screen: 'U1' });
    });
  void begin();

  return {
    state,
    text,
    send,
    confirm: (typed) => {
      if (draft === null) return 'wrong';
      const problem = problemWith(draft, typed);
      if (problem === null) send({ type: 'confirmed' });
      return problem;
    },
    checkAgain: () =>
      new Promise((resolve) => {
        send({ type: 'check_again' });
        const settle = (): void => {
          if (state.getSnapshot().screen === 'checking') return;
          leave();
          resolve();
        };
        const leave = state.subscribe(settle);
        settle();
      }),
    stop: () => {
      isStopped = true;
      forget();
    },
  };
}

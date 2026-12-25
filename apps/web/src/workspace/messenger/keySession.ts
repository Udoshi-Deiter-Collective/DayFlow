import type { KeyDraft, KeyPath, Readable, RealState, Resume } from '@dayflow/messenger';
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
  /** Starting again: the relay's permission, given after the identity check. The work begins. */
  grant(permissionId: string): void;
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

/** What became of a change that this browser began, by the package's own judgement. */
const readResume = (resume: Resume | null): Checked => {
  if (resume === null) return 'no_answer';
  return resume.kind === 'done'
    ? { done: { variant: resume.variant, someLost: false } }
    : resume.kind;
};

const askBeforeLeaving = (event: BeforeUnloadEvent): void => event.preventDefault();

export type SetupKeys = Pick<AppKeys, 'inspect' | 'prepare' | 'run' | 'settleKeptStores'> &
  Partial<Pick<AppKeys, 'resume'>>;

export function createKeySession(
  keys: SetupKeys,
  path: KeyFlowPath,
  notice: KeyNotice | null,
): KeySession {
  const state = createObservable<KeyState>(startKeyFlow(path, notice));
  const text = createObservable<string | null>(null);
  let draft: KeyDraft | null = null;
  let isStopped = false;
  let permissionId: string | null = null;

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

  /** What the package is asked to do. Null: nothing can run. */
  const pathNow = (): KeyPath | null => {
    const { path: current, wentOn } = state.getSnapshot();
    switch (current.kind) {
      case 'setup':
      case 'finish':
        return { kind: current.kind };
      case 'new_key':
        // After a look that found the change half done, only the rest is left.
        return wentOn ? { kind: 'finish' } : { kind: 'new_key', reason: current.reason };
      case 'start_again':
        if (wentOn) return { kind: 'finish' };
        return permissionId === null ? null : { kind: 'start_again', permissionId };
    }
  };
  const work = async (): Promise<void> => {
    const current = pathNow();
    if (draft === null || current === null) return;
    // A permission works once.
    permissionId = null;
    window.addEventListener('beforeunload', askBeforeLeaving);
    const result = await keys
      .run(current, draft.prepared, (step) => send({ type: 'step', step }))
      .catch(() => ({ kind: 'uncertain' }) as const)
      .finally(() => window.removeEventListener('beforeunload', askBeforeLeaving));
    send({ type: 'finished', result });
  };
  const check = async (): Promise<void> => {
    const { kind } = state.getSnapshot().path;
    // A change of an existing setup is judged by the marks from before it, which the package kept.
    if (keys.resume !== undefined && (kind === 'new_key' || kind === 'start_again')) {
      const resume = await keys.resume().catch(() => null);
      return send({ type: 'checked', found: readResume(resume) });
    }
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
    // The key waits in memory while the person confirms that it's them.
    else if (after.screen === 'left' && after.exit?.to === 'P1') return;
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
    grant: (id) => {
      if (state.getSnapshot().exit?.to !== 'P1') return;
      permissionId = id;
      send({ type: 'identity_confirmed' });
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
      permissionId = null;
      forget();
    },
  };
}

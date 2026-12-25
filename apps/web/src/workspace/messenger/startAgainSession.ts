import type { Readable, RealState } from '@dayflow/messenger';
import type { AppKeys } from './clientHolder';
import { type ConsequenceFacts, type Consequences, consequences } from './consequences';
import type {
  IdentityCheck,
  IdentityFacts,
  LostFactor,
  Method,
  ProofProblem,
  Wait,
  Way,
} from './identityCheck';
import { createKeySession, type KeySession, type SetupKeys } from './keySession';
import { createObservable, type Observable } from './observable';
import {
  afterAsking,
  afterContinue,
  afterLoss,
  afterRefusedSetup,
  canBeLost,
  isStillOpen,
  mayUseWait,
  type Next,
  type Origin,
  type P2Reason,
} from './startAgainFlow';
import { openWait, type WaitEvent, type WaitOpening, type WaitState, waitFlow } from './waitFlow';

/**
 * Runs L1, L2, P1, P2 and W0 against the relay and the package. It lives beside the key session:
 * that one shows K1 to K6, this one everything between them. The new key is made before the
 * identity check and waits in the key session's memory, never here.
 */

/** Another device of this person that is confirmed for messages. */
export interface OtherDevice {
  readonly id: string;
  readonly name: string;
  readonly lastUsedAt: number | null;
  /** What the package compares with. */
  readonly matrixDeviceId: string;
}

export type L2Notice =
  /** "Starting again didn't go through. Nothing was deleted. Throw away the new key you saved." */
  | 'undone'
  /** "We couldn't be certain that this is your first setup. Throw away the new key you just saved." */
  | 'not_first';

export type StartAgainView =
  /** Before anything can be said. */
  | { readonly screen: 'asking' }
  | {
      readonly screen: 'L1';
      readonly isChecking: boolean;
      readonly devices: readonly OtherDevice[];
    }
  | {
      readonly screen: 'L2';
      readonly answer: 'now' | 'after_wait' | 'none';
      readonly method: 'passkey' | 'totp' | null;
      readonly isChecking: boolean;
      readonly notice: L2Notice | null;
    }
  /** K1, K2 and X1, and later K3 to K6: the key session shows them. */
  | { readonly screen: 'keys' }
  | {
      readonly screen: 'P1';
      /** Null: the relay has not named one, so nothing can be asked. */
      readonly method: Method | null;
      readonly maskedEmail: string | null;
      readonly isWorking: boolean;
      readonly problem: ProofProblem | null;
      /** Counts, so that the same problem again is read out again. */
      readonly problems: number;
      /** A new code by email is on its way, after one that was used up. */
      readonly isCodeNew: boolean;
    }
  | {
      readonly screen: 'P2';
      readonly reason: P2Reason;
      readonly throwAwayKey: boolean;
      readonly notFirst: boolean;
      readonly lostPasskey: boolean;
    }
  | { readonly screen: 'W0'; readonly wait: WaitState; readonly isCodeNew: boolean }
  /** Built in plan 28. Until then its place holds the time only. */
  | { readonly screen: 'W1'; readonly wait: Wait | 'starting' };

export interface StartAgainState {
  readonly origin: Origin;
  readonly said: Consequences;
  /** An old local store is here, so "gone for good" would be too certain. */
  readonly hasOldStore: boolean;
  /** After I1, and no refusal yet: nothing can be lost, so P1 asks without a warning. */
  readonly isFirstSetup: boolean;
  readonly view: StartAgainView;
}

export type StartAgainExit =
  | { readonly to: 'R1' | 'O1' | 'back' }
  | { readonly to: 'E1'; readonly device: OtherDevice }
  /** `stopped`: P1 was stopped with a new key saved. What the next screen says about this try. */
  | { readonly to: 'closed'; readonly stopped: Consequences['thisTry'] | null };

export type StartAgainEntry =
  | { readonly at: 'L1'; readonly origin: 'R1' | 'row12' }
  | { readonly at: 'L2'; readonly origin: Origin; readonly notice: L2Notice | null }
  /** "Set up again" on I1. */
  | { readonly at: 'I1' }
  /** From W1: the wait is ready. */
  | { readonly at: 'after_wait'; readonly origin: Origin; readonly wait: Wait }
  /** From W1: the second wait. */
  | { readonly at: 'W0'; readonly origin: Origin; readonly plan: WaitOpening };

export interface StartAgainSession {
  readonly state: Readable<StartAgainState>;
  /** L1 and P2. */
  enterKey(): void;
  useDevice(): void;
  /** "I have no key and no device", and "Try again" on L2. */
  ask(): void;
  /** "Keep looking for my key", and "Go back" where no key works. */
  back(): void;
  /** "Continue without them" on L2. */
  goOn(): void;
  /** P1: the code, or nothing for a passkey. W0: the code that starts the wait. */
  confirm(code: string): void;
  sendNewCode(): void;
  /** "I can't use this any more". */
  cantUse(): void;
  /** "Check again" on W0. */
  checkAgain(): void;
  /** "Go on" on W1, once the wait is ready. */
  useWait(): void;
  signOut(): void;
  /** Every button that closes, and "Stop, change nothing". */
  close(): void;
  /** The dialog is gone. Work that began goes on; everything before it ends. */
  dialogClosed(): void;
  stop(): void;
}

export interface StartAgainDeps {
  readonly check: IdentityCheck;
  readonly keys: SetupKeys & Pick<AppKeys, 'hasKeptStore'>;
  /** Where the key session is shown from (`keySession` of the client holder). */
  readonly shown: Observable<KeySession | null>;
  /** Other confirmed messaging devices. Empty if nobody knows. */
  readonly devices: () => Promise<readonly OtherDevice[]>;
  readonly onExit: (exit: StartAgainExit) => void;
  /** This course is over: nothing of it is shown or running any more. */
  readonly onOver: () => void;
}

const UNKNOWN: Consequences = consequences({
  used: 'unknown',
  origin: 'other',
  real: null,
  oldStoreHere: false,
  refusedAfterI1: false,
});

export function createStartAgainSession(
  deps: StartAgainDeps,
  entry: StartAgainEntry,
): StartAgainSession {
  const { check, keys, shown, onExit } = deps;
  const origin: Origin = entry.at === 'I1' ? 'I1' : entry.origin;
  const state = createObservable<StartAgainState>({
    origin,
    said: UNKNOWN,
    hasOldStore: false,
    isFirstSetup: origin === 'I1',
    view: { screen: 'asking' },
  });

  let isOver = false;
  /** The last answer of the relay. Each screen that decides something asks anew. */
  let facts: IdentityFacts | null = null;
  let lost: readonly LostFactor[] = [];
  let refusedAfterI1 = false;
  let devices: readonly OtherDevice[] = [];
  /** K1 and K2 are done, and the key waits for the permission. */
  let keySaved = false;
  let isWorking = false;
  let key: KeySession | null = null;
  let unwatch: (() => void) | null = null;
  /** P1: what the screen shows, and the check that is open for it. */
  let asked: { way: Way; method: Method | null; checkId: string | null } | null = null;
  /** W0: the check that is open for the start. */
  let waitCheck: string | null = null;

  const view = (): StartAgainView => state.getSnapshot().view;
  const show = (next: StartAgainView): void => {
    if (!isOver) state.set({ ...state.getSnapshot(), view: next });
  };

  const dropKey = (): void => {
    unwatch?.();
    unwatch = null;
    if (key !== null && shown.getSnapshot() === key) shown.set(null);
    key?.stop();
    key = null;
    keySaved = false;
  };
  const end = (): void => {
    if (isOver) return;
    isOver = true;
    // Work that has begun belongs to the key session from here on.
    if (isWorking) unwatch?.();
    else dropKey();
    deps.onOver();
  };
  const leave = (exit: StartAgainExit): void => {
    if (isOver) return;
    end();
    onExit(exit);
  };

  const isFirstSetup = (): boolean => origin === 'I1' && !refusedAfterI1;

  /** Fresh answers of the relay and of the package, and what may be said by them. */
  const look = async (): Promise<IdentityFacts | null> => {
    const [answer, real] = await Promise.all([
      check.choiceNow().catch(() => null),
      keys.inspect().catch((): RealState | null => null),
    ]);
    facts = answer;
    const wait = answer?.wait ?? null;
    const used = answer === null ? 'unknown' : wait !== null && wait !== 'starting' && wait.used;
    const oldStoreHere = keys.hasKeptStore.getSnapshot();
    const given: ConsequenceFacts = {
      used,
      origin: origin === 'I1' || origin === 'A2' ? origin : 'other',
      real: real?.kind === 'no_answer' ? null : real,
      oldStoreHere,
      refusedAfterI1,
    };
    if (!isOver) {
      state.set({
        ...state.getSnapshot(),
        said: consequences(given),
        hasOldStore: oldStoreHere,
        isFirstSetup: isFirstSetup(),
      });
    }
    return answer;
  };

  // ---- The key, and the work after the permission ----

  const watchKey = (session: KeySession): void => {
    unwatch = session.state.subscribe(() => {
      const now = session.state.getSnapshot();
      if (isOver || key !== session) return;
      if (now.exit?.to === 'P1') {
        // K2 is done. The key waits in its session while the person confirms that it's them.
        if (keySaved) return;
        keySaved = true;
        shown.set(null);
        if (asked !== null) void openP1(asked.way, asked.method);
        return;
      }
      if (now.screen === 'I1' && now.notice === 'set_up_again_refused') return void refusedSetup();
      if (now.exit?.to === 'L2' || now.exit?.to === 'W1') return void undone();
      // Stopped on X1 or closed on I1: the key is gone with its session, and so is this course.
      if (!isWorking && now.exit?.to === 'closed') return leave({ to: 'closed', stopped: null });
      // K4, or anything that the table "Which screen opens" decides: this course is over.
      if (now.done !== null || now.exit !== null) end();
    });
  };
  const beginKeys = (way: Way, method: Method | null): void => {
    const { said } = state.getSnapshot();
    const from = isFirstSetup() ? 'I1' : way.way === 'after_wait' ? 'W1' : 'L2';
    const wait = facts?.wait ?? null;
    const until = way.way === 'after_wait' && wait !== null && wait !== 'starting' ? wait : null;
    dropKey();
    asked = { way, method, checkId: null };
    key = createKeySession(
      keys,
      {
        kind: 'start_again',
        origin: from,
        waitUntil: until === null ? null : new Date(until.usableUntil).toISOString(),
        soFar: said.soFar,
      },
      null,
    );
    watchKey(key);
    shown.set(key);
    show({ screen: 'keys' });
  };
  /** The upload after I1 was refused: an earlier setup, or an ordinary refusal. */
  const refusedSetup = async (): Promise<void> => {
    isWorking = false;
    const next = afterRefusedSetup(await look());
    // I1 with its notice stays, on the key session, and "Set up again" makes a new key there.
    if (next.to === 'I1') {
      keySaved = false;
      return;
    }
    refusedAfterI1 = true;
    dropKey();
    await look();
    follow(next, { notFirst: true });
  };
  /** Certainly refused: nothing was changed. */
  const undone = async (): Promise<void> => {
    isWorking = false;
    dropKey();
    const next = afterAsking(await look());
    follow(next, { notice: 'undone' });
  };

  // ---- Where an answer leads ----

  const follow = (
    next: Next,
    more: { readonly notFirst?: boolean; readonly notice?: L2Notice } = {},
  ): void => {
    const { notFirst = false } = more;
    const throwAwayKey = keySaved || notFirst;
    switch (next.to) {
      case 'L2':
        dropKey();
        show({
          screen: 'L2',
          answer: next.answer,
          method: next.answer === 'now' ? next.method : null,
          isChecking: false,
          notice: more.notice ?? (notFirst ? 'not_first' : null),
        });
        break;
      case 'P2':
        dropKey();
        show({
          screen: 'P2',
          reason: next.reason,
          throwAwayKey,
          notFirst,
          lostPasskey: lost.includes('passkey'),
        });
        break;
      case 'W0':
        dropKey();
        lost = next.lost;
        void openW0({ ...next, throwAwayKey });
        break;
      case 'W1':
        dropKey();
        show({ screen: 'W1', wait: next.wait });
        break;
      case 'P1':
        if (next.way.way === 'first_setup') lost = next.way.lost;
        if (keySaved) void openP1(next.way, next.method);
        else beginKeys(next.way, next.method);
        break;
      case 'I1':
        leave({ to: 'back' });
        break;
    }
  };

  // ---- P1 ----

  const p1 = (more: Partial<Extract<StartAgainView, { screen: 'P1' }>>): void => {
    const now = view();
    const base =
      now.screen === 'P1'
        ? now
        : ({
            screen: 'P1',
            method: asked?.method ?? null,
            maskedEmail: facts?.maskedEmail ?? null,
            isWorking: false,
            problem: null,
            problems: 0,
            isCodeNew: false,
          } as const);
    show({ ...base, ...more });
  };
  const refuseP1 = (problem: ProofProblem): void => {
    const now = view();
    p1({ isWorking: false, problem, problems: (now.screen === 'P1' ? now.problems : 0) + 1 });
  };
  /** The relay no longer takes the way on the screen. */
  const wayClosed = (way: Way): void => {
    const wait = facts?.wait ?? null;
    if (way.way === 'after_wait' && wait !== null) {
      dropKey();
      show({ screen: 'W1', wait });
    } else follow(afterAsking(facts), { notice: 'undone' });
  };
  /** Opens the check for the way of the screen. False: it is not open now. */
  const openCheck = async (): Promise<boolean> => {
    if (asked === null) return false;
    const { way } = asked;
    // A wait is used only once the relay says that it is ready, and only this one.
    if (way.way === 'after_wait' && !mayUseWait(await look(), way.waitId)) {
      wayClosed(way);
      return false;
    }
    const begun = await check.begin(way);
    if (isOver || asked === null) return false;
    if (begun.kind === 'check') {
      const method = begun.method ?? asked.method;
      asked = { way, method, checkId: begun.checkId };
      if (method === 'email') await check.sendCode(begun.checkId);
      p1({ method });
      return method !== null;
    }
    if (begun.kind === 'way_not_open' && !isStillOpen(await look(), way, asked.method ?? 'email')) {
      wayClosed(way);
      return false;
    }
    refuseP1('refused');
    return false;
  };
  async function openP1(way: Way, method: Method | null): Promise<void> {
    asked = { way, method, checkId: null };
    show({
      screen: 'P1',
      method,
      maskedEmail: facts?.maskedEmail ?? null,
      isWorking: true,
      problem: null,
      problems: 0,
      isCodeNew: false,
    });
    // What may be said is asked anew before this screen opens.
    await look();
    if ((await openCheck()) || view().screen === 'P1') p1({ isWorking: false });
  }
  const confirmP1 = async (code: string): Promise<void> => {
    const now = view();
    if (now.screen !== 'P1' || now.isWorking || asked === null || key === null) return;
    p1({ isWorking: true, problem: null, isCodeNew: false });
    if (asked.checkId === null) {
      // The last check went with its proof. A code by email has to arrive first.
      if (!(await openCheck())) return;
      if (asked.method === 'email') return p1({ isWorking: false, isCodeNew: true });
    }
    const { way, method, checkId } = asked;
    if (method === null || checkId === null) return refuseP1('refused');
    const proof = method === 'passkey' ? ({ method } as const) : { method, code };
    const result = await check.prove({ way, checkId, proof });
    if (isOver || asked === null) return;
    if (result.kind === 'permission') {
      isWorking = true;
      // Kept without its check, in case the same way has to be asked again after a refusal.
      asked = { way, method, checkId: null };
      shown.set(key);
      show({ screen: 'keys' });
      return key.grant(result.permissionId);
    }
    if (result.problem !== 'refused') return refuseP1(result.problem);
    // Its proof is used up, whatever the cause.
    asked = { way, method, checkId: null };
    if (isStillOpen(await look(), way, method)) refuseP1('refused');
    else wayClosed(way);
  };

  // ---- W0 ----

  const w0 = (event: WaitEvent, isCodeNew = false): void => {
    const now = view();
    if (now.screen === 'W0') show({ ...now, wait: waitFlow(now.wait, event), isCodeNew });
  };
  /** Opens the check that starts a wait, and sends the code if it is by email. */
  const openWaitCheck = async (): Promise<boolean> => {
    waitCheck = null;
    const begun = await check.beginWait(lost);
    if (isOver || view().screen !== 'W0') return false;
    switch (begun.kind) {
      case 'check': {
        waitCheck = begun.checkId;
        const now = view();
        const method = now.screen === 'W0' && now.wait.kind === 'ask' ? now.wait.method : null;
        if ((begun.method ?? method) === 'email') await check.sendCode(begun.checkId);
        return true;
      }
      case 'wait':
        show({ screen: 'W1', wait: begun.wait });
        return false;
      case 'limit':
        w0({
          type: 'answered',
          result: { kind: 'not_started', reason: 'limit', possibleAt: begun.possibleAt },
        });
        return false;
      case 'refused':
        w0({
          type: 'answered',
          result: { kind: 'not_started', reason: 'refused', possibleAt: null },
        });
        return false;
    }
  };
  async function openW0(plan: WaitOpening): Promise<void> {
    show({ screen: 'asking' });
    const answer = await look();
    if (answer === null) return follow({ to: 'L2', answer: 'none' });
    const wait = openWait(answer, plan);
    show({ screen: 'W0', wait, isCodeNew: false });
    // Nothing is sent while no wait can be started.
    if (wait.kind === 'ask') await openWaitCheck();
  }
  const startWait = async (code: string): Promise<void> => {
    const now = view();
    if (now.screen !== 'W0' || now.wait.kind !== 'ask' || now.wait.isWorking) return;
    const { method, needsNewProof } = now.wait;
    w0({ type: 'submitted' });
    if (needsNewProof || waitCheck === null) {
      // The old proof is never sent again.
      if (!(await openWaitCheck())) return;
      w0({ type: 'new_proof' });
      if (method === 'email') {
        const shownNow = view();
        if (shownNow.screen !== 'W0' || shownNow.wait.kind !== 'ask') return;
        return show({ ...shownNow, wait: { ...shownNow.wait, isWorking: false }, isCodeNew: true });
      }
    }
    const checkId = waitCheck;
    if (checkId === null) return;
    const result = await check.startWait({ lost, checkId, proof: { method, code } });
    if (isOver) return;
    if (result.kind === 'started') return show({ screen: 'W1', wait: result.wait });
    if (result.kind !== 'unclear') return w0({ type: 'answered', result });
    // Before a word about the wait, the relay is asked for its state.
    const wait = (await look())?.wait ?? null;
    if (wait !== null && (wait === 'starting' || wait.state !== 'over')) {
      return show({ screen: 'W1', wait });
    }
    w0({ type: 'answered', result });
  };

  // ---- The beginning ----

  const begin = async (): Promise<void> => {
    switch (entry.at) {
      case 'L1': {
        const [found] = await Promise.all([deps.devices().catch(() => []), look()]);
        devices = found;
        return show({ screen: 'L1', isChecking: false, devices });
      }
      case 'L2':
        return follow(
          afterAsking(await look()),
          entry.notice === null ? {} : { notice: entry.notice },
        );
      case 'I1': {
        const answer = await look();
        // An earlier try was refused already, or a wait runs: the normal way.
        if (answer?.firstSetupRefused === true) {
          refusedAfterI1 = true;
          await look();
          return follow(afterRefusedSetup(answer), { notFirst: true });
        }
        const next = afterAsking(answer);
        if (next.to === 'W1' || (next.to === 'P2' && next.reason.kind === 'none')) {
          return follow(next);
        }
        const choice = answer?.choice;
        const method = choice !== undefined && 'method' in choice ? choice.method : null;
        return follow({ to: 'P1', way: { way: 'first_setup', lost: [] }, method });
      }
      case 'after_wait': {
        await look();
        const { wait } = entry;
        lost = wait.lost;
        return follow({
          to: 'P1',
          way: { way: 'after_wait', waitId: wait.id },
          method: wait.method,
        });
      }
      case 'W0':
        lost = entry.plan.lost;
        return openW0(entry.plan);
    }
  };
  void begin();

  const ask = async (): Promise<void> => {
    const now = view();
    if ((now.screen !== 'L1' && now.screen !== 'L2') || now.isChecking) return;
    show({ ...now, isChecking: true });
    follow(afterAsking(await look()));
  };
  const reportLost = async (): Promise<void> => {
    const now = view();
    const method = now.screen === 'P1' ? now.method : now.screen === 'W0' ? 'totp' : null;
    if (!canBeLost(method)) return;
    if (now.screen === 'W0' && (now.wait.kind !== 'ask' || !now.wait.canReportLost)) return;
    const next = afterLoss(await look(), lost, method, isFirstSetup());
    if (next.to === 'P2' && method === 'passkey') lost = [...lost, method];
    asked = null;
    follow(next);
  };

  return {
    state,
    enterKey: () => leave({ to: 'R1' }),
    useDevice: () => {
      const [device] = devices;
      if (device !== undefined) leave({ to: 'E1', device });
    },
    ask: () => void ask(),
    back: () => {
      // Where no key works, there is nothing to look for: back to where the person came from.
      if (origin === 'I1' || origin === 'A2') return leave({ to: 'back' });
      if (view().screen === 'L1') return;
      dropKey();
      show({ screen: 'L1', isChecking: false, devices });
    },
    goOn: () => {
      const now = view();
      // Without a clear answer nothing can be offered but to ask again.
      if (now.screen !== 'L2' || now.isChecking || now.answer === 'none') return;
      const next = afterContinue(facts);
      if (next !== null) follow(next);
    },
    confirm: (code) => void (view().screen === 'W0' ? startWait(code) : confirmP1(code)),
    sendNewCode: () => {
      const now = view();
      const checkId = now.screen === 'W0' ? waitCheck : (asked?.checkId ?? null);
      if (checkId === null) return;
      void check.sendCode(checkId).then(() => {
        const after = view();
        if (after.screen === 'P1' || after.screen === 'W0') show({ ...after, isCodeNew: true });
      });
    },
    cantUse: () => void reportLost(),
    checkAgain: () => {
      const now = view();
      if (now.screen !== 'W0' || now.wait.kind !== 'ask' || now.wait.problem !== 'unclear') return;
      w0({ type: 'check_again' });
      void look().then((answer) => {
        const wait = answer?.wait ?? null;
        if (wait !== null && wait !== 'starting' && wait.state !== 'over') {
          return show({ screen: 'W1', wait });
        }
        w0({ type: 'checked', facts: answer });
      });
    },
    useWait: () => {
      const now = view();
      if (now.screen !== 'W1' || now.wait === 'starting' || now.wait.state !== 'ready') return;
      const { id, method, lost: lostThen } = now.wait;
      lost = lostThen;
      follow({ to: 'P1', way: { way: 'after_wait', waitId: id }, method });
    },
    signOut: () => leave({ to: 'O1' }),
    close: () => {
      const now = view();
      const { said } = state.getSnapshot();
      // A key that was saved for this try will never work.
      const stopped = now.screen === 'P1' && keySaved ? said.thisTry : null;
      leave({ to: 'closed', stopped });
    },
    dialogClosed: () => {
      if (!isWorking) end();
    },
    stop: () => {
      isWorking = false;
      end();
    },
  };
}

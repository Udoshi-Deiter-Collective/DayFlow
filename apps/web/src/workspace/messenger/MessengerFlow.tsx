import { openLocalState } from '@dayflow/messenger/local';
import {
  type JSX,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type { CompareTarget } from './CompareView';
import {
  type AppKeys,
  type AppTrust,
  comparingOf,
  keySession,
  loadStep,
  restoreSession,
  startAgainSession,
  stoppedTry,
  stoppedWait,
} from './clientHolder';
import { THIS_TRY } from './consequences';
import { DevicesView } from './DevicesView';
import { devicesOf, type MessengerStart, otherDevicesOf, signOutOtherDevice } from './devicesPlace';
import { type KeyExit, visibleScreen } from './keyFlow';
import { createKeySession, type KeySession } from './keySession';
import type { CloseGuard } from './MessengerDialog';
import type { AgeBand } from './messengerApi';
import type { Mark } from './notices';
import { RestoreView } from './RestoreView';
import type { RestoreReason } from './restoreFlow';
import { createRestoreSession } from './restoreSession';
import type { Screen } from './routing';
import { StartAgainView } from './StartAgainView';
import {
  DeletionScheduled,
  Loading,
  Offline,
  OtherTab,
  SignInEnded,
  Unavailable,
  Unsupported,
} from './screens/GeneralScreens';
import { ChooseAgeGroup, ChooseName, Introduction } from './screens/IntroScreens';
import {
  KeyDone,
  NewKeyUnclear,
  SetupInterrupted,
  StartAgainUnclear,
} from './screens/KeyResultScreens';
import { ConfirmKey, SaveKey, StopKey, Working } from './screens/KeyScreens';
import { ProtectAccount, StartedAgain } from './screens/StartedAgainScreens';
import { messengerNote, signOutRequest } from './signOutRequest';
import { beginStartAgain } from './startAgain';
import type { StartAgainEntry, StartAgainExit } from './startAgainSession';
import { holdsEarlierKeys } from './startedAgain';
import { type Look, marks, type SignInState, useMessenger } from './useMessenger';
import { STOPPED_WAIT } from './waitView';

/** X1 ignores a second Escape that belongs to the first one. */
const SAME_PRESS_MS = 500;

export interface MessengerFlowProps {
  readonly signIn: SignInState;
  readonly offered: boolean | 'unknown';
  readonly masked: boolean;
  /** Today's text, for when the relay says no meanwhile. */
  readonly today: ReactNode;
  readonly onClose: () => void;
  readonly onReady: (scope: string) => void;
  /** What the dialog asks before it closes. Null: nothing can be lost. */
  readonly onGuard: (guard: CloseGuard | null) => void;
  readonly onSignIn: () => void;
  readonly onOpenAccount: () => void;
  /** Opens at the devices or at a comparison, in place of what routing would show. */
  readonly startAt?: MessengerStart | undefined;
}

/** The screens of DayFlow Messenger, downloaded only once the relay offers it. */
export function MessengerFlow(props: MessengerFlowProps): JSX.Element {
  const { signIn, offered, onClose } = props;
  const messenger = useMessenger(signIn, offered);
  const { look, isOpening, lookAgain } = messenger;
  const step = useSyncExternalStore(loadStep.subscribe, loadStep.getSnapshot);
  const session = useSyncExternalStore(keySession.subscribe, keySession.getSnapshot);
  const restore = useSyncExternalStore(restoreSession.subscribe, restoreSession.getSnapshot);

  const startAgain = useSyncExternalStore(
    startAgainSession.subscribe,
    startAgainSession.getSnapshot,
  );
  useEndsWithDialog(startAgain);

  /** D1, N1 or a comparison, shown in place of what routing found. */
  const [devicesAt, setDevicesAt] = useState<MessengerStart | null>(props.startAt ?? null);
  const inside = look?.inside ?? null;
  const incoming = useIncoming(inside?.trust ?? null);
  const isBusy = session !== null || startAgain !== null;
  useEffect(() => {
    // Not over a running key or identity screen, and not over another comparison.
    if (incoming === null || isBusy) return;
    setDevicesAt((now) => (now?.at === 'compare' ? now : { at: 'compare', target: incoming }));
  }, [incoming, isBusy]);

  /** R1 was opened from W1, so leaving it without a key comes back there. */
  const [isKeyFromWait, setIsKeyFromWait] = useState(false);
  const keys = look?.keys ?? null;
  const leave = (exit: StartAgainExit): void => {
    switch (exit.to) {
      case 'closed':
        stoppedTry.set(exit.stopped);
        onClose();
        break;
      case 'O1':
        // O1 asks before anything happens.
        signOutRequest.set({ kind: 'sign_out' });
        onClose();
        break;
      case 'E1':
        setDevicesAt({
          at: 'compare',
          target: {
            kind: 'device',
            matrixDeviceId: exit.device.matrixDeviceId,
            name: exit.device.name,
          },
        });
        void lookAgain();
        break;
      case 'R1':
        // While a wait runs, routing would show W1 again, so the key is asked for here.
        if (exit.fromWait === true && keys !== null) {
          setIsKeyFromWait(true);
          openRestore(keys, 'new_device');
        } else void lookAgain();
        break;
      case 'back':
        stoppedWait.set(exit.stoppedWait ?? null);
        void lookAgain();
        break;
    }
  };
  const begin =
    keys === null
      ? null
      : (entry: StartAgainEntry) =>
          beginStartAgain(
            keys,
            entry,
            leave,
            inside === null ? undefined : otherDevicesOf(inside.trust),
          );

  if (session !== null) {
    return (
      <KeyFlow
        {...props}
        session={session}
        isLed={startAgain !== null}
        onSetUpAgain={begin === null ? null : () => begin({ at: 'I1' })}
        onDevices={(at) => setDevicesAt(at)}
        onRoute={() => {
          // A key that is done leads on to the chats, also one that was made from D1.
          setDevicesAt(null);
          return lookAgain();
        }}
      />
    );
  }
  if (startAgain !== null) {
    return (
      <StartAgainView
        session={startAgain}
        onOpenAccount={props.onOpenAccount}
        onGuard={props.onGuard}
      />
    );
  }
  if (restore !== null) {
    const finish = (): void => {
      setIsKeyFromWait(false);
      restore.setShown(false);
      void lookAgain();
    };
    const toDevices = (): void => {
      setIsKeyFromWait(false);
      restore.setShown(false);
      setDevicesAt({ at: 'D1' });
    };
    const toWait = (): void => {
      setIsKeyFromWait(false);
      restore.setShown(false);
      void lookAgain();
    };
    // Only R1 leads back: a restore that runs goes on behind a closed dialog as always.
    const closeFromWait = (): void =>
      restore.state.getSnapshot().screen === 'R1' ? toWait() : onClose();
    return (
      <>
        <StoppedTry />
        <RestoreView
          session={restore}
          onClose={isKeyFromWait ? closeFromWait : onClose}
          onDone={finish}
          onDevices={inside === null ? undefined : toDevices}
          onNoKey={isKeyFromWait ? toWait : () => begin?.({ at: 'L1', origin: 'R1' })}
          onGuard={props.onGuard}
        />
      </>
    );
  }
  if (look === null || look.screen.id === 'load') {
    return <Loading step={isOpening ? step : null} onClose={onClose} />;
  }
  const unsigned = look.screen.id === 'D1' && reasonOf(look.screen) === 'unsigned';
  const place = devicesAt ?? (unsigned ? ({ at: 'D1' } as const) : null);
  if (place !== null && keys !== null && inside !== null) {
    const begins = (start: KeyStart): void => keySession.set(createKeySession(keys, ...start));
    const noKeyWorks = look.facts.real?.kind === 'no_usable_setup';
    const restores = (reason: RestoreReason | null): void => openRestore(keys, reason);
    return (
      <DevicesView
        key={place.at}
        keys={keys}
        trust={inside.trust}
        backup={inside.backup}
        source={devicesOf(inside.trust)}
        signOutOther={signOutOtherDevice}
        start={place}
        masked={props.masked}
        isThisUnsigned={unsigned}
        isKeyBroken={noKeyWorks}
        onNewKey={(reason) => begins([{ kind: 'new_key', reason }, null])}
        onEnterKey={noKeyWorks ? undefined : () => restores('new_device')}
        onOtherDevice={
          noKeyWorks && begin !== null ? () => begin({ at: 'L1', origin: 'row12' }) : undefined
        }
        onContinueRestore={() => restores(null)}
        onDone={() => {
          if (devicesAt === null || props.startAt !== undefined) return onClose();
          // A comparison may have confirmed this device, so routing looks again.
          setDevicesAt(null);
          void lookAgain();
        }}
      />
    );
  }
  if (look.screen.id === 'T1') {
    return (
      <Intro
        onClose={onClose}
        saveProfile={messenger.saveProfile}
        onSaved={() => void lookAgain()}
      />
    );
  }
  if (startOf(look) !== null || restoreOf(look) !== undefined) {
    return <StartFlow key="start" look={look} onClose={onClose} />;
  }
  return (
    <>
      <StoppedTry />
      <RoutedScreen
        {...props}
        key={look.screen.id}
        screen={look.screen}
        look={look}
        onStartAgain={begin}
        onTryAgain={lookAgain}
      />
    </>
  );
}

const reasonOf = (screen: Screen): unknown => ('reason' in screen ? screen.reason : undefined);

function openRestore(keys: AppKeys, reason: RestoreReason | null): void {
  const next = createRestoreSession(keys, reason, () => {
    if (restoreSession.getSnapshot() === next) restoreSession.set(null);
  });
  restoreSession.set(next);
}

const NOBODY = { getSnapshot: () => null, subscribe: () => () => undefined };
/** The one who asks to compare emoji right now, or null. */
function useIncoming(trust: AppTrust | null): CompareTarget | null {
  const comparison = (trust === null ? null : comparingOf(trust))?.comparison ?? NOBODY;
  const now = useSyncExternalStore(comparison.subscribe, comparison.getSnapshot);
  const isAsked = now?.kind === 'incoming';
  // The same object while the request stands, so that nothing begins twice.
  return useMemo(() => (isAsked ? INCOMING : null), [isAsked]);
}
/** Names of contacts are known to the chats only, which are not open here. */
const INCOMING: CompareTarget = { kind: 'incoming', nameOf: () => null };

/** The dialog is gone: what has not begun to work ends with it, whatever screen showed it. */
function useEndsWithDialog(session: { dialogClosed(): void } | null): void {
  const isShown = useRef(false);
  useEffect(() => {
    if (session === null) return;
    isShown.current = true;
    return () => {
      isShown.current = false;
      // Later, because React's strict mode mounts everything twice.
      queueMicrotask(() => {
        if (!isShown.current) session.dialogClosed();
      });
    };
  }, [session]);
}

const SEEN_AFTER_MS = 1000;

/** What a stopped try or a stopped wait left to say, once, above the next screen that is shown. */
function StoppedTry(): JSX.Element | null {
  const stopped = useSyncExternalStore(stoppedTry.subscribe, stoppedTry.getSnapshot);
  const wait = useSyncExternalStore(stoppedWait.subscribe, stoppedWait.getSnapshot);
  useEffect(() => {
    if (stopped === null && wait === null) return;
    let isSeen = false;
    const timer = setTimeout(() => {
      isSeen = true;
    }, SEEN_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (!isSeen) return;
      stoppedTry.set(null);
      stoppedWait.set(null);
    };
  }, [stopped, wait]);
  if (wait !== null) {
    return (
      <p role="status" className="df-msg__notice">
        {STOPPED_WAIT[wait]}
      </p>
    );
  }
  return stopped === null ? null : (
    <p role="status" className="df-msg__notice">
      {THIS_TRY[stopped]} Throw away the new key you just saved.
    </p>
  );
}

type KeyStart = Parameters<typeof createKeySession> extends [unknown, ...infer Rest] ? Rest : never;

/** Whether a first setup begins or goes on here, by what the server has. */
function startOf({ screen, facts: { real }, isSetupUnfinished, keys }: Look): KeyStart | null {
  if (keys === null) return null;
  if (screen.id === 'K1' && real?.kind === 'no_keys') {
    return [{ kind: 'setup' }, isSetupUnfinished ? 'setup_unfinished' : null];
  }
  // D1 will offer a new key here. A setup is the only path so far that can lead to this.
  if (screen.id === 'D1' && 'reason' in screen && screen.reason === 'no_recovery_key') {
    return [{ kind: 'finish' }, 'setup_unfinished'];
  }
  return null;
}

const RESTORE_REASONS: readonly unknown[] = [
  ...(['new_device', 'store_cleared', 'mismatch', 'set_up_again'] satisfies RestoreReason[]),
];
const isRestoreReason = (reason: unknown): reason is RestoreReason =>
  RESTORE_REASONS.includes(reason);

/** Why this device needs the key. Null: a restore goes on without it. Undefined: neither. */
function restoreOf({ screen, isRestoreUnfinished, keys }: Look): RestoreReason | null | undefined {
  if (keys === null) return undefined;
  const reason = 'reason' in screen ? screen.reason : undefined;
  if (screen.id === 'R1') return isRestoreReason(reason) ? reason : 'new_device';
  // Such a device is confirmed, so by the facts alone it would count as ready.
  return screen.id === 'D1' && reason === undefined && isRestoreUnfinished ? null : undefined;
}

/** What a look found holds only until something was done with it. */
const usedLooks = new WeakSet<Look>();

function StartFlow({
  look,
  onClose,
}: {
  readonly look: Look;
  readonly onClose: () => void;
}): JSX.Element {
  useEffect(() => {
    const start = startOf(look);
    const reason = restoreOf(look);
    if (look.keys === null || usedLooks.has(look)) return;
    usedLooks.add(look);
    if (start !== null) {
      keySession.set(createKeySession(look.keys, ...start));
    } else if (reason !== undefined) {
      const session = createRestoreSession(look.keys, reason, () => {
        if (restoreSession.getSnapshot() === session) restoreSession.set(null);
      });
      restoreSession.set(session);
    }
  }, [look]);
  return <Loading step={null} onClose={onClose} />;
}

/** Row 16. The chats take the place of the dialog. */
function Ready({
  scope,
  onReady,
  onClose,
}: {
  readonly scope: string | null;
  readonly onReady: (scope: string) => void;
  readonly onClose: () => void;
}): JSX.Element {
  useEffect(() => {
    if (scope !== null) onReady(scope);
  }, [scope, onReady]);
  return <Loading step={null} onClose={onClose} />;
}

const endSession = (session: KeySession): void => {
  session.stop();
  if (keySession.getSnapshot() === session) keySession.set(null);
};

function RoutedScreen({
  screen,
  look,
  today,
  signIn,
  onTryAgain,
  onClose,
  onReady,
  onSignIn,
  onOpenAccount,
  onStartAgain,
}: MessengerFlowProps & {
  readonly screen: Screen;
  readonly look: Look;
  /** Null: the package is not open, so nothing can begin. */
  readonly onStartAgain: ((entry: StartAgainEntry) => void) | null;
  readonly onTryAgain: () => Promise<void>;
}): JSX.Element {
  const { id } = screen;
  const reason = 'reason' in screen ? screen.reason : undefined;
  const notice = 'notice' in screen && screen.notice === 'start_again_undone' ? 'undone' : null;
  // L1, L2 and W1 belong to the course of starting again, which asks the relay as it opens.
  const entry: StartAgainEntry | null =
    id === 'L1'
      ? { at: 'L1', origin: reason === 'no_key_works' ? 'row12' : 'R1' }
      : id === 'L2'
        ? { at: 'L2', origin: reason === 'no_key_works' ? 'row12' : 'R1', notice }
        : id === 'W1'
          ? { at: 'W1', origin: waitOrigin(look), notice }
          : null;
  useEffect(() => {
    if (entry === null || onStartAgain === null || usedLooks.has(look)) return;
    usedLooks.add(look);
    onStartAgain(entry);
  });
  switch (id) {
    case 'today':
      return <>{today}</>;
    case 'load':
    case 'G1':
      return <Loading step={null} onClose={onClose} />;
    case 'G2':
      return <Offline onClose={onClose} />;
    case 'G3':
      return <Unsupported onClose={onClose} />;
    case 'G4':
      return (
        <SignInEnded
          keptUntil={reason === 'kept' ? look.facts.keptUntil : null}
          onSignIn={onSignIn}
          onClose={onClose}
        />
      );
    case 'G5':
      return <OtherTab onClose={onClose} />;
    case 'G6':
      return <DeletionScheduled onOpenAccount={onOpenAccount} onClose={onClose} />;
    case 'I1':
      return (
        <SetupInterrupted
          wasRefused={false}
          onSetUpAgain={() => onStartAgain?.({ at: 'I1' })}
          onClose={onClose}
        />
      );
    case 'L1':
    case 'L2':
    case 'W1':
      return onStartAgain === null ? (
        <Unavailable onTryAgain={onTryAgain} onClose={onClose} />
      ) : (
        <Loading step={null} onClose={onClose} />
      );
    case 'D1':
      if (reason === undefined) {
        return <Ready scope={signIn.accountId} onReady={onReady} onClose={onClose} />;
      }
      return <Unavailable onTryAgain={onTryAgain} onClose={onClose} />;
    case 'A1':
    case 'A2':
      return (
        <AfterMark
          at={id}
          mark={look.mark}
          scope={signIn.accountId}
          onStartAgain={onStartAgain}
          onTryAgain={onTryAgain}
          onOpenAccount={onOpenAccount}
          onClose={onClose}
        />
      );
    // These are shown before the table is asked here, or need a record of an interrupted change.
    case 'T1':
    case 'K1':
    case 'K4':
    case 'K5':
    case 'K6':
    case 'U1':
    case 'N1':
    case 'R1':
      return <Unavailable onTryAgain={onTryAgain} onClose={onClose} />;
  }
}

/**
 * A1 and A2: messages were started again on another device. Each device answers for itself, and
 * the relay keeps the answer, so the question returns until it is answered.
 */
function AfterMark({
  at,
  mark,
  scope,
  onStartAgain,
  onTryAgain,
  onOpenAccount,
  onClose,
}: Pick<MessengerFlowProps, 'onOpenAccount' | 'onClose'> & {
  readonly at: 'A1' | 'A2';
  readonly mark: Mark | null;
  readonly scope: string | null;
  readonly onStartAgain: ((entry: StartAgainEntry) => void) | null;
  readonly onTryAgain: () => Promise<void>;
}): JSX.Element {
  const [isSaving, setIsSaving] = useState(false);
  const [isNotSaved, setIsNotSaved] = useState(false);
  const [holdsEarlier, setHoldsEarlier] = useState(false);
  const [cannotStart, setCannotStart] = useState(false);
  const isHere = useRef(true);
  useEffect(() => {
    isHere.current = true;
    void holdsEarlierKeys(openLocalState(), scope).then((holds) => {
      if (isHere.current) setHoldsEarlier(holds);
    });
    return () => {
      isHere.current = false;
    };
  }, [scope]);

  if (mark === null || cannotStart) {
    const again = (): Promise<void> => {
      setCannotStart(false);
      return onTryAgain();
    };
    return <Unavailable onTryAgain={again} onClose={onClose} />;
  }
  const answer = (said: 'me' | 'not_me'): void => {
    if (isSaving) return;
    setIsSaving(true);
    setIsNotSaved(false);
    void marks
      .answerMark(mark.id, said)
      .catch(() => 'unclear' as const)
      .then(async (result) => {
        if (result === 'unclear') {
          if (!isHere.current) return;
          setIsSaving(false);
          return setIsNotSaved(true);
        }
        // The notice above the board asked the same question.
        if (result === 'saved') messengerNote.set(undefined);
        // The table decides what follows: R1 after "Yes", A2 after "No", or a newer mark.
        await onTryAgain();
        if (isHere.current) setIsSaving(false);
      });
  };
  const answering = { isSaving, isNotSaved };
  if (at === 'A1') {
    return (
      <StartedAgain
        at={mark.at}
        holdsEarlier={holdsEarlier}
        onNo={() => answer('not_me')}
        onYes={() => answer('me')}
        {...answering}
      />
    );
  }
  return (
    <ProtectAccount
      holdsEarlier={holdsEarlier}
      onOpenAccount={onOpenAccount}
      onStartAgain={() => {
        if (onStartAgain === null) return setCannotStart(true);
        onStartAgain({ at: 'L2', origin: 'A2', notice: null });
      }}
      onWasMe={() => answer('me')}
      {...answering}
    />
  );
}

/** Where W1 stands in place of another screen: after "No", where no key works, or anywhere else. */
function waitOrigin({ facts: { mark, real } }: Look): 'A2' | 'I1' | 'R1' {
  if (mark?.answer === 'not_me') return 'A2';
  return real?.kind === 'no_usable_setup' && !real.holdsKeys ? 'I1' : 'R1';
}

/** T1 to T3. The answers live here and are forgotten with the dialog. */
function Intro({
  onClose,
  saveProfile,
  onSaved,
}: {
  readonly onClose: () => void;
  readonly saveProfile: (
    band: AgeBand,
    name: string,
  ) => ReturnType<ReturnType<typeof useMessenger>['saveProfile']>;
  readonly onSaved: () => void;
}): JSX.Element {
  const [screen, setScreen] = useState<'T1' | 'T2' | 'T3'>('T1');
  const [name, setName] = useState('');
  const [isNameRefused, setIsNameRefused] = useState(false);
  /** The answer that led to U1, to be sent again as it is. */
  const [unsaved, setUnsaved] = useState<AgeBand | null>(null);

  const save = async (band: AgeBand): Promise<void> => {
    const result = await saveProfile(band, name);
    if (result === 'allowed') return onSaved();
    if (result === 'name_refused') {
      setUnsaved(null);
      setIsNameRefused(true);
      setScreen('T2');
      return;
    }
    setUnsaved(band);
  };
  if (unsaved !== null) {
    return <Unavailable key="U1" onTryAgain={() => save(unsaved)} onClose={onClose} />;
  }
  switch (screen) {
    case 'T1':
      return <Introduction key="T1" onStart={() => setScreen('T2')} onClose={onClose} />;
    case 'T2':
      return (
        <ChooseName
          key="T2"
          name={name}
          isRefused={isNameRefused}
          onName={setName}
          onContinue={() => {
            setIsNameRefused(false);
            setScreen('T3');
          }}
          onBack={() => setScreen('T1')}
        />
      );
    case 'T3':
      return <ChooseAgeGroup key="T3" onChosen={save} onBack={() => setScreen('T2')} />;
  }
}

/** K1 to K6, X1 and I1, on the session that outlives this dialog. */
export function KeyFlow({
  session,
  masked,
  onClose,
  onGuard,
  onRoute,
  isLed = false,
  onSetUpAgain = null,
  onDevices = null,
}: Pick<MessengerFlowProps, 'masked' | 'onClose' | 'onGuard'> & {
  readonly session: KeySession;
  readonly onRoute: () => Promise<void>;
  /** Starting again leads this session: it shows what comes between the key screens. */
  readonly isLed?: boolean;
  /** "Set up again" on I1. Null: nothing can begin here. */
  readonly onSetUpAgain?: (() => void) | null;
  /** D1 after K4, or N1 after a new key that the last check stopped. Null: they can't open here. */
  readonly onDevices?: ((at: MessengerStart) => void) | null;
}): JSX.Element {
  const state = useSyncExternalStore(session.state.subscribe, session.state.getSnapshot);
  const text = useSyncExternalStore(session.text.subscribe, session.text.getSnapshot);
  const [goesTo, setGoesTo] = useState<KeyExit | null>(null);
  const { send } = session;
  const screen = visibleScreen(state);
  const isGuarded = screen === 'K1' || screen === 'K2' || screen === 'X1';

  const askedAt = useRef(0);
  // Before the screen is painted: an Escape right after K1 appears must meet X1, not close.
  useLayoutEffect(() => {
    if (!isGuarded) return;
    onGuard(() => {
      // By the state itself: a quick second Escape comes before the screen has changed.
      const isAsked = session.state.getSnapshot().screen === 'X1';
      if (isAsked && performance.now() - askedAt.current < SAME_PRESS_MS) return;
      if (!isAsked) askedAt.current = performance.now();
      send({ type: 'close' });
    });
    return () => onGuard(null);
  }, [isGuarded, session, send, onGuard]);

  const { exit } = state;
  useEffect(() => {
    if (exit === null) return;
    // After a finished setup the chats open.
    const goesOn =
      exit.to === 'route' || (exit.to === 'closed' && session.state.getSnapshot().done);
    if (exit.to === 'closed' && !goesOn) onClose();
    else if (goesOn) void onRoute().finally(() => endSession(session));
    else if ((exit.to === 'D1' || exit.to === 'N1') && onDevices !== null) {
      const notice = exit.to === 'N1' ? exit.notice : null;
      onDevices(
        exit.to === 'D1'
          ? { at: 'D1' }
          : {
              at: 'N1',
              notice: notice === 'nothing_changed' || notice === 'backup_kept' ? notice : null,
            },
      );
      endSession(session);
    }
    // P1, and L2 or W1 after a refusal, are shown by the course that leads.
    else if (!isLed || exit.to === 'D1' || exit.to === 'N1') setGoesTo(exit);
  }, [exit, session, isLed, onClose, onRoute, onDevices]);

  // A key that nobody has confirmed is gone with the dialog, however that disappears.
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
      // Later, because React's strict mode mounts everything twice.
      queueMicrotask(() => {
        const { screen: last } = session.state.getSnapshot();
        const isOver = last === 'K1' || last === 'K2' || last === 'X1' || last === 'left';
        // While starting again leads, the key waits hidden for the identity check.
        const isKept = startAgainSession.getSnapshot() !== null;
        if (isOver && !isShown.current && !isKept) endSession(session);
      });
    };
  }, [session]);

  const close = (): void => {
    send({ type: 'close' });
    if (session.state.getSnapshot().exit === null) onClose();
  };
  if (goesTo !== null) {
    // Nothing here can show where this leads.
    return <Unavailable onTryAgain={onRoute} onClose={onClose} />;
  }
  switch (screen) {
    case 'K1':
      return text === null ? (
        <Loading step="connecting" onClose={close} />
      ) : (
        <SaveKey key="K1" state={state} send={send} recoveryKey={text} masked={masked} />
      );
    case 'K2':
      return <ConfirmKey key="K2" state={state} send={send} onConfirm={session.confirm} />;
    case 'X1':
      return <StopKey key="X1" state={state} send={send} />;
    case 'K3':
      return <Working key="K3" state={state} />;
    case 'K4':
      return state.done === null ? (
        <Loading step={null} onClose={onClose} />
      ) : (
        <KeyDone
          key="K4"
          done={state.done}
          onDone={() => send({ type: 'done' })}
          onDevices={onDevices === null ? undefined : () => send({ type: 'devices' })}
        />
      );
    case 'K5':
    case 'K6': {
      const Unclear = screen === 'K5' ? NewKeyUnclear : StartAgainUnclear;
      return (
        <Unclear
          key={screen}
          isChecking={state.screen === 'checking'}
          isStillUnclear={state.isStillUnclear}
          onCheck={() => send({ type: 'check_again' })}
          onClose={onClose}
        />
      );
    }
    case 'I1':
      return (
        <SetupInterrupted
          key="I1"
          wasRefused={state.notice === 'set_up_again_refused'}
          onSetUpAgain={() => {
            // The course that leads makes the next key. Without one, a new course begins.
            if (isLed) return send({ type: 'set_up_again' });
            endSession(session);
            onSetUpAgain?.();
          }}
          onClose={close}
        />
      );
    case 'U1':
    case 'checking':
      return <Unavailable key="U1" onTryAgain={session.checkAgain} onClose={onClose} />;
    case 'left':
      return <Loading step={null} onClose={onClose} />;
  }
}

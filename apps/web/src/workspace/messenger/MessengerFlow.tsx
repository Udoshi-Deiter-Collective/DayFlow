import { type JSX, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { keySession, loadStep } from './clientHolder';
import { type KeyExit, type KeyState, visibleScreen } from './keyFlow';
import { createKeySession, type KeySession } from './keySession';
import type { CloseGuard } from './MessengerDialog';
import type { AgeBand } from './messengerApi';
import type { Screen, ScreenId } from './routing';
import {
  DeletionScheduled,
  Loading,
  Offline,
  OtherTab,
  SignInEnded,
  StartAgainLater,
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
import { type Look, type SignInState, useMessenger } from './useMessenger';

/**
 * Screens that a later plan builds, and which. Reaching one throws: the messenger opens to nobody
 * before they exist. Each plan takes its own out. `L1` and `L2` have a stand-in until then.
 */
const NOT_BUILT = {
  R1: '03-24',
  D1: '03-25',
  N1: '03-25',
  W1: '03-28',
  A1: '03-29',
  A2: '03-29',
} as const satisfies Partial<Record<ScreenId, string>>;
const isBuilt = (id: ScreenId): boolean => !Object.hasOwn(NOT_BUILT, id);

const NotBuilt = ({ id }: { readonly id: keyof typeof NOT_BUILT }): never => {
  throw new Error(`Messenger screen ${id} comes with plan ${NOT_BUILT[id]}`);
};

/** X1 ignores a second Escape that belongs to the first one. */
const SAME_PRESS_MS = 500;

export interface MessengerFlowProps {
  readonly signIn: SignInState;
  readonly offered: boolean | 'unknown';
  readonly masked: boolean;
  /** Today's text, for when the relay says no meanwhile. */
  readonly today: ReactNode;
  readonly onClose: () => void;
  /** What the dialog asks before it closes. Null: nothing can be lost. */
  readonly onGuard: (guard: CloseGuard | null) => void;
  readonly onSignIn: () => void;
  readonly onOpenAccount: () => void;
}

/** The screens of DayFlow Messenger, downloaded only once the relay offers it. */
export function MessengerFlow(props: MessengerFlowProps): JSX.Element {
  const { signIn, offered, onClose } = props;
  const messenger = useMessenger(signIn, offered);
  const { look, isOpening, lookAgain } = messenger;
  const step = useSyncExternalStore(loadStep.subscribe, loadStep.getSnapshot);
  const session = useSyncExternalStore(keySession.subscribe, keySession.getSnapshot);

  if (session !== null) {
    return <KeyFlow {...props} session={session} onRoute={lookAgain} />;
  }
  if (look === null || look.screen.id === 'load') {
    return <Loading step={isOpening ? step : null} onClose={onClose} />;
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
  if (startOf(look) !== null) return <StartKeyFlow key="start" look={look} />;
  return (
    <RoutedScreen
      {...props}
      key={look.screen.id}
      screen={look.screen}
      look={look}
      onTryAgain={lookAgain}
    />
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

/** What a look found holds only until something was done with it. */
const usedLooks = new WeakSet<Look>();

function StartKeyFlow({ look }: { readonly look: Look }): null {
  useEffect(() => {
    const start = startOf(look);
    if (start === null || look.keys === null || usedLooks.has(look)) return;
    usedLooks.add(look);
    keySession.set(createKeySession(look.keys, ...start));
  }, [look]);
  return null;
}

const endSession = (session: KeySession): void => {
  session.stop();
  if (keySession.getSnapshot() === session) keySession.set(null);
};

function RoutedScreen({
  screen,
  look,
  today,
  onTryAgain,
  onClose,
  onSignIn,
  onOpenAccount,
}: MessengerFlowProps & {
  readonly screen: Screen;
  readonly look: Look;
  readonly onTryAgain: () => Promise<void>;
}): JSX.Element {
  const [isStartingAgain, setIsStartingAgain] = useState(false);
  const { id } = screen;
  const reason = 'reason' in screen ? screen.reason : undefined;
  if (isStartingAgain) return <StartAgainLater noKeyWorks onClose={onClose} />;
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
          onSetUpAgain={() => setIsStartingAgain(true)}
          onClose={onClose}
        />
      );
    case 'L1':
    case 'L2':
      return <StartAgainLater noKeyWorks={reason === 'no_key_works'} onClose={onClose} />;
    // The rest needs a record of an interrupted change, which nothing reads before plan 12.
    case 'T1':
    case 'K1':
    case 'K4':
    case 'K5':
    case 'K6':
    case 'U1':
      return <Unavailable onTryAgain={onTryAgain} onClose={onClose} />;
    default:
      return <NotBuilt id={id} />;
  }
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
}: Pick<MessengerFlowProps, 'masked' | 'onClose' | 'onGuard'> & {
  readonly session: KeySession;
  readonly onRoute: () => Promise<void>;
}): JSX.Element {
  const state = useSyncExternalStore(session.state.subscribe, session.state.getSnapshot);
  const text = useSyncExternalStore(session.text.subscribe, session.text.getSnapshot);
  const [goesTo, setGoesTo] = useState<KeyExit | null>(null);
  const { send } = session;
  const screen = visibleScreen(state);
  const isGuarded = screen === 'K1' || screen === 'K2' || screen === 'X1';

  const askedAt = useRef(0);
  useEffect(() => {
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
    if (exit.to === 'closed') onClose();
    else if (exit.to === 'route') void onRoute().finally(() => endSession(session));
    else setGoesTo(exit);
  }, [exit, session, onClose, onRoute]);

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
        if (isOver && !isShown.current) endSession(session);
      });
    };
  }, [session]);

  const close = (): void => {
    send({ type: 'close' });
    if (session.state.getSnapshot().exit === null) onClose();
  };
  if (goesTo !== null) return <Beyond exit={goesTo} state={state} onClose={onClose} />;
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
          onDevices={isBuilt('D1') ? () => send({ type: 'devices' }) : undefined}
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
          onSetUpAgain={() => setGoesTo({ to: 'P1' })}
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

/** Where a path leads that this flow does not show itself. */
function Beyond({
  exit: { to },
  state: { path },
  onClose,
}: {
  readonly exit: KeyExit;
  readonly state: KeyState;
  readonly onClose: () => void;
}): JSX.Element {
  switch (to) {
    case 'D1':
    case 'N1':
    case 'W1':
      return <NotBuilt id={to} />;
    default:
      return (
        <StartAgainLater
          noKeyWorks={path.kind === 'start_again' && path.origin === 'I1'}
          onClose={onClose}
        />
      );
  }
}

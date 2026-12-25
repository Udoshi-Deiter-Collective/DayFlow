import { type JSX, type ReactNode, useCallback, useEffect, useState } from 'react';
import { type AppKeys, keySession } from '../../src/workspace/messenger/clientHolder';
import {
  type KeyFlowPath,
  type KeyNotice,
  type KeyState,
  startKeyFlow,
} from '../../src/workspace/messenger/keyFlow';
import { createKeySession } from '../../src/workspace/messenger/keySession';
import { MessengerBoundary } from '../../src/workspace/messenger/MessengerBoundary';
import type { CloseGuard } from '../../src/workspace/messenger/MessengerDialog';
import { KeyFlow } from '../../src/workspace/messenger/MessengerFlow';
import {
  DeletionScheduled,
  Loading,
  MessagesAreOn,
  Offline,
  OtherTab,
  SignInEnded,
  StartAgainLater,
  Unavailable,
  Unsupported,
} from '../../src/workspace/messenger/screens/GeneralScreens';
import {
  ChooseAgeGroup,
  ChooseName,
  Introduction,
} from '../../src/workspace/messenger/screens/IntroScreens';
import {
  KeyDone,
  NewKeyUnclear,
  SetupInterrupted,
  StartAgainUnclear,
} from '../../src/workspace/messenger/screens/KeyResultScreens';
import { SaveKey, StopKey, Working } from '../../src/workspace/messenger/screens/KeyScreens';
import { Dialog } from '../../src/workspace/ui/Dialog';

/** The messenger's screens under their IDs from 03-UI-SPEC, each with the data it needs. */

const nothing = (): void => undefined;
const ask = new URLSearchParams(location.search);
const masked = ask.get('masked') === '1';
/** Not a real key. */
const KEY = 'EsT7 k2Pq 9aBc dW4x 7hJm N3rt YuZ8 pLq2 bVc6 Xw5e Rt9K mNb4';
const MARKS = { storageKeyId: null, identityKey: null, backupVersion: null };

/** The dialog as the app shows it, with its question before closing. */
function InDialog({
  children,
}: {
  readonly children: (close: () => void, guard: (g: CloseGuard | null) => void) => ReactNode;
}): JSX.Element {
  const [open, setOpen] = useState(true);
  const [guard, setGuard] = useState<CloseGuard | null>(null);
  const close = useCallback(() => setOpen(false), []);
  const keep = useCallback((next: CloseGuard | null) => setGuard(() => next), []);
  return (
    <main>
      <h1>Messenger states</h1>
      <p>{open ? 'Open' : 'Closed'}</p>
      <Dialog
        open={open}
        onClose={guard ?? close}
        closeOnBackdrop={guard === null}
        title="DayFlow Messenger"
        className="df-msg-dialog"
      >
        {children(close, keep)}
      </Dialog>
    </main>
  );
}
const still = (screen: (close: () => void) => JSX.Element) => (): JSX.Element => (
  <InDialog>{(close) => screen(close)}</InDialog>
);

/** The whole course with a pretended package. `?end=` is what the work ends with. */
const pretendKeys = (): AppKeys => {
  const end = ask.get('end');
  const wait = () => new Promise((resolve) => setTimeout(resolve, 400));
  return {
    inspect: async () =>
      end === 'interrupted'
        ? { kind: 'no_usable_setup', holdsKeys: false, marks: MARKS }
        : { kind: 'no_answer' },
    prepare: async () => ({
      text: KEY,
      prepared: { kind: 'prepared_key' },
      confirms: (typed) => typed.replace(/\s/g, '') === KEY.replace(/\s/g, '').slice(-8),
    }),
    run: async (_path, _key, onStep) => {
      for (const step of [1, 2, 3] as const) {
        onStep(step);
        await wait();
      }
      return end === null
        ? { kind: 'done', variant: 'setup', rescue: 'nothing_to_do' }
        : { kind: 'uncertain' };
    },
    settleKeptStores: async () => undefined,
    hasKeptStore: { getSnapshot: () => false, subscribe: () => nothing },
  };
};

function WholeKeyFlow(): JSX.Element {
  const [session] = useState(() => createKeySession(pretendKeys(), { kind: 'setup' }, null));
  useEffect(() => keySession.set(session), [session]);
  return (
    <InDialog>
      {(close, guard) => (
        <KeyFlow
          session={session}
          masked={masked}
          onClose={close}
          onGuard={guard}
          onRoute={async () => undefined}
        />
      )}
    </InDialog>
  );
}

const NEW_KEY: KeyFlowPath = { kind: 'new_key', reason: 'lost' };
const AFTER_WAIT: KeyFlowPath = {
  kind: 'start_again',
  origin: 'W1',
  waitUntil: '2026-12-31T15:40:00.000Z',
};
const saveKey = (path: KeyFlowPath, notice: KeyNotice | null = null) =>
  still(() => (
    <SaveKey state={startKeyFlow(path, notice)} send={nothing} recoveryKey={KEY} masked={masked} />
  ));
const stopKey = (path: KeyFlowPath, notice: KeyNotice | null = null) =>
  still(() => <StopKey state={startKeyFlow(path, notice)} send={nothing} />);
const working = (path: KeyFlowPath, step: KeyState['step']) =>
  still(() => <Working state={{ ...startKeyFlow(path), screen: 'K3', step }} />);
const done = (variant: 'setup' | 'lost' | 'seen' | 'no_backup' | 'start_again', someLost = false) =>
  still((close) => (
    <KeyDone
      done={{ variant, someLost }}
      onDone={close}
      onDevices={ask.has('devices') ? nothing : undefined}
    />
  ));
const unclear = (close: () => void) => ({
  isChecking: false,
  isStillUnclear: true,
  onCheck: nothing,
  onClose: close,
});

function Name({ close }: { readonly close: () => void }): JSX.Element {
  const [name, setName] = useState('');
  return (
    <ChooseName
      name={name}
      isRefused={ask.has('refused')}
      onName={setName}
      onContinue={close}
      onBack={nothing}
    />
  );
}

/** Breaks once, so that "Try again" can work. */
function Fault(): JSX.Element {
  const [isRepaired, setIsRepaired] = useState(false);
  return (
    <InDialog>
      {(close) => (
        <MessengerBoundary
          fallback={(retry) => (
            <Unavailable
              onTryAgain={async () => {
                setIsRepaired(true);
                retry();
              }}
              onClose={close}
            />
          )}
        >
          <Breaks isRepaired={isRepaired} onClose={close} />
        </MessengerBoundary>
      )}
    </InDialog>
  );
}
function Breaks(props: { readonly isRepaired: boolean; readonly onClose: () => void }) {
  if (!props.isRepaired) throw new Error('A fault in the messenger');
  return <MessagesAreOn onClose={props.onClose} />;
}

export const SCREENS: Readonly<Record<string, () => JSX.Element>> = {
  fault: Fault,
  ready: still((close) => <MessagesAreOn onClose={close} />),
  T1: still((close) => <Introduction onStart={nothing} onClose={close} />),
  T2: still((close) => <Name close={close} />),
  T3: still(() => <ChooseAgeGroup onChosen={async () => undefined} onBack={nothing} />),
  U1: still((close) => <Unavailable onTryAgain={async () => undefined} onClose={close} />),
  G1: still((close) => <Loading step="opening" onClose={close} />),
  G2: still((close) => <Offline onClose={close} />),
  G3: still((close) => <Unsupported onClose={close} />),
  'G4-deleted': still((close) => (
    <SignInEnded keptUntil={null} onSignIn={nothing} onClose={close} />
  )),
  'G4-kept': still((close) => (
    <SignInEnded keptUntil={Date.UTC(2026, 11, 31, 14, 10)} onSignIn={nothing} onClose={close} />
  )),
  G5: still((close) => <OtherTab onClose={close} />),
  G6: still((close) => <DeletionScheduled onOpenAccount={nothing} onClose={close} />),
  'start-again-later': still((close) => <StartAgainLater noKeyWorks={false} onClose={close} />),
  'start-again-later-no-key': still((close) => <StartAgainLater noKeyWorks onClose={close} />),
  'key-flow': WholeKeyFlow,
  K1: saveKey({ kind: 'setup' }),
  'K1-unfinished': saveKey({ kind: 'finish' }, 'setup_unfinished'),
  'K1-new': saveKey(NEW_KEY),
  'K1-seen': saveKey({ kind: 'new_key', reason: 'seen' }),
  'K1-new-undone': saveKey(NEW_KEY, 'key_change_undone'),
  'K1-new-unfinished': saveKey(NEW_KEY, 'key_change_unfinished'),
  X1: stopKey({ kind: 'setup' }),
  'X1-new': stopKey(NEW_KEY),
  'X1-unfinished': stopKey(NEW_KEY, 'key_change_unfinished'),
  'X1-start-again': stopKey(AFTER_WAIT),
  K3: working({ kind: 'setup' }, 2),
  'K3-new': working(NEW_KEY, 1),
  'K3-start-again': working(AFTER_WAIT, 3),
  K4: done('setup'),
  'K4-lost': done('lost'),
  'K4-seen': done('seen'),
  'K4-no-backup': done('no_backup'),
  'K4-start-again': done('start_again', true),
  K5: still((close) => <NewKeyUnclear {...unclear(close)} />),
  K6: still((close) => <StartAgainUnclear {...unclear(close)} />),
  I1: still((close) => (
    <SetupInterrupted wasRefused={false} onSetUpAgain={nothing} onClose={close} />
  )),
  'I1-refused': still((close) => (
    <SetupInterrupted wasRefused onSetUpAgain={nothing} onClose={close} />
  )),
};

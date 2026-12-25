import { type JSX, useEffect, useSyncExternalStore } from 'react';
import type { CloseGuard } from './MessengerDialog';
import { BeforeWait } from './screens/BeforeWaitScreen';
import { Loading } from './screens/GeneralScreens';
import {
  ConfirmIdentity,
  L2_NOTICES,
  LookForKey,
  NoWay,
  StartAgain,
} from './screens/StartAgainScreens';
import { TheWait } from './screens/WaitScreen';
import { dayAndTime } from './screens/when';
import type { StartAgainView as Shown, StartAgainSession } from './startAgainSession';
import { STOPPED_WAIT, type WaitButton, waitView } from './waitView';

const ASK_AGAIN_MS = 60_000;
/** The longest that a timer can wait. */
const LONGEST_MS = 2_147_000_000;

/**
 * Asks the relay where the wait stands: at the time that it named, and when the page becomes
 * visible; never while it is hidden. The clock only chooses the moment to ask. What the wait is
 * comes from the answer.
 */
function useAsksAgain(
  wait: Extract<Shown, { screen: 'W1' }>['wait'] | null,
  ask: () => void,
): void {
  const endsAt =
    wait === null || wait === 'starting' ? null : wait.state === 'waiting' ? wait.endsAt : null;
  const isRunning = wait !== null && (wait === 'starting' || wait.state !== 'over');
  useEffect(() => {
    if (!isRunning) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const plan = (): void => {
      clearTimeout(timer);
      if (endsAt === null || document.visibilityState !== 'visible') return;
      const wait = Math.min(Math.max(endsAt - Date.now(), ASK_AGAIN_MS), LONGEST_MS);
      timer = setTimeout(() => {
        ask();
        plan();
      }, wait);
    };
    const seen = (): void => {
      if (document.visibilityState === 'visible') ask();
      plan();
    };
    plan();
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [isRunning, endsAt, ask]);
}

/** L1, L2, P1, P2, W0 and W1, on the session that leads through starting again. */
export function StartAgainView({
  session,
  onOpenAccount,
  onGuard,
}: {
  readonly session: StartAgainSession;
  readonly onOpenAccount: () => void;
  readonly onGuard: (guard: CloseGuard | null) => void;
}): JSX.Element {
  const state = useSyncExternalStore(session.state.subscribe, session.state.getSnapshot);
  const { origin, said, hasOldStore, isFirstSetup, view } = state;
  const { screen } = view;

  // Where something was typed or a key was saved, a click outside must not end it by accident.
  const isGuarded = screen === 'P1' || screen === 'W0';
  useAsksAgain(view.screen === 'W1' ? view.wait : null, session.checkWait);
  useEffect(() => {
    if (!isGuarded) return;
    onGuard(session.close);
    return () => onGuard(null);
  }, [isGuarded, session, onGuard]);

  // After A2 the person goes back to it. No other screen leads back.
  const back = origin === 'A2' ? session.back : undefined;
  switch (view.screen) {
    case 'asking':
    case 'keys':
      return <Loading step={null} onClose={session.close} />;
    case 'L1':
      return (
        <LookForKey
          key="L1"
          devices={view.devices}
          notice={view.notice === null ? null : STOPPED_WAIT[view.notice]}
          noKeyWorks={origin === 'row12' || said.noKeyWorks}
          isChecking={view.isChecking}
          onEnterKey={session.enterKey}
          onUseDevice={session.useDevice}
          onNothingLeft={session.ask}
        />
      );
    case 'L2':
      return (
        <StartAgain
          key="L2"
          view={view}
          said={said}
          hasOldStore={hasOldStore}
          onBack={session.back}
          onContinue={session.goOn}
          onTryAgain={session.ask}
        />
      );
    case 'P1':
      return (
        <ConfirmIdentity
          // A new method is a new question, so its heading is read again.
          key={`P1-${view.method}`}
          view={view}
          said={said}
          isFirstSetup={isFirstSetup}
          onConfirm={session.confirm}
          onStop={session.close}
          onCantUse={session.cantUse}
          onSendNewCode={session.sendNewCode}
        />
      );
    case 'P2':
      return (
        <NoWay
          key="P2"
          view={view}
          said={said}
          hasOldStore={hasOldStore}
          onEnterKey={session.enterKey}
          onSignOut={session.signOut}
          onBack={back}
          onClose={session.close}
        />
      );
    case 'W0':
      return (
        <BeforeWait
          key={`W0-${view.wait.kind === 'ask' ? view.wait.method : 'none'}`}
          wait={view.wait}
          isCodeNew={view.isCodeNew}
          said={said}
          onStart={session.confirm}
          onLook={session.back}
          onCantUse={session.cantUse}
          onSendNewCode={session.sendNewCode}
          onCheckAgain={session.checkAgain}
          onOpenAccount={onOpenAccount}
          // From the second wait the way back is W1.
          onBack={view.wait.kind === 'ask' && view.wait.isSecond ? session.back : back}
          onClose={session.close}
        />
      );
    case 'W1': {
      const { wait, later } = view;
      const shown = waitView({
        wait,
        said,
        choice: view.choice,
        starts: view.starts,
        canGoWeaker: view.canGoWeaker,
        when: dayAndTime,
      });
      const press: Readonly<Record<WaitButton, () => void>> = {
        close: session.close,
        enter_key: session.enterKey,
        use_stronger: session.useStronger,
        stop: session.stopWait,
        go_on: session.useWait,
        cant_use_app: session.cantUse,
        look_for_key: session.lookForKey,
        start_again: session.startAfterWait,
        check_again: session.checkWait,
      };
      return (
        <TheWait
          // A new state is a new screen, so its heading is read.
          key={`W1-${shown.state}`}
          view={shown}
          notice={view.notice === null ? null : L2_NOTICES[view.notice]}
          isStopping={view.isStopping}
          unclearStops={view.unclearStops}
          isChecking={view.isChecking}
          later={
            later === null ? null : later !== 'gone' && later.state === 'ready' ? 'ready' : 'ended'
          }
          onPress={(does) => press[does]()}
          onContinue={session.continueWait}
        />
      );
    }
  }
}

import { type JSX, useEffect, useSyncExternalStore } from 'react';
import type { CloseGuard } from './MessengerDialog';
import { BeforeWait, WaitStandIn } from './screens/BeforeWaitScreen';
import { Loading } from './screens/GeneralScreens';
import { ConfirmIdentity, LookForKey, NoWay, StartAgain } from './screens/StartAgainScreens';
import type { StartAgainSession } from './startAgainSession';

/** L1, L2, P1, P2 and W0, on the session that leads through starting again. */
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
          onBack={back}
          onClose={session.close}
        />
      );
    case 'W1':
      return (
        <WaitStandIn
          key="W1"
          wait={view.wait}
          said={said}
          onGoOn={session.useWait}
          onClose={session.close}
        />
      );
  }
}

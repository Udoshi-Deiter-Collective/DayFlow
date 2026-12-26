import { type JSX, Suspense, useEffect, useSyncExternalStore } from 'react';
import { lazyPart } from '../../version/lazyPart';
import type { WorkspaceRoute } from '../router';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { startHeartbeat } from './people/heartbeat';
import { hasMark, messengerNote, signOutRequest } from './signOutRequest';

const SignOutGuard = lazyPart(() => import('./SignOutGuard').then((m) => m.SignOutGuard));
const CallHost = lazyPart(() => import('./calls/CallHost').then((m) => m.CallHost));
const MessengerNotices = lazyPart(() =>
  import('./MessengerNotices').then((m) => m.MessengerNotices),
);

export interface MessengerPartsProps {
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly onAccount: (isOpen: boolean) => void;
  /** The Privacy Curtain. */
  readonly masked: boolean;
  /** In these hours no call rings. Null: quiet hours are off. */
  readonly quietHours: { readonly start: string; readonly end: string } | null;
  readonly isPageOpen: boolean;
}

/**
 * What the messenger does outside its own page. The workspace loads this small part only where
 * something of it applies, and each piece loads by itself: the question before a sign-out, the
 * notices above the board, and the care for messages that were on in this browser.
 */
export function MessengerParts({
  onNavigate,
  onAccount,
  masked,
  quietHours,
  isPageOpen,
}: MessengerPartsProps): JSX.Element {
  const { accountId, failedRefresh, hasLiveSession } = useAuth();
  const signingOut = useSyncExternalStore(signOutRequest.subscribe, signOutRequest.getSnapshot);
  const note = useSyncExternalStore(messengerNote.subscribe, messengerNote.getSnapshot);

  // Messages were on in this browser: a sign-in that begins or ends decides what stays (D-33).
  useEffect(() => {
    if (!hasMark()) return;
    void import('./messengerHost')
      .then((m) => m.startMessenger({ accountId, failedRefresh }, hasLiveSession))
      .catch(() => undefined);
  }, [accountId, failedRefresh, hasLiveSession]);

  // The board says who waits, also while the messenger's window is closed.
  const { setMessengerSignals } = useBoard();
  useEffect(() => {
    if (!hasLiveSession || accountId === null || !hasMark()) return;
    let stop: (() => void) | null = null;
    let isCurrent = true;
    void import('./board/boardFeed')
      .then((m) => {
        if (isCurrent) stop = m.startBoardFeed(accountId, setMessengerSignals);
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
      stop?.();
      setMessengerSignals([]);
    };
  }, [accountId, hasLiveSession, setMessengerSignals]);

  // While DayFlow is open with messages on, others see this person as online.
  useEffect(() => {
    if (accountId === null || !hasLiveSession || !hasMark()) return;
    return startHeartbeat();
  }, [accountId, hasLiveSession]);

  return (
    <>
      <Suspense fallback={null}>
        <CallHost masked={masked} quietHours={quietHours} isPageOpen={isPageOpen} />
      </Suspense>
      {hasLiveSession && note ? (
        <Suspense fallback={null}>
          <MessengerNotices
            // Another account is another story.
            key={accountId}
            note={note}
            onOpenMessenger={() => onNavigate('messages')}
            onOpenAccount={() => onAccount(true)}
          />
        </Suspense>
      ) : null}
      {signingOut ? (
        <Suspense fallback={null}>
          <SignOutGuard
            request={signingOut}
            onSignedOut={() => {
              onAccount(false);
              onNavigate('login');
            }}
            onMessages={() => {
              onAccount(false);
              onNavigate('messages');
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}

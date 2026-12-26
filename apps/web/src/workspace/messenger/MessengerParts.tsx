import { type JSX, Suspense, useEffect, useSyncExternalStore } from 'react';
import { lazyPart } from '../../version/lazyPart';
import type { WorkspaceRoute } from '../router';
import { useAuth } from '../state/authStore';
import { useBoard } from '../state/boardStore';
import { openRequest } from './openRequest';
import { startHeartbeat } from './people/heartbeat';
import { hasMark, messengerNote, signOutRequest } from './signOutRequest';

const MessagesPage = lazyPart(() => import('./MessagesPage').then((m) => m.MessagesPage));
const SignOutGuard = lazyPart(() => import('./SignOutGuard').then((m) => m.SignOutGuard));
const CallHost = lazyPart(() => import('./calls/CallHost').then((m) => m.CallHost));
const MessengerNotices = lazyPart(() =>
  import('./MessengerNotices').then((m) => m.MessengerNotices),
);

export interface MessengerPartsProps {
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly onAccount: (isOpen: boolean) => void;
  /** The messenger's window is open. */
  readonly isPageOpen: boolean;
  readonly onClose: () => void;
}

/**
 * What there is of the messenger. The workspace loads this small part only where something of it
 * applies, and each piece loads by itself: its window, the question before a sign-out, the notices
 * above the board, and the care for messages that were on in this browser.
 */
export function MessengerParts({
  onNavigate,
  onAccount,
  isPageOpen,
  onClose,
}: MessengerPartsProps): JSX.Element {
  const { accountId, failedRefresh, hasLiveSession } = useAuth();
  const signingOut = useSyncExternalStore(signOutRequest.subscribe, signOutRequest.getSnapshot);
  const note = useSyncExternalStore(messengerNote.subscribe, messengerNote.getSnapshot);

  // Asked for by the board or by Glance. The chats page takes the name from it. Both ask only where
  // there are messages, so this part is loaded when they do.
  const wanted = useSyncExternalStore(openRequest.subscribe, openRequest.getSnapshot);
  useEffect(() => {
    if (wanted !== null) onNavigate('messages');
  }, [wanted, onNavigate]);

  // Messages were on in this browser: a sign-in that begins or ends decides what stays (D-33).
  useEffect(() => {
    if (!hasMark()) return;
    void import('./messengerHost')
      .then((m) => m.startMessenger({ accountId, failedRefresh }, hasLiveSession))
      .catch(() => undefined);
  }, [accountId, failedRefresh, hasLiveSession]);

  // The board says who waits, also while the messenger's window is closed.
  const { state, setMessengerSignals } = useBoard();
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
        <CallHost
          masked={state.tuning.privacy}
          quietHours={state.quiet ? { start: state.start, end: state.end } : null}
          isPageOpen={isPageOpen}
        />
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
      {isPageOpen ? (
        <Suspense fallback={null}>
          <MessagesPage
            masked={state.tuning.privacy}
            onClose={onClose}
            onSignIn={() => onNavigate('login')}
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

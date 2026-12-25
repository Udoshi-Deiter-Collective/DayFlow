import { type JSX, Suspense, useEffect, useSyncExternalStore } from 'react';
import { lazyPart } from '../../version/lazyPart';
import type { WorkspaceRoute } from '../router';
import { useAuth } from '../state/authStore';
import { messengerNote, signOutRequest } from './signOutRequest';

const SignOutGuard = lazyPart(() => import('./SignOutGuard').then((m) => m.SignOutGuard));
const MessengerNotices = lazyPart(() =>
  import('./MessengerNotices').then((m) => m.MessengerNotices),
);

export interface MessengerPartsProps {
  readonly onNavigate: (route: WorkspaceRoute) => void;
  readonly onAccount: (isOpen: boolean) => void;
}

/**
 * What the messenger does outside its own page. The workspace loads this small part only where
 * something of it applies, and each piece loads by itself: the question before a sign-out, the
 * notices above the board, and the care for messages that were on in this browser.
 */
export function MessengerParts({ onNavigate, onAccount }: MessengerPartsProps): JSX.Element {
  const { accountId, failedRefresh, hasLiveSession } = useAuth();
  const signingOut = useSyncExternalStore(signOutRequest.subscribe, signOutRequest.getSnapshot);
  const note = useSyncExternalStore(messengerNote.subscribe, messengerNote.getSnapshot);

  // Messages were on in this browser: a sign-in that begins or ends decides what stays (D-33).
  useEffect(() => {
    if (!Object.keys(localStorage).some((key) => key.startsWith('dayflow-messenger-'))) return;
    const isFresh = failedRefresh === null;
    void import('./messengerHost')
      .then((m) => m.startMessenger({ accountId, failedRefresh, isFresh }, hasLiveSession))
      .catch(() => undefined);
  }, [accountId, failedRefresh, hasLiveSession]);

  return (
    <>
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
            onClose={() => signOutRequest.set(null)}
            onSignedOut={() => {
              signOutRequest.set(null);
              onAccount(false);
              onNavigate('login');
            }}
          />
        </Suspense>
      ) : null}
    </>
  );
}

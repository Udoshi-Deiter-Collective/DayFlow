import { type JSX, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { lazyPart } from '../../version/lazyPart';
import { workspaceStorage } from '../state/storage';
import { Dialog } from '../ui/Dialog';
import { hasHeldInvite } from './contacts/inviteLink';
import type { MessengerStart } from './devicesPlace';
import { SignInForInvite } from './screens/GeneralScreens';
import { isMessengerOffered, useSignIn } from './useMessenger';
import './messenger.css';

const MessengerFlow = lazyPart(() => import('./MessengerFlow').then((m) => m.MessengerFlow));

/** "Messages were on here" (`setNote` in the package). */
const NOTE = 'dayflow-messenger-note';

export interface MessengerDialogProps {
  readonly onClose: () => void;
  /** This device is ready, so the chats can open. */
  readonly onReady: (scope: string) => void;
  /** The Privacy Curtain. */
  readonly masked: boolean;
  readonly onSignIn: () => void;
  readonly onOpenAccount: () => void;
  /** Opens at the devices or at a comparison, in place of what routing would show. */
  readonly startAt?: MessengerStart | undefined;
}

/** What a screen does with the wish to close. While one is set, a click outside does nothing. */
export type CloseGuard = () => void;

/**
 * Everything before the chats: setup, recovery, and what keeps messages closed (ADR-0015). While the
 * relay does not offer the messenger, this says so, after one question to the relay and without
 * loading anything else (D-38).
 */
export function MessengerDialog({
  onClose,
  onReady,
  masked,
  onSignIn,
  onOpenAccount,
  startAt,
}: MessengerDialogProps): JSX.Element {
  const signIn = useSignIn();
  const { kind } = signIn;
  const [offered, setOffered] = useState<boolean | 'unknown' | null>(null);
  const [guard, setGuard] = useState<CloseGuard | null>(null);
  const isAsked = useRef(false);

  useEffect(() => {
    if (kind !== 'in' || isAsked.current) return;
    isAsked.current = true;
    void isMessengerOffered().then(setOffered);
  }, [kind]);
  const guardClosing = useCallback((next: CloseGuard | null) => setGuard(() => next), []);

  const hasNote = workspaceStorage.getItem(NOTE, { scoped: false }) !== null;
  const isWaiting = kind === 'settling' || (kind === 'in' && offered === null);
  const isToday = kind === 'in' ? offered === false : !hasNote;

  if (kind === 'none' && !hasNote && hasHeldInvite()) {
    return (
      <Dialog open onClose={onClose} title="DayFlow Messenger" className="df-msg-dialog">
        <SignInForInvite onSignIn={onSignIn} onClose={onClose} />
      </Dialog>
    );
  }
  if (!isWaiting && isToday) return <Today onClose={onClose} />;
  return (
    <Dialog
      open
      onClose={guard ?? onClose}
      closeOnBackdrop={guard === null}
      title="DayFlow Messenger"
      className="df-msg-dialog"
    >
      {isWaiting ? null : (
        <Suspense fallback={null}>
          <MessengerFlow
            signIn={signIn}
            offered={offered ?? 'unknown'}
            masked={masked}
            today={<TodayText />}
            onClose={onClose}
            onReady={onReady}
            onGuard={guardClosing}
            onSignIn={onSignIn}
            onOpenAccount={onOpenAccount}
            startAt={startAt}
          />
        </Suspense>
      )}
    </Dialog>
  );
}

const TodayText = (): JSX.Element => (
  <>
    <p>Messenger isn’t available yet. We’re still building it.</p>
    <p>When it’s ready, you’ll open your conversations here.</p>
  </>
);

const Today = ({ onClose }: Pick<MessengerDialogProps, 'onClose'>): JSX.Element => (
  <Dialog
    open
    onClose={onClose}
    title="DayFlow Messenger"
    description="Private chat, calls and file sharing between DayFlow users."
  >
    <TodayText />
  </Dialog>
);

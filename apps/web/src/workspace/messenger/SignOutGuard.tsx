import type { BackupState, Unsent } from '@dayflow/messenger';
import { type JSX, useCallback, useEffect, useRef, useState } from 'react';
import { authApi } from '../api/authApi';
import { useAuth } from '../state/authStore';
import { Dialog } from '../ui/Dialog';
import { closeClient, pauseSending } from './clientHolder';
import { forgetInvite } from './contacts/inviteLink';
import { alone, signOutSteps } from './localData';
import { MessengerBoundary } from './MessengerBoundary';
import { placeRequest } from './placeRequest';
import {
  BackupUnfinished,
  type BackupView,
  CopyLeft,
  HaveYourKey,
  type SignOutProblem,
} from './screens/SignOutScreens';
import { deleteAfterEnd, resumeSignOut, runSignOut, type SignOutResult } from './signOutOrder';
import { type SignOutRequest, signOutRequest } from './signOutRequest';
import { openMessengerClient } from './useMessenger';
import './messenger.css';

export interface SignOutGuardProps {
  readonly request: SignOutRequest;
  readonly onSignedOut: () => void;
  /** Closes what is open above the workspace and shows the messages page. */
  readonly onMessages: () => void;
}

const viewOf = (backup: BackupState, hasKeptStore: boolean): BackupView => {
  if (hasKeptStore) return 'old_store';
  if (backup === 'complete' || backup === 'running') return backup;
  return backup === 'unknown' ? 'checking' : 'unreachable';
};

const onClose = (): void => signOutRequest.set(null);

const NOTHING_UNSENT: Unsent = { messages: 0, drafts: 0 };

/**
 * Opens the messenger if it is not open, because keys that arrived meanwhile still wait on the
 * server. "Complete" could be false without them.
 */
function useMessagesHere(scope: string | null): {
  readonly backup: BackupView;
  readonly unsent: Unsent;
} {
  const [view, setView] = useState<BackupView>('checking');
  const [unsent, setUnsent] = useState(NOTHING_UNSENT);
  useEffect(() => {
    if (scope === null) return;
    let stop = (): void => undefined;
    let isOver = false;
    void openMessengerClient(scope).then((opened) => {
      if (isOver) return;
      if (opened.kind !== 'open') return setView('unreachable');
      const { backup, keys, closed, unsent: waiting } = opened.client;
      const look = (): void => {
        setView(viewOf(backup.getSnapshot(), keys.hasKeptStore.getSnapshot()));
        setUnsent(waiting.getSnapshot());
      };
      const leave = [backup, keys.hasKeptStore, waiting].map((part) => part.subscribe(look));
      stop = () => {
        for (const unsubscribe of leave) unsubscribe();
      };
      look();
      void closed.then(() => {
        stop();
        if (!isOver) setView('unreachable');
      });
    });
    return () => {
      isOver = true;
      stop();
    };
  }, [scope]);
  return { backup: view, unsent };
}

/** Whether the relay has scheduled the deletion, also if its answer was lost. */
const scheduleDeletion = (): Promise<boolean> =>
  authApi.scheduleAccountDeletion().then(
    () => true,
    () =>
      authApi.getAccountProfile().then(
        ({ account }) => Boolean(account.deletionScheduledFor),
        () => false,
      ),
  );

/** The page is another one now, so the button that began it is gone. */
function focusLoginPage(triesLeft = 20): void {
  const heading = document.querySelector<HTMLElement>('.df-auth-head h1');
  if (heading !== null) {
    heading.tabIndex = -1;
    heading.focus();
  } else if (triesLeft > 0) setTimeout(() => focusLoginPage(triesLeft - 1), 100);
}

function Question({ request, onSignedOut, onMessages }: SignOutGuardProps): JSX.Element {
  const { kind, deviceId, onScheduled } = request;
  const { accountId, askSignIn, signOut } = useAuth();
  // Whose messages these are, also after the sign-in is over.
  const [scope] = useState(accountId);
  const { backup, unsent } = useMessagesHere(scope);
  const [isSecond, setIsSecond] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [problem, setProblem] = useState<SignOutProblem>(null);
  const [isCopyLeft, setIsCopyLeft] = useState(false);
  const isUnclear = useRef(false);

  const end = useCallback(
    async (whenEnded: () => Promise<void>): Promise<boolean> => {
      if (kind !== 'sign_out_device' || deviceId === undefined) return signOut(whenEnded);
      await authApi.revokeDevice(deviceId);
      await whenEnded();
      // The relay has ended the sign-in with the device. This only lets the app forget it.
      if (!(await signOut())) await askSignIn();
      return true;
    },
    [kind, deviceId, signOut, askSignIn],
  );

  const leave = (): void => {
    forgetInvite();
    onClose();
    onSignedOut();
    focusLoginPage();
  };
  const finish = (result: SignOutResult): void => {
    isUnclear.current = result === 'failed';
    if (result === 'done') {
      leave();
      return;
    }
    setIsWorking(false);
    if (result === 'copy_left') setIsCopyLeft(true);
    else setProblem('failed');
  };
  const go = async (): Promise<void> => {
    setIsWorking(true);
    setProblem(null);
    if (kind === 'delete_account') {
      pauseSending(true);
      if (await scheduleDeletion()) {
        // The messages stay: the person may cancel, and what was not backed up is rescued then.
        await closeClient(null);
        onClose();
        onScheduled?.();
        return;
      }
      pauseSending(false);
      return finish('failed');
    }
    if (scope === null) return finish((await signOut()) ? 'done' : 'failed');
    const steps = { ...signOutSteps(scope), ask: askSignIn, end };
    finish(await alone(() => runSignOut(steps)).catch(() => 'failed' as const));
  };
  const tryAgain = async (): Promise<void> => {
    if (scope === null) return;
    setIsWorking(true);
    finish(await alone(() => deleteAfterEnd(signOutSteps(scope))));
  };
  /** The mark of a sign-out without any answer must not keep the messenger closed. */
  const stay = (): void => {
    if (isWorking) return;
    onClose();
    if (!isUnclear.current || scope === null || kind === 'delete_account') return;
    const steps = { ...signOutSteps(scope), ask: askSignIn };
    void alone(() => resumeSignOut(steps)).then(
      (result) => (result === 'failed' ? undefined : leave()),
      () => undefined,
    );
  };

  /** Nothing is signed out. The messages page asks why the key is needed, and says if it can't. */
  const newKey = (): void => {
    if (isWorking) return;
    stay();
    placeRequest.set({ at: 'N1', notice: null });
    onMessages();
  };

  const shared = { kind, unsent, isWorking, problem, onStay: stay, onGo: () => void go() };
  return (
    <Dialog
      open
      onClose={isCopyLeft && !isWorking ? leave : stay}
      closeOnBackdrop={false}
      title={kind === 'delete_account' ? 'Delete account' : 'Sign out'}
      className="df-msg-dialog"
    >
      {isCopyLeft ? (
        <CopyLeft key="copy" isWorking={isWorking} onTryAgain={() => void tryAgain()} />
      ) : isSecond ? (
        // Without messages in this browser there is nothing that a new key would open.
        <HaveYourKey key="second" {...shared} onNewKey={scope === null ? undefined : newKey} />
      ) : (
        <BackupUnfinished
          key="first"
          {...shared}
          backup={backup}
          onContinue={() => setIsSecond(true)}
        />
      )}
    </Dialog>
  );
}

/** O1, once for the whole workspace. Nobody signs out without knowing what it costs (D-16). */
export const SignOutGuard = (props: SignOutGuardProps): JSX.Element => (
  <MessengerBoundary fallback={() => <Closed />}>
    <Question {...props} />
  </MessengerBoundary>
);

function Closed(): null {
  useEffect(onClose, []);
  return null;
}

import type { Unsent } from '@dayflow/messenger';
import type { JSX } from 'react';
import { MessengerScreen, type ScreenAction, Warning } from '../MessengerScreen';
import type { SignOutKind } from '../signOutRequest';

/** O1: what a sign-out, or deleting the account, costs. */

/** `old_store`: messages of an earlier sign-in that only the recovery key can bring over. */
export type BackupView = 'checking' | 'running' | 'unreachable' | 'old_store' | 'complete';
export type SignOutProblem = 'failed' | null;

export interface SignOutScreenProps {
  readonly kind: SignOutKind;
  readonly unsent: Unsent;
  readonly isWorking: boolean;
  readonly problem: SignOutProblem;
  readonly onStay: () => void;
  readonly onGo: () => void;
  /** On the second question: the way for someone who has no key. Absent: no such button. */
  readonly onNewKey?: (() => void) | undefined;
}

const BACKUP: Readonly<Record<Exclude<BackupView, 'old_store'>, string>> = {
  checking: 'Checking your backup…',
  running: 'Backing up…',
  unreachable: 'We can’t reach your backup right now.',
  complete: 'Your backup is done. You can continue.',
};

const isDeleting = (kind: SignOutKind): boolean => kind === 'delete_account';
const actions = (
  { kind, isWorking, onStay, onGo }: SignOutScreenProps,
  go: string,
  style?: ScreenAction['style'],
): readonly ScreenAction[] => [
  {
    label: isDeleting(kind) ? 'Keep my account' : 'Stay signed in',
    style: 'primary',
    isBusy: isWorking,
    onPress: onStay,
  },
  {
    label: isWorking && !isDeleting(kind) ? 'Signing out…' : go,
    ...(style === undefined ? {} : { style }),
    isBusy: isWorking,
    onPress: onGo,
  },
];

const Problem = ({ kind, problem }: SignOutScreenProps): JSX.Element | null =>
  problem === null ? null : (
    <p role="alert">
      {isDeleting(kind)
        ? 'We couldn’t schedule the deletion. Nothing was changed. Try again.'
        : 'We couldn’t sign you out. Nothing was deleted. Try again.'}
    </p>
  );
/** Deleting the account keeps them, because the person may cancel that. */
const NotSentYet = ({ kind, unsent }: SignOutScreenProps): JSX.Element | null => {
  const { messages, drafts } = unsent;
  if (isDeleting(kind) || (messages === 0 && drafts === 0)) return null;
  return (
    <Warning isDanger>
      {messages === 0
        ? null
        : messages === 1
          ? 'You have 1 message that hasn’t been sent yet. It is lost if you sign out.'
          : `You have ${messages} messages that haven’t been sent yet. They are lost if you sign out.`}
      {messages > 0 && drafts > 0 ? ' ' : null}
      {drafts === 0
        ? null
        : drafts === 1
          ? 'You have text in 1 chat that you haven’t sent. It is lost if you sign out.'
          : `You have text in ${drafts} chats that you haven’t sent. It is lost if you sign out.`}
    </Warning>
  );
};
/** Which devices have messages is not known before plan 20, so this always stands here. */
const OtherDevices = (): JSX.Element => (
  <p>
    Your other devices may have messages that aren’t backed up yet. Those may be lost too. Open
    DayFlow Messenger on each of them first and wait until the backup is done.
  </p>
);

export function BackupUnfinished({
  backup,
  onContinue,
  ...props
}: SignOutScreenProps & {
  readonly backup: BackupView;
  readonly onContinue: () => void;
}): JSX.Element {
  const isDelete = isDeleting(props.kind);
  const isDone = backup === 'complete' && !props.isWorking;
  return (
    <MessengerScreen
      heading="Your messages aren’t fully backed up"
      status={backup === 'old_store' ? '' : BACKUP[backup]}
      actions={actions(props, isDelete ? 'Delete account' : 'Sign out and lose them', 'danger')}
      footer={
        // Its place is there from the start, because the dialog is centred and would move.
        <div className="df-msg__actions" data-empty={!isDone || undefined}>
          <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onContinue}>
            Continue
          </button>
        </div>
      }
    >
      <Warning isDanger>
        {isDelete
          ? 'If you delete your account now, you may lose some messages for good, even if you cancel later. Nobody can get them back.'
          : 'If you sign out now, you may lose some messages for good. Nobody can get them back.'}
      </Warning>
      <NotSentYet {...props} />
      {backup === 'old_store' ? (
        <p>
          Some messages on this device may not be backed up yet. To back them up, open DayFlow
          Messenger and enter your recovery key.
        </p>
      ) : (
        <p>Stay online until this is done. You need your recovery key when you sign in again.</p>
      )}
      {isDelete ? <OtherDevices /> : null}
      <Problem {...props} />
    </MessengerScreen>
  );
}

/** "Make a new recovery key" leaves the question and leads to N1, which says if it is possible. */
export function HaveYourKey(props: SignOutScreenProps): JSX.Element {
  const isDelete = isDeleting(props.kind);
  const { onNewKey, isWorking } = props;
  const newKey: readonly ScreenAction[] =
    onNewKey === undefined
      ? []
      : [{ label: 'Make a new recovery key', isBusy: isWorking, onPress: onNewKey }];
  return (
    <MessengerScreen
      heading="Do you have your recovery key?"
      actions={[
        ...(isDelete
          ? actions(props, 'Delete account', 'danger')
          : actions(props, 'I have my key, sign out')),
        ...newKey,
      ]}
    >
      <p>
        {isDelete
          ? 'Messages are off as soon as you choose “Delete account”. You can cancel for 30 days. After cancelling, you need your recovery key to open your messages.'
          : 'Signing out deletes the messages on this device. You need your recovery key to open them again.'}
      </p>
      <NotSentYet {...props} />
      {isDelete ? <OtherDevices /> : null}
      <Problem {...props} />
    </MessengerScreen>
  );
}

export const CopyLeft = ({
  isWorking,
  onTryAgain,
}: {
  readonly isWorking: boolean;
  readonly onTryAgain: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading="Messages are still here"
    status={isWorking ? 'Trying…' : ''}
    actions={[{ label: 'Try again', style: 'primary', isBusy: isWorking, onPress: onTryAgain }]}
  >
    <Warning isDanger>
      You’re signed out, but this browser still has a copy of your messages. Close all other DayFlow
      tabs, then try again.
    </Warning>
  </MessengerScreen>
);

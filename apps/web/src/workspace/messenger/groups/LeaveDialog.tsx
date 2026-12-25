import type { JSX } from 'react';
import { Failure, MessageDialog, nameFor, useAttempt } from '../MessageDialog';
import { MessengerScreen } from '../MessengerScreen';

export interface LeaveDialogProps {
  readonly chat:
    | { readonly kind: 'group'; readonly name: string; readonly isMadeByMe: boolean }
    | { readonly kind: 'direct'; readonly name: string; readonly isContact: boolean };
  readonly masked: boolean;
  readonly onLeave: () => Promise<unknown>;
  /** After it has worked. The chat is off the list, so the focus goes there. */
  readonly onLeft: () => void;
  readonly onClose: () => void;
}

const headingOf = ({ kind, name }: LeaveDialogProps['chat'], masked: boolean): string => {
  if (kind === 'direct') return `Leave this chat with ${nameFor(name, masked)}?`;
  return masked ? 'Leave this group?' : `Leave “${name}”?`;
};

export function LeaveDialog({
  chat,
  masked,
  onLeave,
  onLeft,
  onClose,
}: LeaveDialogProps): JSX.Element {
  const { isWorking, hasFailed, attempt } = useAttempt();
  const leave = async (): Promise<void> => {
    if (await attempt(onLeave)) onLeft();
  };
  return (
    <MessageDialog onClose={onClose}>
      <MessengerScreen
        heading={headingOf(chat, masked)}
        status={isWorking ? 'Leaving…' : ''}
        actions={[
          { label: 'Stay', style: 'primary', isBusy: isWorking, onPress: onClose },
          {
            label: chat.kind === 'group' ? 'Leave group' : 'Leave chat',
            style: 'danger',
            isBusy: isWorking,
            onPress: () => void leave(),
          },
        ]}
      >
        {chat.kind === 'group' ? (
          <p>You won’t get new messages, and this group disappears from your list.</p>
        ) : null}
        <p>What you wrote stays with the others. After leaving, you can’t delete it.</p>
        {chat.kind === 'group' ? (
          <>
            {chat.isMadeByMe ? <p>Nobody can remove people after that.</p> : null}
            <p>To come back, one of your contacts has to invite you.</p>
          </>
        ) : chat.isContact ? (
          <p>
            {masked ? 'This person' : chat.name} stays your contact. You can start a new chat later.
          </p>
        ) : null}
        <Failure isShown={hasFailed} />
      </MessengerScreen>
    </MessageDialog>
  );
}

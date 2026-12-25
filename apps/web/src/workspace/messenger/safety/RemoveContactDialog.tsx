import type { JSX } from 'react';
import { ChatNames, FAILED, Failure, MessageDialog, nameFor, useAttempt } from '../MessageDialog';
import { MessengerScreen } from '../MessengerScreen';
import type { SharedChat } from './sharedChats';

/**
 * M6, remove. "May" is on purpose: whether larger groups go on depends on the other person's age
 * group, which nobody may learn from this text. So it is the same for everyone (T-04-21).
 */
export function RemoveContactDialog({
  name,
  chats,
  isOffline,
  masked,
  onRemove,
  onRemoved,
  onClose,
}: {
  readonly name: string;
  readonly chats: readonly SharedChat[] | null;
  readonly isOffline: boolean;
  readonly masked: boolean;
  readonly onRemove: () => Promise<boolean>;
  readonly onRemoved: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const { isWorking, hasFailed, attempt } = useAttempt();
  const who = nameFor(name, masked);
  const larger = (chats ?? []).filter(({ isOnlyUs }) => !isOnlyUs);
  const remove = async (): Promise<void> => {
    if (await attempt(onRemove)) onRemoved();
  };
  return (
    <MessageDialog onClose={onClose}>
      <MessengerScreen
        heading={`Remove ${who} from your contacts?`}
        status={isWorking ? 'Removing…' : ''}
        actions={[
          { label: 'Cancel', style: 'primary', isBusy: isWorking, onPress: onClose },
          {
            label: `Remove ${who}`,
            style: 'danger',
            isBusy: isWorking,
            onPress: () => void remove(),
          },
        ]}
      >
        <ul>
          <li>
            You can’t write to each other any more. Chats and groups with only the two of you end.
          </li>
          <li>
            You may also leave larger groups you share{larger.length === 0 ? '.' : ':'}
            {larger.length === 0 ? null : <ChatNames chats={larger} masked={masked} />}
          </li>
          <li>{masked ? 'This person' : name} isn’t told, but may notice.</li>
          <li>What you wrote stays. You can’t delete it after this in chats that end.</li>
          <li>To be contacts again, you need a new invite.</li>
        </ul>
        <Failure isShown={hasFailed}>
          {isOffline ? 'You need a connection to remove someone.' : FAILED}
        </Failure>
      </MessengerScreen>
    </MessageDialog>
  );
}

import type { MessengerPush } from '@dayflow/messenger';
import { type JSX, useState } from 'react';
import { MaskedText } from '../privacy/MaskedText';
import { AlertSettings } from './alerts/AlertSettings';
import { Failure, MessageDialog, useAttempt } from './MessageDialog';
import { MessengerScreen } from './MessengerScreen';
import { BlockedPeople, type BlockedPeopleProps } from './safety/BlockedPeople';

export interface MessageSettingsProps extends BlockedPeopleProps {
  readonly readMarks: boolean;
  readonly onReadMarks: (isOn: boolean) => Promise<unknown>;
  /** Null: not known right now. */
  readonly myName: string | null;
  /** Null until that screen is built. */
  readonly onDevices: (() => void) | null;
  /** Saves the chats to a file. Answers with how many messages and files could not be opened. */
  readonly onSave: () => Promise<number>;
  readonly onClose: () => void;
  readonly push?: MessengerPush | undefined;
}

export function MessageSettings(props: MessageSettingsProps): JSX.Element {
  const { readMarks, onReadMarks, myName, masked, onDevices, onSave, onClose } = props;
  const [isBlockedShown, setIsBlockedShown] = useState(false);
  const { isWorking, hasFailed, attempt } = useAttempt();
  const [missing, setMissing] = useState<number | null>(null);
  return (
    <MessageDialog onClose={onClose}>
      {isBlockedShown ? (
        <BlockedPeople {...props} onBack={() => setIsBlockedShown(false)} />
      ) : (
        <MessengerScreen
          key="settings"
          heading="Message settings"
          actions={[
            { label: 'Done', style: 'primary', onPress: onClose },
            { label: 'Blocked people', onPress: () => setIsBlockedShown(true) },
            {
              label: 'Save my messages and files',
              onPress: () => {
                if (!isWorking) void attempt(async () => setMissing(await onSave()));
              },
            },
            ...(onDevices === null
              ? []
              : [{ label: 'Devices and recovery key', onPress: onDevices }]),
          ]}
        >
          <label className="df-msg-check">
            <input
              type="checkbox"
              role="switch"
              checked={readMarks}
              aria-checked={readMarks}
              onChange={() => {
                if (!isWorking) void attempt(() => onReadMarks(!readMarks));
              }}
            />
            <span>
              Show others when I’ve read their messages. If this is off, you don’t see it from
              others either.
            </span>
          </label>
          <Failure isShown={hasFailed} />
          {props.push === undefined ? null : <AlertSettings push={props.push} />}
          {missing === null ? null : (
            <output>
              {missing === 0
                ? 'Saved.'
                : `Saved. ${missing} messages or files could not be opened on this device.`}
            </output>
          )}
          {myName === null ? null : (
            <p>
              Your name for messages: <MaskedText text={myName} masked={masked} />
            </p>
          )}
        </MessengerScreen>
      )}
    </MessageDialog>
  );
}

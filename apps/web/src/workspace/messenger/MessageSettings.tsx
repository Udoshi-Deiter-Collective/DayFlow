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
  readonly onClose: () => void;
  readonly push?: MessengerPush | undefined;
}

export function MessageSettings(props: MessageSettingsProps): JSX.Element {
  const { readMarks, onReadMarks, myName, masked, onDevices, onClose } = props;
  const [isBlockedShown, setIsBlockedShown] = useState(false);
  const { isWorking, hasFailed, attempt } = useAttempt();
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

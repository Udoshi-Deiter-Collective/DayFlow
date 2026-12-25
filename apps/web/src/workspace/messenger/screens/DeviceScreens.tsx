import type { BackupState, NewKeyConditions } from '@dayflow/messenger';
import { type JSX, useId } from 'react';
import type { MessagingDevice } from '../devices';
import { MessagingDeviceRow } from '../MessagingDeviceRow';
import { MessengerScreen } from '../MessengerScreen';
import { type HelpHandlers, ObstacleNote, obstacleOf } from './NewKeyScreen';
import { dayAndTime } from './when';

/** D1 to D3: the person's own devices with messages, the backup, and the way to a new key. */

const BACKUP: Readonly<Record<BackupState, string | null>> = {
  complete: 'Everything on this device is backed up.',
  running: 'Backing up. Keep DayFlow Messenger open until this is done.',
  paused: 'Backup is paused. It continues when DayFlow can reach the server.',
  none: 'Your messages aren’t backed up. Make a new recovery key to start a backup.',
  unknown: null,
};

export type DeviceResult = {
  readonly kind: 'signed_out' | 'still_signed_in';
  readonly name: string;
} | null;

export function DevicesAndKey({
  devices,
  hasLoadFailed,
  isLoading,
  backup,
  conditions,
  isKeyBroken,
  result,
  now,
  onCheck,
  onSignOut,
  onNewKey,
  onTryAgain,
  onDone,
  ...help
}: HelpHandlers & {
  /** The last known list. Null: none was ever loaded. */
  readonly devices: readonly MessagingDevice[] | null;
  readonly hasLoadFailed: boolean;
  readonly isLoading: boolean;
  readonly backup: BackupState;
  /** Null: not asked yet, or no answer. */
  readonly conditions: NewKeyConditions | null;
  /** The key storage on the server is incomplete, and this device can repair it. */
  readonly isKeyBroken: boolean;
  readonly result: DeviceResult;
  readonly now: number;
  /** Missing where emoji can't be compared. */
  readonly onCheck: ((device: MessagingDevice) => void) | undefined;
  readonly onSignOut: (device: MessagingDevice) => void;
  readonly onNewKey: () => void;
  readonly onTryAgain: () => void;
  readonly onDone: () => void;
}): JSX.Element {
  const whyNot = useId();
  const obstacle =
    conditions === null
      ? obstacleOf('offline')
      : // Without a backup on the server only the first way counts.
        obstacleOf(conditions.lost);
  const backupText = BACKUP[backup];
  const said =
    result === null
      ? ''
      : result.kind === 'signed_out'
        ? `${result.name} is signed out.`
        : `That didn’t work. ${result.name} is still signed in. Try again.`;
  return (
    <MessengerScreen
      heading="Devices and recovery key"
      status={isLoading ? 'Loading…' : said}
      actions={[{ label: 'Done', style: 'primary', onPress: onDone }]}
    >
      <h4 className="df-msg__part">Your devices</h4>
      {hasLoadFailed ? (
        <>
          <p>We couldn’t load your devices.</p>
          <p>
            <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onTryAgain}>
              Try again
            </button>
          </p>
        </>
      ) : null}
      {devices === null ? null : (
        <ul className="df-msg-devices">
          {devices.map((device) => (
            <MessagingDeviceRow
              key={device.id}
              device={device}
              now={now}
              onCheck={onCheck === undefined ? undefined : () => onCheck(device)}
              onSignOut={() => onSignOut(device)}
            />
          ))}
        </ul>
      )}
      {devices?.length === 1 && devices[0]?.isThisDevice === true ? (
        <p>Your messages are only on this device. Make sure you know where your recovery key is.</p>
      ) : null}
      {backupText === null ? null : (
        <>
          <h4 className="df-msg__part">Backup</h4>
          <p>{backupText}</p>
        </>
      )}
      <h4 className="df-msg__part">Recovery key</h4>
      <p>
        {isKeyBroken
          ? 'Your recovery key doesn’t work any more. You can’t send messages until you make a new one.'
          : 'Lost the key, or did someone see it? Make a new one here.'}
      </p>
      <p>
        <button
          type="button"
          className="df-auth-btn df-auth-btn--soft"
          aria-disabled={obstacle !== null || undefined}
          aria-describedby={obstacle === null ? undefined : whyNot}
          onClick={obstacle === null ? onNewKey : undefined}
        >
          Make a new recovery key
        </button>
      </p>
      {obstacle === null ? null : <ObstacleNote id={whyNot} obstacle={obstacle} {...help} />}
    </MessengerScreen>
  );
}

export const UnconfirmedDevice = ({
  device: { name, lastUsedAt },
  onCompare,
  onNotMine,
  onLater,
}: {
  readonly device: MessagingDevice;
  /** Missing where emoji can't be compared. */
  readonly onCompare: (() => void) | undefined;
  readonly onNotMine: (() => void) | undefined;
  readonly onLater: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading="Is this device yours?"
    actions={[
      ...(onCompare === undefined
        ? []
        : [{ label: 'It’s mine, compare emoji', style: 'primary', onPress: onCompare } as const]),
      ...(onNotMine === undefined ? [] : [{ label: 'It’s not mine', onPress: onNotMine }]),
      { label: 'Decide later', onPress: onLater },
    ]}
  >
    <p>
      {name}
      {lastUsedAt === null ? '' : `, last used ${dayAndTime(lastUsedAt)}`}
    </p>
    <p>
      This device was let into DayFlow, but it is not confirmed for messages. Those are two steps:
      approving lets a device into DayFlow, confirming lets it read your messages.
    </p>
    <p>
      Until you confirm it, it can’t read what people send you. Your contacts can see that you have
      an unconfirmed device.
    </p>
    <p>If it is yours, enter your recovery key on it, or compare emoji now.</p>
  </MessengerScreen>
);

export const SignOutDevice = ({
  device: { name },
  isNotMine,
  isWorking,
  onKeep,
  onSignOut,
}: {
  readonly device: MessagingDevice;
  /** The person came from "It's not mine". */
  readonly isNotMine: boolean;
  readonly isWorking: boolean;
  readonly onKeep: () => void;
  readonly onSignOut: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading={`Sign out ${name}?`}
    status={isWorking ? 'Signing out…' : ''}
    actions={[
      { label: 'Keep it signed in', style: 'primary', onPress: onKeep },
      { label: 'Sign it out', style: 'danger', isBusy: isWorking, onPress: onSignOut },
    ]}
  >
    <p>
      It leaves DayFlow at once, not only messages. Its copy of your messages is deleted the next
      time DayFlow opens there with a connection. Messages it has not backed up are lost.
    </p>
    {isNotMine ? (
      <p>Then open Account &amp; devices and remove any passkey you don’t know.</p>
    ) : null}
  </MessengerScreen>
);

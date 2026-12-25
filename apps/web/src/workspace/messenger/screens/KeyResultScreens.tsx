import type { PathVariant } from '@dayflow/messenger';
import { type JSX, type ReactNode, useEffect, useState } from 'react';
import type { Done } from '../keyFlow';
import { MessengerScreen, Warning } from '../MessengerScreen';

/** K4 to K6 and I1: how it ended. */

const KEY_WORKS = 'Your new key works';
const RESULTS: Readonly<
  Record<PathVariant, { readonly heading: string; readonly text: ReactNode }>
> = {
  setup: {
    heading: 'Messages are on',
    text: 'Keep your recovery key safe. You need it on every new device and each time you sign in again.',
  },
  lost: {
    heading: KEY_WORKS,
    text: 'The old key no longer works. Your backed-up messages are all still there.',
  },
  seen: {
    heading: KEY_WORKS,
    text: (
      <>
        The old key no longer works. Your backup is being made again.{' '}
        <strong>Keep DayFlow Messenger open and online until it is done.</strong> Until then, this
        device has the only full copy.
      </>
    ),
  },
  no_backup: {
    heading: KEY_WORKS,
    text: 'A new backup is being made from this device. Keep DayFlow Messenger open until it is done.',
  },
  start_again: {
    heading: 'You have started again',
    text: 'Your new key works from now on. The old key no longer does. Your contacts see that your messages were set up again.',
  },
};

/** Asks the browser not to clear this site's data. False when it declines. */
const keepsData = async (): Promise<boolean> => {
  if (!navigator.storage?.persist) return true;
  return (await navigator.storage.persisted()) || navigator.storage.persist();
};

export function KeyDone({
  done: { variant, someLost },
  onDone,
  onDevices,
}: {
  readonly done: Done;
  readonly onDone: () => void;
  /** Missing until that screen exists (plan 25). */
  readonly onDevices?: (() => void) | undefined;
}): JSX.Element {
  const [mayBeCleared, setMayBeCleared] = useState(false);
  useEffect(() => {
    let isShown = true;
    void keepsData()
      .catch(() => false)
      .then((keeps) => {
        if (isShown) setMayBeCleared(!keeps);
      });
    return () => {
      isShown = false;
    };
  }, []);
  const { heading, text } = RESULTS[variant];
  return (
    <MessengerScreen
      icon="circle-check"
      heading={heading}
      actions={[
        { label: 'Done', style: 'primary', onPress: onDone },
        ...(onDevices === undefined
          ? []
          : [{ label: 'Devices and recovery key', onPress: onDevices }]),
      ]}
    >
      <p>{text}</p>
      {someLost ? (
        <Warning>Some messages that were only on this device couldn’t be saved.</Warning>
      ) : null}
      {variant === 'setup' || variant === 'start_again' ? (
        <>
          <p>
            Your messages are backed up while DayFlow Messenger is open and online. If your sign-in
            ends before that, for example after a long break, messages not backed up yet may be
            lost.
          </p>
          <p>
            Stay signed in on at least one device. While you are signed out everywhere, new messages
            sent to you can’t be read later, not even with your key.
          </p>
        </>
      ) : null}
      {mayBeCleared ? (
        <Warning>
          This browser may clear your messages when space runs low. Your recovery key brings back
          only those that were backed up.
        </Warning>
      ) : null}
    </MessengerScreen>
  );
}

interface UnclearProps {
  readonly isChecking: boolean;
  /** The last look got no answer. */
  readonly isStillUnclear: boolean;
  readonly onCheck: () => void;
  readonly onClose: () => void;
}

const checkOrClose = ({ isChecking, onCheck, onClose }: UnclearProps) =>
  [
    { label: 'Check again', style: 'primary', isBusy: isChecking, onPress: onCheck },
    { label: 'Close', onPress: onClose },
  ] as const;

export const NewKeyUnclear = (props: UnclearProps): JSX.Element => (
  <MessengerScreen
    heading="We couldn’t confirm the new key"
    status={
      props.isStillUnclear && !props.isChecking
        ? 'Still no answer. Keep both keys and try again later.'
        : ''
    }
    actions={checkOrClose(props)}
  >
    <p>
      Keep both the old key and the new one until you see “Your new key works”. Stay signed in on
      this device. It still has its messages.
    </p>
  </MessengerScreen>
);

export const StartAgainUnclear = (props: UnclearProps): JSX.Element => (
  <MessengerScreen
    heading="We don’t know yet if starting again worked"
    status={props.isStillUnclear && !props.isChecking ? 'Still no answer. Try again later.' : ''}
    actions={checkOrClose(props)}
  >
    <p>
      Your earlier messages may already be gone. Keep the new key you saved. If you find your old
      key, keep that too.
    </p>
  </MessengerScreen>
);

/** The first setup was interrupted, and this browser does not hold its keys (D-14). */
export const SetupInterrupted = ({
  wasRefused,
  onSetUpAgain,
  onClose,
}: {
  readonly wasRefused: boolean;
  readonly onSetUpAgain: () => void;
  readonly onClose: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading="Setup didn’t finish"
    actions={[
      { label: 'Set up again', style: 'primary', onPress: onSetUpAgain },
      { label: 'Not now', onPress: onClose },
    ]}
  >
    {wasRefused ? (
      <Warning>Setting up again didn’t go through. Throw away the new key you just saved.</Warning>
    ) : null}
    <p>
      Setting up your messages was interrupted, so there is nothing here to open. To set up
      messages, you need a new recovery key, and DayFlow checks that it’s you.
    </p>
    <p>If you saved a key last time, it will not work.</p>
  </MessengerScreen>
);

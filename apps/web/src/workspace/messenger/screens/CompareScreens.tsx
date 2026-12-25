import { type JSX, type ReactNode, useEffect, useRef } from 'react';
import { type ComparedEmoji, EmojiCompare } from '../EmojiCompare';
import { MessengerScreen, type ScreenAction } from '../MessengerScreen';

/** E1 to E5: comparing seven emoji, the same for a device of one's own and for a contact. */

export interface Compared {
  /** The device's name, or the contact's. Under the Privacy Curtain: "this person". */
  readonly other: string;
  readonly isOwnDevice: boolean;
}

/** Under the Privacy Curtain a heading begins with "this person". */
const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export const CompareIntro = ({
  other,
  isOwnDevice,
  notice,
  hasFailed,
  isStarting,
  onStart,
  onNotNow,
}: Compared & {
  /** C2, for a contact with an unconfirmed device. */
  readonly notice?: ReactNode;
  /** None could begin. The reason is never told (D-18). */
  readonly hasFailed: boolean;
  readonly isStarting: boolean;
  readonly onStart: () => void;
  readonly onNotNow: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading={`Compare emoji with ${other}`}
    status={hasFailed ? 'A comparison can’t begin right now. Try again later.' : ''}
    actions={[
      { label: 'Start comparing', style: 'primary', isBusy: isStarting, onPress: onStart },
      { label: 'Not now', onPress: onNotNow },
    ]}
  >
    {notice}
    <p>Both screens will show 7 small pictures.</p>
    <p>
      {isOwnDevice
        ? `Open DayFlow Messenger on ${other} now. The same 7 mean that you are confirming that device and no other.`
        : 'Do this in person or on a call where you know the voice. The same 7 mean that nobody is secretly between you. Don’t send the pictures in a message.'}
    </p>
  </MessengerScreen>
);

export const CompareWaiting = ({
  other,
  onStop,
}: Compared & { readonly onStop: () => void }): JSX.Element => (
  <MessengerScreen
    heading={`Waiting for ${other}`}
    actions={[{ label: 'Stop comparing', onPress: onStop }]}
  >
    <p>Open DayFlow Messenger there and choose “Compare”.</p>
  </MessengerScreen>
);

export const CompareIncoming = ({
  other,
  onCompare,
  onNotNow,
}: Compared & { readonly onCompare: () => void; readonly onNotNow: () => void }): JSX.Element => (
  <MessengerScreen
    heading={cap(`${other} wants to compare emoji`)}
    actions={[
      { label: 'Compare', style: 'primary', onPress: onCompare },
      { label: 'Not now', onPress: onNotNow },
    ]}
  >
    <p>Only continue if you started this or expect it.</p>
  </MessengerScreen>
);

export function CompareEmoji({
  emoji,
  iAgreed,
  onSame,
  onDifferent,
  onStop,
}: {
  readonly emoji: readonly ComparedEmoji[];
  readonly iAgreed: boolean;
  readonly onSame: () => void;
  readonly onDifferent: () => void;
  readonly onStop: () => void;
}): JSX.Element {
  const waiting = useRef<HTMLParagraphElement>(null);
  // The buttons are gone, so the focus goes to what took their place.
  useEffect(() => {
    if (iAgreed) waiting.current?.focus();
  }, [iAgreed]);
  return (
    <MessengerScreen
      heading="Do both screens show the same?"
      // Neither is the main one, so that nobody confirms out of habit.
      actions={
        iAgreed
          ? [{ label: 'Stop comparing', onPress: onStop }]
          : [
              { label: 'They are the same', onPress: onSame },
              { label: 'They are different', onPress: onDifferent },
            ]
      }
    >
      <EmojiCompare emoji={emoji} />
      <p>
        Check all 7, in this order. The pictures can look a little different. The names must be the
        same.
      </p>
      {iAgreed ? (
        <p ref={waiting} tabIndex={-1} className="df-msg__waiting">
          Waiting for the other side to answer.
        </p>
      ) : null}
    </MessengerScreen>
  );
}

const againOr = (
  onAgain: (() => void) | undefined,
  onClose: () => void,
): readonly ScreenAction[] =>
  onAgain === undefined
    ? [{ label: 'Close', style: 'primary', onPress: onClose }]
    : [
        { label: 'Compare again', style: 'primary', onPress: onAgain },
        { label: 'Close', onPress: onClose },
      ];

export const CompareConfirmed = ({
  other,
  onDone,
}: Compared & { readonly onDone: () => void }): JSX.Element => (
  <MessengerScreen
    icon="circle-check"
    heading={cap(`${other} is confirmed`)}
    actions={[{ label: 'Done', style: 'primary', onPress: onDone }]}
  />
);

export const CompareDifferent = ({
  other,
  isOwnDevice,
  onAgain,
  onClose,
}: Compared & {
  /** Missing on the side that was asked: the one who began begins again. */
  readonly onAgain: (() => void) | undefined;
  readonly onClose: () => void;
}): JSX.Element => (
  <MessengerScreen
    icon="triangle-alert"
    heading={cap(`${other} is not confirmed`)}
    actions={againOr(onAgain, onClose)}
  >
    <p>
      The pictures were different. Someone may be trying to read along, or you compared with the
      wrong screen.
    </p>
    <p>
      Try once more. If they differ again:{' '}
      {isOwnDevice ? 'sign that device out.' : 'don’t send anything private.'}
    </p>
  </MessengerScreen>
);

export const CompareEnded = ({
  onAgain,
  onClose,
}: {
  readonly onAgain: (() => void) | undefined;
  readonly onClose: () => void;
}): JSX.Element => (
  <MessengerScreen heading="The comparison ended" actions={againOr(onAgain, onClose)}>
    <p>Nothing was confirmed.</p>
  </MessengerScreen>
);

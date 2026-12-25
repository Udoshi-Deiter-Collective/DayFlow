import type { JSX } from 'react';
import { MaskedText } from '../privacy/MaskedText';
import { MessengerScreen } from './MessengerScreen';

/**
 * C1: someone whose emoji were compared has another identity now. It opens before the next message,
 * which stays unsent in its field until the person decides (D-12).
 */
export function ChangedContactQuestion({
  name,
  masked,
  onNotYet,
  onCompare,
  onSendAnyway,
}: {
  readonly name: string;
  readonly masked: boolean;
  readonly onNotYet: () => void;
  /** Left out until emoji can be compared (plan 03-25). */
  readonly onCompare?: (() => void) | undefined;
  readonly onSendAnyway: () => void;
}): JSX.Element {
  const who = <MaskedText text={name} masked={masked} />;
  return (
    <MessengerScreen
      heading={masked ? 'Check that it’s really this person' : `Check that it’s really ${name}`}
      icon="triangle-alert"
      actions={[
        { label: 'Don’t send yet', style: 'primary', onPress: onNotYet },
        ...(onCompare === undefined
          ? []
          : [
              {
                label: masked ? 'Compare emoji' : `Compare emoji with ${name}`,
                onPress: onCompare,
              },
            ]),
        { label: 'Send without checking', onPress: onSendAnyway },
      ]}
    >
      <p>
        You compared emoji with {who} before. Since then, their messages have been set up again.
      </p>
      <p>
        That happens when someone loses their devices and their recovery key. It can also mean that
        someone else is using the account.
      </p>
      <p>Ask {who} in person or on a call. Don’t ask in this chat.</p>
    </MessengerScreen>
  );
}

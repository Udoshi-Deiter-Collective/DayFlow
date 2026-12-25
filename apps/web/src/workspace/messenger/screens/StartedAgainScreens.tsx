import type { JSX } from 'react';
import { MessengerScreen } from '../MessengerScreen';
import {
  A1_HEADING,
  A2_HEADING,
  ANSWER_NOT_SAVED,
  a1Text,
  a2Steps,
  NOT_SHOWN,
} from '../startedAgain';
import { dayAndTime } from './when';

interface Answering {
  /** The answer is on its way to the relay. */
  readonly isSaving: boolean;
  /** The last answer did not arrive for certain. */
  readonly isNotSaved: boolean;
}

const statusOf = ({ isSaving, isNotSaved }: Answering): string =>
  isSaving ? 'Saving…' : isNotSaved ? ANSWER_NOT_SAVED : '';

/** A1: messages were started again on another device. It returns until one answer is chosen. */
export function StartedAgain({
  at,
  holdsEarlier,
  onNo,
  onYes,
  ...answering
}: Answering & {
  /** From the relay's clock. */
  readonly at: number;
  /** This browser holds keys from the earlier setup. */
  readonly holdsEarlier: boolean;
  readonly onNo: () => void;
  readonly onYes: () => void;
}): JSX.Element {
  const { isSaving } = answering;
  return (
    <MessengerScreen
      heading={A1_HEADING}
      icon="triangle-alert"
      status={statusOf(answering)}
      actions={[
        { label: 'No, protect my account', style: 'primary', isBusy: isSaving, onPress: onNo },
        { label: 'Yes, that was me', isBusy: isSaving, onPress: onYes },
      ]}
    >
      {a1Text(at, holdsEarlier, dayAndTime).map((text) => (
        <p key={text}>{text}</p>
      ))}
    </MessengerScreen>
  );
}

/** A2: after "No". The way back to messaging starts here, because the other key is not theirs. */
export function ProtectAccount({
  holdsEarlier,
  onOpenAccount,
  onStartAgain,
  onWasMe,
  ...answering
}: Answering & {
  readonly holdsEarlier: boolean;
  readonly onOpenAccount: () => void;
  readonly onStartAgain: () => void;
  readonly onWasMe: () => void;
}): JSX.Element {
  const { isSaving } = answering;
  return (
    <MessengerScreen
      heading={A2_HEADING}
      status={statusOf(answering)}
      actions={[
        { label: 'Open Account & devices', style: 'primary', onPress: onOpenAccount },
        { label: 'Start again', isBusy: isSaving, onPress: onStartAgain },
        { label: 'It was me after all', isBusy: isSaving, onPress: onWasMe },
      ]}
    >
      <ol>
        {a2Steps(holdsEarlier).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p>{NOT_SHOWN}</p>
    </MessengerScreen>
  );
}

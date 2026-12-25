import type { KeyProblem } from '@dayflow/messenger';
import { type JSX, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Field } from '../../ui/Field';
import { MessengerScreen } from '../MessengerScreen';
import { KEY_FILE_NAME } from '../recoveryKeyText';
import type { RestoreReason, RestoreState } from '../restoreFlow';
import { useFocusOnProblem } from './IntroScreens';

/** R1 to R3 and L1: the way back with the recovery key. */

const BRINGS_BACK = 'Your recovery key brings back those that were backed up.';
const REASONS: Readonly<Record<RestoreReason, JSX.Element>> = {
  new_device: <>This device doesn’t have your messages yet. {BRINGS_BACK}</>,
  store_cleared: <>This browser cleared its copy of your messages. {BRINGS_BACK}</>,
  mismatch: <>DayFlow had to connect this device to your messages again. {BRINGS_BACK}</>,
  set_up_again: (
    <>
      Your messages were set up again on another device. Your old key no longer works, so enter the{' '}
      <strong>new</strong> one from there. {BRINGS_BACK}
    </>
  ),
};

const problemText = (problem: KeyProblem): string => {
  switch (problem.kind) {
    case 'length':
      return `This key has ${problem.found} characters. A full key has 48.`;
    case 'typo':
      return 'There is a typing error in this key. Check capital and small letters.';
    case 'wrong_key':
      return 'This key doesn’t open these messages. If you made a newer key, use that one.';
    case 'sync_code':
      return 'This looks like your sync recovery code. Messages have their own key with 12 groups of 4 characters.';
    case 'no_answer':
      return 'DayFlow couldn’t check the key right now. Try again in a moment.';
  }
};

export function EnterKey({
  reason,
  state: { isChecking, problem, problems },
  onSubmit,
  onHasText,
  onOtherDevice,
  onNoKey,
}: {
  readonly reason: RestoreReason;
  readonly state: Extract<RestoreState, { readonly screen: 'R1' }>;
  readonly onSubmit: (key: string) => void;
  /** From then on a click outside must not close the dialog. */
  readonly onHasText: (hasText: boolean) => void;
  /** Missing unless another confirmed device is certainly there. */
  readonly onOtherDevice?: (() => void) | undefined;
  readonly onNoKey: () => void;
}): JSX.Element {
  // The only place in the app that holds the key. It is gone when this screen is.
  const [typed, setTyped] = useState('');
  const ref = useFocusOnProblem<HTMLDivElement>(problems);
  const hasText = typed !== '';
  // Before the next click can come.
  useLayoutEffect(() => onHasText(hasText), [hasText, onHasText]);
  return (
    <MessengerScreen
      heading="Enter your recovery key"
      isForm
      actions={[
        {
          label: 'Open my messages',
          style: 'primary',
          isBusy: isChecking,
          onPress: () => onSubmit(typed),
        },
        ...(onOtherDevice === undefined
          ? []
          : [{ label: 'Use another device', onPress: onOtherDevice }]),
        { label: 'I don’t have my key', isBusy: isChecking, onPress: onNoKey },
      ]}
      status={isChecking ? 'Checking…' : ''}
    >
      <p>{REASONS[reason]}</p>
      <div ref={ref}>
        <Field
          label="Recovery key"
          hint="12 groups of 4 characters. Capital and small letters matter. Spaces don’t."
          error={problem === null ? null : problemText(problem)}
          multiline={2}
          autoComplete="off"
          autoCapitalize="none"
          value={typed}
          onChange={setTyped}
        />
      </div>
    </MessengerScreen>
  );
}

const ANNOUNCE_EVERY_MS = 10_000;

/** The newest value, but never more often than every 10 seconds, so that a reader is not flooded. */
function useSparingly(value: string): string {
  const [said, setSaid] = useState(value);
  const lastAt = useRef(0);
  useEffect(() => {
    const say = (): void => {
      lastAt.current = performance.now();
      setSaid(value);
    };
    const wait = lastAt.current + ANNOUNCE_EVERY_MS - performance.now();
    if (lastAt.current === 0 || wait <= 0) {
      say();
      return;
    }
    const timer = setTimeout(say, wait);
    return () => clearTimeout(timer);
  }, [value]);
  return said;
}

export function Restoring({
  state: { percent, isPaused },
  onTryAgain,
}: {
  readonly state: Extract<RestoreState, { readonly screen: 'R2' }>;
  readonly onTryAgain: () => void;
}): JSX.Element {
  const about = percent === null ? null : Math.floor(percent / 10) * 10;
  const said = useSparingly(about === null ? '' : `About ${about}% done`);
  return (
    <MessengerScreen
      heading="Getting your messages back"
      status={isPaused ? 'Paused. DayFlow continues when it can reach the server.' : said}
      actions={isPaused ? [{ label: 'Try again', style: 'primary', onPress: onTryAgain }] : []}
    >
      <progress
        className="df-msg__progress"
        aria-label="Getting your messages back"
        max={100}
        value={about ?? 0}
      />
      <p>You can close this window. Keep DayFlow open.</p>
    </MessengerScreen>
  );
}

export const Restored = ({
  state: { isWhole, someLost },
  onDone,
}: {
  readonly state: Extract<RestoreState, { readonly screen: 'R3' }>;
  readonly onDone: () => void;
}): JSX.Element => (
  <MessengerScreen
    icon={isWhole ? 'circle-check' : 'circle-help'}
    heading={isWhole ? 'Your messages are back' : 'Most of your messages are back'}
    // "Devices and recovery key" comes with D1 (plan 25).
    actions={[{ label: 'Done', style: 'primary', onPress: onDone }]}
  >
    <p>
      {isWhole
        ? 'Messages sent while you were signed out everywhere can’t be shown.'
        : 'Some older messages couldn’t be opened. They may have been sent while you were signed out everywhere, or before their backup was finished.'}
    </p>
    {someLost ? <p>Some messages that were only on this device couldn’t be saved.</p> : null}
  </MessengerScreen>
);

/** The list of other devices and the way to them come with D1 and E1 (plan 25). */
export const LookForKey = ({
  onEnterKey,
  onNothingLeft,
}: {
  readonly onEnterKey: () => void;
  readonly onNothingLeft: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading="Look for your key first"
    actions={[
      { label: 'Enter my key', style: 'primary', onPress: onEnterKey },
      { label: 'I have no key and no device', onPress: onNothingLeft },
    ]}
  >
    <ul>
      <li>Search your password manager for “DayFlow”.</li>
      <li>Search your files for {KEY_FILE_NAME.replace(/\.txt$/, '')}.</li>
      <li>Look where you keep important papers.</li>
    </ul>
    <p>
      Do you have a device that still shows your messages? Then you don’t have to start again. Open
      DayFlow Messenger there and choose “Devices and recovery key”, then “Make a new recovery key”.
    </p>
  </MessengerScreen>
);

import { type JSX, type ReactNode, useState } from 'react';
import { Field } from '../../ui/Field';
import { SO_FAR } from '../consequences';
import {
  isFirstSetup,
  isUnfinished,
  type KeyEvent,
  type KeyFlowPath,
  type KeyNotice,
  type KeyState,
  oldKeyWorks,
} from '../keyFlow';
import type { ConfirmProblem } from '../keySession';
import { MessengerScreen, type ScreenAction, Warning } from '../MessengerScreen';
import { RecoveryKeyView } from '../RecoveryKeyView';
import { StepProgress } from '../StepProgress';
import { useFocusOnProblem } from './IntroScreens';

/** K1 to K3 and X1: the recovery key is shown, confirmed and saved. */

interface KeyScreenProps {
  readonly state: KeyState;
  readonly send: (event: KeyEvent) => void;
}

const NOTICES: Partial<Readonly<Record<KeyNotice, string>>> = {
  setup_unfinished:
    'Your last setup didn’t finish. The key you saved then doesn’t work. Throw it away and save this one.',
  key_change_undone:
    'The change didn’t go through. Your old key still works. Throw away the new one you saved.',
  key_change_unfinished:
    'The change didn’t finish. The keys you saved before don’t work any more. Throw them away and save this one.',
};

export function SaveKey({
  state,
  send,
  recoveryKey,
  masked,
}: KeyScreenProps & { readonly recoveryKey: string; readonly masked: boolean }): JSX.Element {
  const [status, setStatus] = useState('');
  const { path, notice } = state;
  const said = notice === null ? undefined : NOTICES[notice];
  return (
    <MessengerScreen
      {...(isFirstSetup(state) ? { step: 'Step 3 of 3' } : {})}
      heading="Save your recovery key"
      status={status}
      actions={[
        { label: 'I’ve saved the key', style: 'primary', onPress: () => send({ type: 'saved' }) },
        { label: 'Stop for now', onPress: () => send({ type: 'close' }) },
      ]}
    >
      {said === undefined ? null : <Warning>{said}</Warning>}
      <p>This key opens your messages on a new device, or after you sign out.</p>
      {oldKeyWorks(state) ? (
        <p>This is your new key. The old one still works until you finish.</p>
      ) : null}
      {path.kind === 'new_key' && path.reason === 'seen' ? (
        <p>
          If that person may also have been in your account, a new key is not enough. Sign out
          devices you don’t know under Account &amp; devices, then start again.
        </p>
      ) : null}
      <RecoveryKeyView recoveryKey={recoveryKey} masked={masked} onStatus={setStatus} />
      <Warning isDanger>
        If you lose this key and have no device with your messages, they are gone for good. Nobody
        can get them back, not even DayFlow.
      </Warning>
      <p>
        Good places: a password manager, or paper kept at home. Capital and small letters matter.
        DayFlow will never write or call to ask for this key. It is not your sync recovery code.
      </p>
    </MessengerScreen>
  );
}

const CONFIRM_PROBLEMS: Readonly<Record<ConfirmProblem, string>> = {
  length: 'Type the last 8 characters of the key.',
  capitals: 'Almost. Check which letters are capitals.',
  wrong:
    'That doesn’t match the end of your key. Check the place where you saved it, or show the key again.',
};
const CONFIRM_LABELS: Readonly<Record<KeyFlowPath['kind'], string>> = {
  setup: 'Turn on messages',
  finish: 'Turn on messages',
  new_key: 'Use the new key',
  start_again: 'Continue',
};

export function ConfirmKey({
  state,
  send,
  onConfirm,
}: KeyScreenProps & {
  readonly onConfirm: (typed: string) => ConfirmProblem | null;
}): JSX.Element {
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<ConfirmProblem | null>(null);
  const [problems, setProblems] = useState(0);
  const ref = useFocusOnProblem<HTMLDivElement>(problems);
  const confirm = (): void => {
    const found = onConfirm(typed);
    setProblem(found);
    if (found !== null) setProblems((n) => n + 1);
  };
  return (
    <MessengerScreen
      heading="Check that you saved it"
      isForm
      actions={[
        { label: CONFIRM_LABELS[state.path.kind], style: 'primary', onPress: confirm },
        { label: 'Show the key again', onPress: () => send({ type: 'show_again' }) },
      ]}
    >
      <p>
        Look at the place where you saved your key. Type its last two groups. That is the last 8
        characters.
      </p>
      <div ref={ref}>
        <Field
          label="Last two groups"
          hint="Capital and small letters matter."
          error={problem === null ? null : CONFIRM_PROBLEMS[problem]}
          autoComplete="off"
          autoCapitalize="none"
          value={typed}
          onChange={setTyped}
        />
      </div>
    </MessengerScreen>
  );
}

interface StopWords {
  readonly heading: string;
  readonly text: string;
  readonly stop: string;
}
const stopWords = (state: KeyState): StopWords => {
  if (isUnfinished(state)) {
    return {
      heading: 'Stop without a recovery key?',
      text: 'At the moment no recovery key works, so you can’t send messages. If you lose this device, your messages are gone for good. Throw away any key you saved. You can make a new one later under Devices and recovery key.',
      stop: 'Stop for now',
    };
  }
  switch (state.path.kind) {
    case 'setup':
    case 'finish':
      return {
        heading: 'Stop setting up messages?',
        text: 'Messages stay off. The key you just saw will never work, so throw away any copy. You get a new key next time.',
        stop: 'Stop for now',
      };
    case 'new_key':
      return {
        heading: 'Keep your old key?',
        text: 'The new key will not be used, so throw away any copy. Your old key still works.',
        stop: 'Keep the old key',
      };
    case 'start_again': {
      // Once a wait was used, or where nothing can be said, "nothing has been deleted" is left out.
      const soFar = SO_FAR[state.path.soFar ?? 'nothing_deleted'];
      const rest = 'The key you just saw will never work, so throw away any copy.';
      return {
        heading: 'Stop starting again?',
        text: soFar === null ? rest : `${soFar} ${rest}`,
        stop: state.path.soFar === 'may_be_gone' ? 'Stop' : 'Stop, change nothing',
      };
    }
  }
};

export function StopKey({ state, send }: KeyScreenProps): JSX.Element {
  const { heading, text, stop } = stopWords(state);
  const { path } = state;
  const goOn: ScreenAction = { label: 'Keep going', onPress: () => send({ type: 'keep_going' }) };
  const leave: ScreenAction = { label: stop, onPress: () => send({ type: 'stop' }) };
  // The safe choice comes first. When starting again, that is to stop.
  const [first, second] =
    path.kind === 'start_again' && !isUnfinished(state) ? [leave, goOn] : [goOn, leave];
  const until = path.kind === 'start_again' ? path.waitUntil : null;
  return (
    <MessengerScreen heading={heading} actions={[{ ...first, style: 'primary' }, second]}>
      <p>{text}</p>
      {until === null ? null : <p>You can still use your wait until {dayAndTimeOf(until)}.</p>}
    </MessengerScreen>
  );
}

const dayAndTimeOf = (iso: string): ReactNode => {
  const date = new Date(iso);
  const day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return (
    <time dateTime={iso}>
      {day} at {time}
    </time>
  );
};

const SETUP_WORK = {
  heading: 'Turning on messages',
  steps: ['Preparing this device', 'Saving your key safely', 'Checking'],
} as const;
const WORK: Readonly<
  Record<
    KeyFlowPath['kind'],
    { readonly heading: string; readonly steps: readonly [string, string, string] }
  >
> = {
  setup: SETUP_WORK,
  finish: SETUP_WORK,
  new_key: {
    heading: 'Changing your recovery key',
    steps: ['Preparing the new key', 'Saving it safely', 'Checking'],
  },
  start_again: {
    heading: 'Starting again',
    steps: ['Checking that it’s you', 'Removing the old messages', 'Saving your new key safely'],
  },
};

export function Working({ state: { path, step } }: { readonly state: KeyState }): JSX.Element {
  const { heading, steps } = WORK[path.kind];
  return (
    <MessengerScreen
      heading={heading}
      status={`Step ${step} of 3: ${steps[step - 1]}`}
      actions={[]}
    >
      <StepProgress step={step} of={3} label={heading} />
      <p>Keep this page open until this is done.</p>
    </MessengerScreen>
  );
}

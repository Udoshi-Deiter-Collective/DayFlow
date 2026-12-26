import { type JSX, useEffect, useRef, useState } from 'react';
import '../../tune/tune.css';
import { ErrorLine, Field } from '../../ui/Field';
import { MessengerScreen } from '../MessengerScreen';
import { type NameProblem, problemWithName } from '../messagingName';
import type { AgeBand } from '../messengerApi';

/** T1 to T3: what messages are, the name others see, and the age group. */

export const Introduction = ({
  onStart,
  onClose,
}: {
  readonly onStart: () => void;
  readonly onClose: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading="Turn on messages"
    actions={[
      { label: 'Start setup', style: 'primary', onPress: onStart },
      { label: 'Not now', onPress: onClose },
    ]}
  >
    <p>
      Write privately with people you know. Messages are locked on your device. Only you and the
      people you write to can read them. DayFlow can’t.
    </p>
    <p>
      One exception: if someone reports messages, the ones they choose are sent to DayFlow as text.
    </p>
    <p id="df-msg-sees">What DayFlow can see:</p>
    <ul aria-labelledby="df-msg-sees">
      <li>who your contacts are and which chats you share</li>
      <li>when you write, and how much</li>
      <li>your age group and the name you choose</li>
      <li>whom you block</li>
      <li>your internet address while you are connected</li>
    </ul>
    <p>
      You will choose a name, give your age group and save a recovery key. Have a safe place for the
      key ready.
    </p>
    <p>Use a normal window. Private windows usually forget your messages when you close them.</p>
  </MessengerScreen>
);

const NAME_PROBLEMS: Readonly<Record<NameProblem, string>> = {
  empty: 'Enter a name.',
  long: 'Use 40 characters or fewer.',
  at: 'Leave out the @ sign.',
  characters: 'This name has characters that can’t be used. Try letters, numbers and spaces.',
};

/** Puts the focus on the field each time a problem is reported, also the same one again. */
export function useFocusOnProblem<T extends HTMLElement>(count: number): React.RefObject<T | null> {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (count > 0) ref.current?.querySelector<HTMLElement>('input, textarea')?.focus();
  }, [count]);
  return ref;
}

export function ChooseName({
  name,
  isRefused,
  onName,
  onContinue,
  onBack,
}: {
  readonly name: string;
  /** The relay did not take it. */
  readonly isRefused: boolean;
  readonly onName: (name: string) => void;
  readonly onContinue: () => void;
  readonly onBack: () => void;
}): JSX.Element {
  const [problem, setProblem] = useState<NameProblem | null>(isRefused ? 'characters' : null);
  const [problems, setProblems] = useState(isRefused ? 1 : 0);
  const ref = useFocusOnProblem<HTMLDivElement>(problems);
  const submit = (): void => {
    const found = problemWithName(name);
    setProblem(found);
    if (found === null) onContinue();
    else setProblems((n) => n + 1);
  };
  return (
    <MessengerScreen
      step="Step 1 of 3"
      heading="Choose the name people see"
      isForm
      actions={[
        { label: 'Continue', style: 'primary', onPress: submit },
        { label: 'Back', onPress: onBack },
      ]}
    >
      <div ref={ref}>
        <Field
          label="Your name for messages"
          hint="Up to 40 characters. It doesn’t have to be your full name. Leave out your address, phone number and school."
          error={problem === null ? null : NAME_PROBLEMS[problem]}
          autoComplete="off"
          value={name}
          onChange={onName}
        />
      </div>
      <p>People see this name as soon as one of you invites the other, even before you accept.</p>
      <p>
        If you are 18 or older, everyone on DayFlow Messenger who is 18 or older can also see this
        name in the People list, and whether you are online.
      </p>
    </MessengerScreen>
  );
}

const AGE_GROUPS: readonly { readonly band: AgeBand; readonly label: string }[] = [
  { band: 'under-13', label: 'Under 13' },
  { band: '13-15', label: '13 to 15' },
  { band: '16-17', label: '16 to 17' },
  { band: '18+', label: '18 or older' },
];

/** The answer stays in this component. Nothing stores or logs it. */
export function ChooseAgeGroup({
  onChosen,
  onBack,
}: {
  readonly onChosen: (band: AgeBand) => Promise<void>;
  readonly onBack: () => void;
}): JSX.Element {
  const [band, setBand] = useState<AgeBand | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [problems, setProblems] = useState(0);
  const ref = useFocusOnProblem<HTMLFieldSetElement>(problems);
  const hasProblem = problems > 0 && band === null;
  const submit = (): void => {
    if (band === null) {
      setProblems((n) => n + 1);
      return;
    }
    setIsSending(true);
    void onChosen(band).finally(() => setIsSending(false));
  };
  return (
    <MessengerScreen
      step="Step 2 of 3"
      heading="Choose your age group"
      isForm
      actions={[
        {
          label: isSending ? 'Saving…' : 'Continue',
          style: 'primary',
          isBusy: isSending,
          onPress: submit,
        },
        { label: 'Back', isBusy: isSending, onPress: onBack },
      ]}
    >
      <p>
        DayFlow uses this to decide how people can contact you. We ask only for the group, never for
        your birthday. Other people don’t see your answer.
      </p>
      <fieldset
        ref={ref}
        className="df-tune-radios"
        aria-describedby={hasProblem ? 'df-msg-age-error' : undefined}
      >
        <legend className="df-visually-hidden">Your age group</legend>
        {AGE_GROUPS.map(({ band: value, label }) => (
          <label key={value} className="df-tune-radio">
            <input
              type="radio"
              name="df-msg-age"
              checked={band === value}
              disabled={isSending}
              onChange={() => setBand(value)}
            />
            <span className="df-tune-radio__label">{label}</span>
          </label>
        ))}
      </fieldset>
      <ErrorLine id="df-msg-age-error">
        {hasProblem ? 'Choose an age group to continue.' : null}
      </ErrorLine>
      <p>Check your answer. It is hard to change later.</p>
    </MessengerScreen>
  );
}

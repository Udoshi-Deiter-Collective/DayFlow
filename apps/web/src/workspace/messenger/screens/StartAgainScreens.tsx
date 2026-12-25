import { type JSX, type RefObject, useId, useState } from 'react';
import { Field } from '../../ui/Field';
import { AFTER_THIS, type Consequences, THIS_TRY } from '../consequences';
import { MessengerScreen, type ScreenAction, Warning } from '../MessengerScreen';
import { KEY_FILE_NAME } from '../recoveryKeyText';
import type { OtherDevice, StartAgainView } from '../startAgainSession';
import { useFocusOnProblem } from './IntroScreens';
import { dayAndTime } from './when';

/**
 * L1, L2, P1 and P2: the way without the recovery key. What may be said about a loss comes from
 * `consequences`; no screen here decides that for itself.
 */

type ViewOf<S extends StartAgainView['screen']> = Extract<StartAgainView, { readonly screen: S }>;

const YOUR = {
  passkey: 'your passkey',
  totp: 'your authenticator app',
  email: 'your email address',
} as const;
const A = { passkey: 'a passkey', totp: 'an authenticator app' } as const;

/** For a way that was never added by the person, somebody else may be in the account. */
export const NeverAdded = ({ method }: { readonly method: 'passkey' | 'totp' }): JSX.Element => (
  <p>Never added {A[method]}? Someone else may have. Check Account &amp; devices.</p>
);

const lastUsed = (at: number | null): string =>
  at === null ? 'Last use unknown' : `Last used ${dayAndTime(at)}`;

export function LookForKey({
  devices,
  notice = null,
  noKeyWorks,
  isChecking,
  onEnterKey,
  onUseDevice,
  onNothingLeft,
}: {
  readonly devices: readonly OtherDevice[];
  /** A wait was just stopped. */
  readonly notice?: string | null;
  /** Routing row 12: no key opens anything any more. */
  readonly noKeyWorks: boolean;
  readonly isChecking: boolean;
  readonly onEnterKey: () => void;
  readonly onUseDevice: () => void;
  readonly onNothingLeft: () => void;
}): JSX.Element {
  const hasDevice = devices.length > 0;
  const useDevice: ScreenAction = {
    label: devices.length === 1 ? 'Use this device' : 'Use one of these devices',
    onPress: onUseDevice,
    ...(noKeyWorks ? { style: 'primary' } : {}),
  };
  const deviceWay = (
    <>
      <p>
        Do you have a device that still shows your messages? Then you don’t have to start again.
        Open DayFlow Messenger there and choose “Devices and recovery key”, then “Make a new
        recovery key”.
      </p>
      {hasDevice ? (
        <ul>
          {devices.map(({ id, name, lastUsedAt }) => (
            <li key={id}>
              {name}. {lastUsed(lastUsedAt)}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
  const hints = noKeyWorks ? null : (
    <ul>
      <li>Search your password manager for “DayFlow”.</li>
      <li>Search your files for {KEY_FILE_NAME.replace(/\.txt$/, '')}.</li>
      <li>Look where you keep important papers.</li>
    </ul>
  );
  return (
    <MessengerScreen
      heading={noKeyWorks ? 'Use another device first' : 'Look for your key first'}
      status={isChecking ? 'Checking…' : ''}
      actions={[
        ...(noKeyWorks
          ? []
          : [{ label: 'Enter my key', style: 'primary', onPress: onEnterKey } as const]),
        ...(hasDevice ? [useDevice] : []),
        {
          label: isChecking ? 'Checking…' : 'I have no key and no device',
          isBusy: isChecking,
          onPress: onNothingLeft,
        },
      ]}
    >
      {notice === null ? null : <p>{notice}</p>}
      {/* Another device is the better way, so it comes first where there is one (D-11). */}
      {hasDevice ? deviceWay : hints}
      {hasDevice ? hints : deviceWay}
    </MessengerScreen>
  );
}

export const L2_NOTICES = {
  undone:
    'Starting again didn’t go through. Nothing was deleted. Throw away the new key you saved.',
  not_first:
    'We couldn’t be certain that this is your first setup. Throw away the new key you just saved.',
} as const;

export function StartAgain({
  view: { answer, method, isChecking, notice },
  said,
  hasOldStore,
  onBack,
  onContinue,
  onTryAgain,
}: {
  readonly view: ViewOf<'L2'>;
  readonly said: Consequences;
  readonly hasOldStore: boolean;
  /** "Keep looking for my key", or "Go back" where no key works. */
  readonly onBack: () => void;
  readonly onContinue: () => void;
  readonly onTryAgain: () => void;
}): JSX.Element {
  const whyNot = useId();
  return (
    <MessengerScreen
      heading="Start again without your old messages?"
      status={isChecking ? 'Checking…' : ''}
      actions={[
        {
          label: said.noKeyWorks ? 'Go back' : 'Keep looking for my key',
          style: 'primary',
          onPress: onBack,
        },
        {
          label: 'Continue without them',
          style: 'danger',
          onPress: onContinue,
          ...(answer === 'none' ? { unavailableBy: whyNot } : {}),
        },
      ]}
    >
      {notice === null ? null : <p>{L2_NOTICES[notice]}</p>}
      {answer === 'none' ? (
        <>
          <p id={whyNot}>We can’t check right now how you can confirm that it’s you.</p>
          <p>
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              aria-disabled={isChecking || undefined}
              onClick={isChecking ? undefined : onTryAgain}
            >
              {isChecking ? 'Checking…' : 'Try again'}
            </button>
          </p>
        </>
      ) : answer === 'after_wait' || method === null ? (
        <p>To do this, you need a code sent to your email, and a wait of about 24 hours.</p>
      ) : (
        <p>
          To do this, you need {YOUR[method]}. Never added {A[method]}? Someone else may have. Check
          Account &amp; devices.
        </p>
      )}
      <Warning isDanger>
        {hasOldStore
          ? 'Your earlier messages may be gone for good. This device still has a copy, but we can’t promise that it stays.'
          : 'Your earlier messages are gone for good. Nobody can get them back, not even DayFlow.'}
      </Warning>
      <ul>
        <li>People you wrote to keep their copies.</li>
        <li>Your contacts stay. They see that your messages were set up again.</li>
        <li>DayFlow emails you and tells your other devices.</li>
        <li>You get a new recovery key.</li>
      </ul>
      {said.soFar === 'nothing_deleted' || said.soFar === 'wait_deletes_nothing' ? (
        <p>Nothing is deleted until the last step.</p>
      ) : null}
    </MessengerScreen>
  );
}

/** The method's text and field, the same on P1 and W0. */
export function MethodField({
  method,
  maskedEmail,
  error,
  fieldRef,
  code,
  onCode,
}: {
  readonly method: 'totp' | 'email';
  readonly maskedEmail: string | null;
  readonly error: string | null;
  /** Of `useFocusOnProblem`, called by the screen so that it comes after the heading's focus. */
  readonly fieldRef: RefObject<HTMLDivElement | null>;
  readonly code: string;
  readonly onCode: (code: string) => void;
}): JSX.Element {
  return (
    <div ref={fieldRef}>
      <p>
        {method === 'totp'
          ? 'Enter the current 6-digit code from your authenticator app, or one of its recovery codes.'
          : `We sent a 6-digit code to ${maskedEmail ?? 'your email address'}.`}
      </p>
      <Field
        label={method === 'totp' ? 'Code' : 'Code from the email'}
        error={error}
        autoComplete="one-time-code"
        autoCapitalize="none"
        value={code}
        onChange={onCode}
      />
    </div>
  );
}

export const wrongCode = (method: 'totp' | 'email'): string =>
  method === 'totp'
    ? 'That code didn’t work. Enter the one your app shows now.'
    : 'That code didn’t work or is too old. Send a new code.';

export function ConfirmIdentity({
  view: { method, maskedEmail, isWorking, problem, problems, isCodeNew },
  said,
  isFirstSetup,
  onConfirm,
  onStop,
  onCantUse,
  onSendNewCode,
}: {
  readonly view: ViewOf<'P1'>;
  readonly said: Consequences;
  /** After I1, before any refusal: nothing can be lost. */
  readonly isFirstSetup: boolean;
  readonly onConfirm: (code: string) => void;
  readonly onStop: () => void;
  readonly onCantUse: () => void;
  readonly onSendNewCode: () => void;
}): JSX.Element {
  const [code, setCode] = useState('');
  const fieldRef = useFocusOnProblem<HTMLDivElement>(problem === 'wrong_code' ? problems : 0);
  const warning = AFTER_THIS[said.afterThis];
  const isGentle = isFirstSetup && warning === null;
  const changed = THIS_TRY[said.thisTry];

  const confirm: ScreenAction | null =
    method === null
      ? null
      : {
          label: isGentle
            ? 'Confirm and set up again'
            : method === 'passkey'
              ? 'Use passkey and start again'
              : 'Start again',
          style: isGentle ? 'primary' : 'danger',
          isBusy: isWorking,
          onPress: () => onConfirm(code),
        };
  const stop: ScreenAction = isGentle
    ? { label: 'Not now', onPress: onStop }
    : { label: 'Stop, change nothing', style: 'primary', onPress: onStop };
  const more: readonly ScreenAction[] = [
    ...(method === 'email'
      ? [{ label: 'Send a new code', isBusy: isWorking, onPress: onSendNewCode }]
      : []),
    ...(method === 'passkey' || method === 'totp'
      ? [{ label: 'I can’t use this any more', isBusy: isWorking, onPress: onCantUse }]
      : []),
  ];
  const told =
    problem === 'refused' || method === null
      ? problem === null
        ? ''
        : `DayFlow can’t start again right now. ${changed} Try again later.`
      : problem === 'passkey_failed'
        ? `The passkey check didn’t finish. ${changed}`
        : '';
  const status = isWorking
    ? 'Checking…'
    : told !== ''
      ? told
      : isCodeNew
        ? 'We sent you a new code.'
        : '';
  return (
    <MessengerScreen
      heading="Confirm that it’s you"
      // Only where nothing can be lost may Enter confirm. Otherwise the safe button comes first.
      isForm={isGentle && confirm !== null}
      status={status}
      actions={
        confirm === null ? [stop] : isGentle ? [confirm, stop, ...more] : [stop, confirm, ...more]
      }
    >
      {method === 'passkey' ? (
        <p>Use your passkey. Being signed in is not enough for this step.</p>
      ) : method === null ? null : (
        <MethodField
          method={method}
          maskedEmail={maskedEmail}
          error={problem === 'wrong_code' ? wrongCode(method) : null}
          fieldRef={fieldRef}
          code={code}
          onCode={setCode}
        />
      )}
      {method === 'passkey' || method === 'totp' ? <NeverAdded method={method} /> : null}
      {warning === null ? null : <p>{warning}</p>}
    </MessengerScreen>
  );
}

const reasonText = (reason: ViewOf<'P2'>['reason']): string => {
  switch (reason.kind) {
    case 'settling':
      return `A passkey, an authenticator app or the email address of this account was added, removed or changed less than 24 hours ago. For safety, you can start again only after ${dayAndTime(reason.until)}. You may have to sign in again then.`;
    case 'sign_in_again': {
      const yours = YOUR[reason.method];
      return `${yours.charAt(0).toUpperCase()}${yours.slice(1)} was added or changed after you signed in here. For safety, sign out and sign in again. Then you can go on here.`;
    }
    case 'no_next_way':
      return `DayFlow can only accept ${YOUR[reason.method]} for this step, and this account has no other safe way. Without it, you can’t start again.`;
    case 'none':
      return 'DayFlow has to be sure that it’s you, and this account has no safe way to check that.';
  }
};

export function NoWay({
  view: { reason, throwAwayKey, notFirst, lostPasskey },
  said,
  hasOldStore,
  onEnterKey,
  onSignOut,
  onBack,
  onClose,
}: {
  readonly view: ViewOf<'P2'>;
  readonly said: Consequences;
  readonly hasOldStore: boolean;
  readonly onEnterKey: () => void;
  readonly onSignOut: () => void;
  /** After A2 only. */
  readonly onBack: (() => void) | undefined;
  readonly onClose: () => void;
}): JSX.Element {
  const canSignOut = reason.kind === 'sign_in_again';
  const first: ScreenAction = said.offerKey
    ? { label: 'Enter my key', style: 'primary', onPress: onEnterKey }
    : onBack === undefined
      ? { label: 'Close', style: 'primary', onPress: onClose }
      : { label: 'Go back', style: 'primary', onPress: onBack };
  return (
    <MessengerScreen
      heading="You can’t start again yet"
      actions={[
        first,
        ...(canSignOut ? [{ label: 'Sign out', onPress: onSignOut }] : []),
        ...(first.label === 'Close' ? [] : [{ label: 'Close', onPress: onClose }]),
      ]}
    >
      {notFirst ? <p>We couldn’t be certain that this is your first setup.</p> : null}
      <p>{reasonText(reason)}</p>
      {lostPasskey ? (
        <p>
          Some passkeys are saved in your Google, Apple or password manager account. Sign in there
          on this device and try again.
        </p>
      ) : null}
      <p>
        {THIS_TRY[said.thisTry]}
        {throwAwayKey ? ' Throw away the new key you just saved.' : ''}
      </p>
      {said.offerKey ? <p>If you find your recovery key, it still works.</p> : null}
      {canSignOut && hasOldStore ? (
        <p>Signing out here may cost you messages that are only on this device.</p>
      ) : null}
    </MessengerScreen>
  );
}

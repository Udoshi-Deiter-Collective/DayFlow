import { type JSX, useState } from 'react';
import { type Consequences, SO_FAR, THIS_TRY, waitSays } from '../consequences';
import type { Wait } from '../identityCheck';
import { MessengerScreen, type ScreenAction } from '../MessengerScreen';
import type { AskWait, NoStart, WaitState } from '../waitFlow';
import { useFocusOnProblem } from './IntroScreens';
import { MethodField, wrongCode } from './StartAgainScreens';
import { dayAndTime } from './when';

/**
 * W0: what a person reads before a wait begins, in every version of 03-UI-SPEC. "Has not begun" is
 * said only where the relay said so; what was lost so far comes from `consequences`.
 */

const NAMES = { passkey: 'passkey', totp: 'authenticator app' } as const;

const CHANCE =
  'The wait gives you a chance to notice. You can stop it on another device where you’re signed in, or with the link in the email. Without another signed-in device, the email is your only warning.';

const reasonOf = ({ why, lost }: AskWait): string => {
  switch (why) {
    case 'only_email':
      return `This account can only be confirmed with a code by email. Someone else who gets into your email could do that too. ${CHANCE}`;
    case 'lost': {
      const last = lost[lost.length - 1] ?? 'passkey';
      return `You said you can’t use your ${NAMES[last]} any more. Someone else who got into your account could say that too. ${CHANCE}`;
    }
    case 'first_setup_refused':
      return 'We couldn’t be certain that this is your first setup, so a wait is needed. Throw away the new key you just saved.';
  }
};

/** What works at once if it turns up: the key, and the way that was just reported lost. */
const withoutWaiting = (wait: AskWait, keyWorks: boolean): string | null => {
  const last = wait.why === 'lost' ? wait.lost[wait.lost.length - 1] : undefined;
  const parts = [
    ...(keyWorks ? ['your recovery key'] : []),
    ...(last === undefined ? [] : [`your ${NAMES[last]}`]),
  ];
  if (parts.length === 0) return null;
  return `If you find ${parts.join(' or ')}, you can use it without waiting.`;
};

const problemText = (wait: AskWait, said: Consequences): string => {
  const changed = THIS_TRY[said.thisTry];
  switch (wait.problem) {
    case null:
    case 'wrong_code':
      return '';
    case 'email_failed': {
      const next =
        wait.method === 'email'
          ? 'We’ll send you a new code when you try again.'
          : 'Use the next code from your app.';
      return `We couldn’t send the email, so the wait has not begun. ${changed} ${next}`;
    }
    case 'refused':
      return `DayFlow can’t start a wait right now. The wait has not begun. ${changed} Try again later.`;
    case 'unclear': {
      const soFar = said.soFar === 'nothing_deleted' ? 'Nothing was deleted.' : SO_FAR[said.soFar];
      return ['We don’t know yet if the wait has begun.', soFar].filter(Boolean).join(' ');
    }
    case 'not_begun':
      return 'The wait has not begun.';
  }
};

export interface BeforeWaitProps {
  readonly wait: WaitState;
  /** A new code by email is on its way. */
  readonly isCodeNew: boolean;
  readonly said: Consequences;
  readonly onStart: (code: string) => void;
  /** "Keep looking for my key". */
  readonly onLook: () => void;
  readonly onCantUse: () => void;
  readonly onSendNewCode: () => void;
  readonly onCheckAgain: () => void;
  readonly onOpenAccount: () => void;
  /** After A2, and from the second wait back to W1. */
  readonly onBack: (() => void) | undefined;
  readonly onClose: () => void;
}

export function BeforeWait(props: BeforeWaitProps): JSX.Element {
  const { wait } = props;
  return wait.kind === 'ask' ? (
    // A new key: the field is emptied, because a used code can't be sent a second time.
    <AskForWait key={wait.emptied} {...props} wait={wait} />
  ) : (
    <NoStartNow {...props} wait={wait} />
  );
}

function AskForWait({
  wait,
  isCodeNew,
  said,
  onStart,
  onLook,
  onCantUse,
  onSendNewCode,
  onCheckAgain,
  onBack,
  onClose,
}: BeforeWaitProps & { readonly wait: AskWait }): JSX.Element {
  const [code, setCode] = useState('');
  const { method, steps, isSecond, isWorking, isChecking, problem } = wait;
  const fieldRef = useFocusOnProblem<HTMLDivElement>(problem === 'wrong_code' ? wait.problems : 0);
  const email = wait.maskedEmail ?? 'your email address';
  const isBusy = isWorking || isChecking;
  const told = problemText(wait, said);
  const start: ScreenAction = {
    label: isSecond
      ? 'Start the second wait'
      : steps === 2
        ? 'Start the first wait'
        : 'Start the wait',
    style: 'primary',
    isBusy,
    onPress: () => onStart(code),
  };
  const other: ScreenAction = isSecond
    ? { label: 'Go back', onPress: onBack ?? onClose }
    : !said.noKeyWorks
      ? { label: 'Keep looking for my key', onPress: onLook }
      : onBack === undefined
        ? { label: 'Not now', onPress: onClose }
        : { label: 'Go back', onPress: onBack };
  const field = (
    <MethodField
      method={method}
      maskedEmail={wait.maskedEmail}
      error={problem === 'wrong_code' ? `${wrongCode(method)} The wait has not begun.` : null}
      fieldRef={fieldRef}
      code={code}
      onCode={setCode}
    />
  );
  const soFar = SO_FAR[said.soFar];
  return (
    <MessengerScreen
      heading={
        isSecond
          ? 'Now the second wait: about 24 hours'
          : steps === 2
            ? 'First, two waits: at least 48 hours'
            : 'First, a wait of about 24 hours'
      }
      // The button deletes nothing, so Enter in the field may press it.
      isForm
      status={
        isBusy ? 'Checking…' : told !== '' ? told : isCodeNew ? 'We sent you a new code.' : ''
      }
      actions={[
        start,
        other,
        ...(problem === 'unclear' ? [{ label: 'Check again', isBusy, onPress: onCheckAgain }] : []),
        ...(method === 'email'
          ? [{ label: 'Send a new code', isBusy, onPress: onSendNewCode }]
          : []),
        ...(wait.canReportLost && method === 'totp' && !isSecond
          ? [{ label: 'I can’t use this any more', isBusy, onPress: onCantUse }]
          : []),
      ]}
    >
      {isSecond ? (
        <>
          <p>
            Your authenticator app is lost too, so a code by email has to be enough.
            {soFar === null ? '' : ` ${soFar}`}
          </p>
          <p>
            A second email goes to {email}, with a link that stops the wait. After it, you have 7
            days to come back.
          </p>
          {field}
        </>
      ) : steps === 2 ? (
        <>
          <p>
            You said you can’t use your passkey or your authenticator app any more. Someone else who
            got into your account could say that too. The waits give you a chance to notice. You can
            stop them on another device where you’re signed in, or with the link in each email.
            Without another signed-in device, the emails are your only warning.
          </p>
          <p>Nothing is deleted now.</p>
          <ul>
            <li>Each wait takes about 24 hours. For each one, an email goes to {email}</li>
            <li>Your other signed-in devices show it</li>
            <li>
              The second wait doesn’t start by itself. Come back within 7 days after the first one
              to start it
            </li>
          </ul>
          <p>
            If you find {said.noKeyWorks ? '' : 'your recovery key or '}your passkey, you can use it
            without waiting. With your authenticator app, one wait is enough.
          </p>
          {wait.throwAwayKey ? <p>Throw away the new key you just saved.</p> : null}
          {field}
          <p>You can start 3 waits in 30 days. This takes 2 of them.</p>
        </>
      ) : (
        <>
          <p>{reasonOf(wait)}</p>
          <p>Nothing is deleted now. As soon as you start the wait:</p>
          <ul>
            <li>an email goes to {email}</li>
            <li>your other signed-in devices show it</li>
          </ul>
          <p>
            After the wait you have 7 days to come back. You confirm once more that it’s you, and
            save a new recovery key.
          </p>
          {withoutWaiting(wait, !said.noKeyWorks) === null ? null : (
            <p>{withoutWaiting(wait, !said.noKeyWorks)}</p>
          )}
          {wait.throwAwayKey && wait.why !== 'first_setup_refused' ? (
            <p>Throw away the new key you just saved.</p>
          ) : null}
          {field}
          <p>You can start 3 waits in 30 days.</p>
        </>
      )}
    </MessengerScreen>
  );
}

const noStartReason = ({ reason, usableUntil }: NoStart): string => {
  switch (reason) {
    case 'none_left':
      return 'Too many waits were started in the last 30 days.';
    case 'two_needed':
      return 'You need two waits, and at the moment you can start only one.';
    case 'second_none_left':
      return usableUntil === null
        ? 'Too many waits were started in the last 30 days.'
        : `Too many waits were started in the last 30 days. Until ${dayAndTime(usableUntil)} you can still go on with your authenticator app, if you find it.`;
  }
};

function NoStartNow({
  wait,
  said,
  onLook,
  onOpenAccount,
  onBack,
  onClose,
}: BeforeWaitProps & { readonly wait: NoStart }): JSX.Element {
  const goBack = wait.reason === 'second_none_left' || said.noKeyWorks ? onBack : undefined;
  const first: ScreenAction =
    goBack !== undefined
      ? { label: 'Go back', style: 'primary', onPress: goBack }
      : said.noKeyWorks || wait.reason === 'second_none_left'
        ? { label: 'Close', style: 'primary', onPress: onClose }
        : { label: 'Keep looking for my key', style: 'primary', onPress: onLook };
  return (
    <MessengerScreen
      heading="You can’t start a wait yet"
      actions={[
        first,
        { label: 'Open Account & devices', onPress: onOpenAccount },
        ...(first.label === 'Close' ? [] : [{ label: 'Close', onPress: onClose }]),
      ]}
    >
      <p>{noStartReason(wait)}</p>
      <p>
        {wait.possibleAt === null ? '' : `You can do this from ${dayAndTime(wait.possibleAt)}. `}
        {THIS_TRY[said.thisTry]}
      </p>
      <p>
        If you didn’t start those waits: Change the password of your email. Then sign out every
        device you don’t know, and remove every passkey or authenticator app you don’t know.
      </p>
    </MessengerScreen>
  );
}

const NEEDED = { totp: 'your authenticator app', email: 'a code sent to your email' } as const;

/**
 * The place of W1 until plan 28 builds it: the time, and the way on once the wait is ready. It
 * can't stop a wait, and it shows nothing of a wait that is over or has two steps.
 */
export function WaitStandIn({
  wait,
  said,
  onGoOn,
  onClose,
}: {
  readonly wait: Wait | 'starting';
  readonly said: Consequences;
  readonly onGoOn: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const close: ScreenAction = { label: 'Close', onPress: onClose };
  if (wait === 'starting' || wait.state === 'over') {
    return (
      <MessengerScreen
        heading={
          wait === 'starting' ? 'We don’t know yet if the wait has begun' : 'The wait has ended'
        }
        actions={[{ ...close, style: 'primary' }]}
      >
        {wait === 'starting' ? <p>Open messages again in a moment.</p> : null}
      </MessengerScreen>
    );
  }
  const says = waitSays(wait, said);
  const soFar = SO_FAR[says.soFar];
  const method = NEEDED[wait.method];
  // W1 offers to stop it here. Until it is built, the link in the email is the only way.
  const notHere = wait.startedHere ? null : (
    <p>
      This was not started in this sign-in. If that wasn’t you, stop it with the link in the email
      about it.
    </p>
  );
  if (wait.state === 'waiting') {
    return (
      <MessengerScreen
        heading={`You can start again after ${dayAndTime(wait.endsAt)}`}
        actions={[{ ...close, style: 'primary' }]}
      >
        {notHere}
        <p>
          {soFar === null ? '' : `${soFar} `}We sent an email about this. You don’t have to keep
          DayFlow open.
        </p>
        <p>
          Come back after that time and before {dayAndTime(wait.usableUntil)}. You will need{' '}
          {method}.
        </p>
      </MessengerScreen>
    );
  }
  return (
    <MessengerScreen
      heading={says.finishes ? 'You can finish starting again' : 'You can start again now'}
      actions={[
        { label: 'Go on', style: 'primary', onPress: onGoOn },
        { label: 'Not now', onPress: onClose },
      ]}
    >
      {notHere}
      <p>
        {says.finishes
          ? `${SO_FAR.may_be_gone} You can finish until ${dayAndTime(wait.usableUntil)}.`
          : `The wait is over. ${said.soFar === 'nothing_deleted' ? 'Nothing has been deleted yet.' : (soFar ?? '')} You can go on until ${dayAndTime(wait.usableUntil)}.`}
      </p>
      <p>You save a new recovery key first. Then you confirm that it’s you with {method}.</p>
    </MessengerScreen>
  );
}

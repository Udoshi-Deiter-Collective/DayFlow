import { type JSX, useEffect, useState } from 'react';
import type { LoadStep } from '../clientHolder';
import { MessengerScreen, type ScreenAction } from '../MessengerScreen';
import { StepProgress } from '../StepProgress';

/** U1 and G1 to G6: loading, offline, and everything that keeps messages closed. */

const TRY_AGAIN_MS = 1000;
const SLOW_AFTER_MS = 10_000;

interface Closable {
  readonly onClose: () => void;
}
const closing = (onClose: () => void): ScreenAction => ({ label: 'Close', onPress: onClose });
const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The one screen for every refusal and every outage. It takes no cause, so that none can show
 * (D-18).
 */
export function Unavailable({
  onTryAgain,
  onClose,
}: Closable & { readonly onTryAgain: () => Promise<void> }): JSX.Element {
  const [isTrying, setIsTrying] = useState(false);
  const [status, setStatus] = useState('');
  const tryAgain = async (): Promise<void> => {
    setIsTrying(true);
    setStatus('');
    // The same time for a quick refusal and a slow outage, and long enough to be noticed.
    await Promise.all([onTryAgain().catch(() => undefined), wait(TRY_AGAIN_MS)]);
    setIsTrying(false);
    setStatus('Still not available.');
  };
  return (
    <MessengerScreen
      heading="Messages aren’t available right now"
      status={status}
      actions={[
        {
          label: isTrying ? 'Trying…' : 'Try again',
          style: 'primary',
          isBusy: isTrying,
          onPress: () => void tryAgain(),
        },
        closing(onClose),
      ]}
    >
      <p>
        This can be a temporary problem, or messages may not be available for this account. Nothing
        was deleted.
      </p>
      <p>You can try again later.</p>
    </MessengerScreen>
  );
}

/** For someone who opened an invite link before signing in. */
export const SignInForInvite = ({
  onSignIn,
  onClose,
}: Closable & { readonly onSignIn: () => void }): JSX.Element => (
  <MessengerScreen
    heading="Sign in to use the invite"
    actions={[{ label: 'Sign in', style: 'primary', onPress: onSignIn }, closing(onClose)]}
  >
    <p>The invite stays in this tab. You’ll see it again after signing in.</p>
  </MessengerScreen>
);

const STEPS: Readonly<Record<LoadStep, string>> = {
  downloading: 'Downloading',
  opening: 'Opening',
  connecting: 'Connecting',
};
const LOAD_STEPS = Object.keys(STEPS) as readonly LoadStep[];

/** Null while the relay is asked, before anything is downloaded. */
export function Loading({
  step,
  onClose,
}: Closable & { readonly step: LoadStep | null }): JSX.Element {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const number = step === null ? 0 : LOAD_STEPS.indexOf(step) + 1;
  const words = step === null ? '' : `Step ${number} of 3: ${STEPS[step]}`;
  const slow = isSlow ? 'Still working. This can take a minute on a slow connection.' : '';
  return (
    <MessengerScreen
      heading="Getting messages ready"
      status={[words, slow].filter(Boolean).join('. ')}
      actions={[closing(onClose)]}
    >
      {step === null ? null : (
        <>
          <p>The first time, about 2 MB are downloaded.</p>
          <StepProgress step={number} of={3} label="Getting messages ready" />
        </>
      )}
    </MessengerScreen>
  );
}

export const Offline = ({ onClose }: Closable): JSX.Element => (
  <MessengerScreen heading="You’re offline" actions={[closing(onClose)]}>
    <p>Messages open when you’re connected again. Nothing was deleted.</p>
  </MessengerScreen>
);

export const Unsupported = ({ onClose }: Closable): JSX.Element => (
  <MessengerScreen heading="This browser can’t open messages" actions={[closing(onClose)]}>
    <p>
      Messages need a newer browser. Update it, or use a current version of Chrome, Edge, Firefox or
      Safari. The rest of DayFlow works as usual.
    </p>
  </MessengerScreen>
);

const dayAndTime = (at: number): string => {
  const date = new Date(at);
  const day = date.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return `${day} at ${time}`;
};

/** `keptUntil`: messages are still here, encrypted. Null: they were deleted for certain (D-33). */
export const SignInEnded = ({
  keptUntil,
  onSignIn,
  onClose,
}: Closable & {
  readonly keptUntil: number | null;
  readonly onSignIn: () => void;
}): JSX.Element => (
  <MessengerScreen
    heading="Sign in to use messages"
    actions={[{ label: 'Sign in', style: 'primary', onPress: onSignIn }, closing(onClose)]}
  >
    {keptUntil === null ? (
      <p>
        The sign-in on this browser has ended, so messages stored here were deleted. After signing
        in, a recovery key brings back messages that were backed up.
      </p>
    ) : (
      <p>
        The sign-in on this browser has ended. Messages stored here are still encrypted. DayFlow
        opens them only after a sign-in to the same account, with the recovery key. It deletes them
        if another account signs in, or when DayFlow is opened here after {dayAndTime(keptUntil)}.
      </p>
    )}
  </MessengerScreen>
);

export const OtherTab = ({ onClose }: Closable): JSX.Element => (
  <MessengerScreen heading="Messages are open in another tab" actions={[closing(onClose)]}>
    <p>Use that tab. If you close it, messages open here.</p>
  </MessengerScreen>
);

export const DeletionScheduled = ({
  onOpenAccount,
  onClose,
}: Closable & { readonly onOpenAccount: () => void }): JSX.Element => (
  <MessengerScreen
    heading="Your account is set to be deleted"
    actions={[
      { label: 'Open Account & devices', style: 'primary', onPress: onOpenAccount },
      closing(onClose),
    ]}
  >
    <p>
      Messages are off until you cancel the deletion in Account &amp; devices. After that you will
      need your recovery key.
    </p>
  </MessengerScreen>
);

/**
 * Until starting again exists (plans 08 to 17, and L2, P1 and P2 of plan 24). `noKeyWorks`: the person comes from a setup
 * whose key never worked, so nothing may tell them to look for one.
 */
export const StartAgainLater = ({
  noKeyWorks,
  onClose,
}: Closable & { readonly noKeyWorks: boolean }): JSX.Element => (
  <MessengerScreen
    heading="Starting again isn’t possible yet"
    actions={[{ label: 'Close', style: 'primary', onPress: onClose }]}
  >
    {noKeyWorks ? null : <p>If you find your recovery key, it still works.</p>}
  </MessengerScreen>
);

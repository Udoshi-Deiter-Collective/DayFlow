import { type JSX, type ReactNode, useState } from 'react';
import { MaskedText } from '../privacy/MaskedText';
import { Dialog } from '../ui/Dialog';
import { MessengerScreen } from './MessengerScreen';
import './dialogs.css';

/** What the dialogs for groups, blocking, reports and settings share. */

export interface Person {
  readonly userId: string;
  readonly name: string;
}

export const FAILED = 'This didn’t work. Try again later.';

export const MessageDialog = ({
  onClose,
  closeOnBackdrop = true,
  children,
}: {
  readonly onClose: () => void;
  readonly closeOnBackdrop?: boolean;
  readonly children: ReactNode;
}): JSX.Element => (
  <Dialog
    open
    onClose={onClose}
    closeOnBackdrop={closeOnBackdrop}
    title="DayFlow Messenger"
    className="df-msg-dialog"
  >
    {children}
  </Dialog>
);

/** Under the Privacy Curtain a sentence has to go on reading well. */
export const nameFor = (name: string, masked: boolean): string => (masked ? 'this person' : name);

/** For screens in which one writes or chooses, which nobody can do without seeing. */
export const CurtainUp = ({
  heading,
  onClose,
}: {
  readonly heading: string;
  readonly onClose: () => void;
}): JSX.Element => (
  <MessengerScreen
    key="curtain"
    heading={heading}
    actions={[{ label: 'Cancel', style: 'primary', onPress: onClose }]}
  >
    <p>Turn off Privacy Curtain to go on.</p>
  </MessengerScreen>
);

/** One thing at a time. A rejection and `false` both mean that it did not work. */
export function useAttempt(): {
  readonly isWorking: boolean;
  readonly hasFailed: boolean;
  readonly attempt: (act: () => Promise<unknown>) => Promise<boolean>;
} {
  const [state, setState] = useState<'idle' | 'working' | 'failed'>('idle');
  const attempt = async (act: () => Promise<unknown>): Promise<boolean> => {
    setState('working');
    const hasWorked = await act().then(
      (result) => result !== false,
      () => false,
    );
    setState(hasWorked ? 'idle' : 'failed');
    return hasWorked;
  };
  return { isWorking: state === 'working', hasFailed: state === 'failed', attempt };
}

export const Failure = ({
  isShown,
  children = FAILED,
}: {
  readonly isShown: boolean;
  readonly children?: ReactNode;
}): JSX.Element | null => (isShown ? <p role="alert">{children}</p> : null);

export interface NamedChat {
  readonly roomId: string;
  readonly name: string;
  /** Null for a chat of two. */
  readonly people: number | null;
}
const MANY = 5;

/** Up to five, then "Show all 9". */
export function ChatNames({
  chats,
  masked,
}: {
  readonly chats: readonly NamedChat[];
  readonly masked: boolean;
}): JSX.Element {
  const [isAll, setIsAll] = useState(false);
  const shown = isAll ? chats : chats.slice(0, MANY);
  return (
    <>
      <ul className="df-msg-names">
        {shown.map(({ roomId, name, people }) => (
          <li key={roomId}>
            {people === null ? (
              <>
                Chat with <MaskedText text={name} masked={masked} />
              </>
            ) : (
              <>
                <MaskedText text={name} masked={masked} /> ({people} people)
              </>
            )}
          </li>
        ))}
      </ul>
      {shown.length === chats.length ? null : (
        <button
          type="button"
          className="df-auth-btn df-auth-btn--soft df-msg-more-names"
          onClick={() => setIsAll(true)}
        >
          Show all {chats.length}
        </button>
      )}
    </>
  );
}

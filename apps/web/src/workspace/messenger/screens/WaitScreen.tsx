import type { JSX } from 'react';
import { Icon } from '../../ui/Icon';
import { MessengerScreen } from '../MessengerScreen';
import type { WaitButton, WaitView } from '../waitView';

/**
 * W1: the wait as `waitView` describes it. Nothing here decides what is said or offered, and
 * nothing counts down: a time stands there as a time, so that nothing on the screen moves.
 */

export interface TheWaitProps {
  readonly view: WaitView;
  /** What an interrupted try left to say, above the rest. */
  readonly notice: string | null;
  readonly isStopping: boolean;
  /** How many answers to "Stop" were not clear. */
  readonly unclearStops: number;
  readonly isChecking: boolean;
  /** The relay says by now that the wait is over, or that it has ended. Shown below the buttons. */
  readonly later: 'ready' | 'ended' | null;
  readonly onPress: (does: WaitButton) => void;
  readonly onContinue: () => void;
}

const LATER = { ready: 'The wait is over.', ended: 'The wait has ended.' } as const;

export function TheWait({
  view,
  notice,
  isStopping,
  unclearStops,
  isChecking,
  later,
  onPress,
  onContinue,
}: TheWaitProps): JSX.Element {
  const isBusy = isStopping || (view.state === 'starting' && isChecking);
  const status = isStopping
    ? 'Stopping…'
    : unclearStops > 0
      ? 'We don’t know if the wait was stopped. Try again.'
      : view.state === 'starting' && isChecking
        ? 'Checking…'
        : '';
  return (
    <MessengerScreen
      heading={view.heading}
      status={status}
      actions={view.actions.map(({ does, label, style }) => ({
        label,
        isBusy,
        onPress: () => onPress(does),
        ...(style === undefined ? {} : { style }),
      }))}
      footer={
        // Always there, so that the line is read out when it appears, and nothing above it moves.
        <div className="df-msg__later">
          <p role="status">
            {later === null ? null : (
              <>
                <Icon name="check" size={16} /> {LATER[later]}
              </>
            )}
          </p>
          {later === null ? null : (
            <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onContinue}>
              Continue
            </button>
          )}
        </div>
      }
    >
      {notice === null ? null : <p>{notice}</p>}
      {view.text.map((part) => (
        <p key={part}>{part}</p>
      ))}
    </MessengerScreen>
  );
}

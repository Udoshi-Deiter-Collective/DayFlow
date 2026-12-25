import type { JSX } from 'react';
import { Icon } from '../ui/Icon';
import { markNoticeText } from './notices';
import { dayAndTime } from './screens/when';
import '../auth/auth.css';
import './notices.css';

export interface StartedAgainNoticeProps {
  /** From the relay's clock. */
  readonly at: number;
  /** Opens the messenger, which asks "Was that you?" (A1). */
  readonly onCheck: () => void;
  /** Hidden until DayFlow is next opened. */
  readonly onLater: () => void;
}

/** The notice of A1: messages were started again on another device. No timer, no change of focus. */
export function StartedAgainNotice({ at, onCheck, onLater }: StartedAgainNoticeProps): JSX.Element {
  return (
    <section className="df-msg-notice" aria-label="DayFlow Messenger">
      <Icon name="triangle-alert" size={20} />
      <div className="df-msg-notice__text" role="status">
        <p>{markNoticeText(at, dayAndTime)}</p>
      </div>
      <div className="df-msg-notice__actions">
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onCheck}>
          Check now
        </button>
        <button type="button" className="df-auth-btn df-auth-btn--soft" onClick={onLater}>
          Later
        </button>
      </div>
    </section>
  );
}

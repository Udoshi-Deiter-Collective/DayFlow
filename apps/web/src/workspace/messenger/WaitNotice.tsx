import { type JSX, useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import {
  afterStop,
  NOTICE_BUTTONS,
  type NoticeButton,
  STOP_UNCLEAR,
  WAIT_NOTICE_RESULTS,
  type WaitNoticeResult,
  type WaitStop,
  waitNoticeText,
} from './notices';
import { dayAndTime } from './screens/when';
import '../auth/auth.css';
import './notices.css';

export interface WaitNoticeProps {
  readonly endsAt: number;
  readonly isReady: boolean;
  readonly onStop: () => Promise<WaitStop>;
  /** "It was me": hidden on this device. The relay does not learn of it. */
  readonly onMine: () => void;
  readonly onPress: (button: NoticeButton, after: WaitNoticeResult) => void;
}

/**
 * WN: someone waits to start the account's messages again, and it was not this device. One press
 * stops it, without a question. Nothing closes it before an answer, and nothing counts down.
 */
export function WaitNotice({
  endsAt,
  isReady,
  onStop,
  onMine,
  onPress,
}: WaitNoticeProps): JSX.Element {
  const [isStopping, setIsStopping] = useState(false);
  const [isUnclear, setIsUnclear] = useState(false);
  const [result, setResult] = useState<WaitNoticeResult | null>(null);
  const said = useRef<HTMLParagraphElement>(null);
  // Only after "Stop it": when the notice appears, the focus stays where it is.
  useEffect(() => {
    if (result !== null) said.current?.focus();
  }, [result]);

  const stop = (): void => {
    if (isStopping) return;
    setIsStopping(true);
    void onStop()
      .catch((): WaitStop => ({ kind: 'unclear' }))
      .then((stopped) => {
        const next = afterStop(stopped);
        setIsStopping(false);
        setIsUnclear(next === 'unclear');
        if (next !== 'unclear') setResult(next);
      });
  };

  if (result !== null) {
    const { text, isGood, buttons } = WAIT_NOTICE_RESULTS[result];
    return (
      <section
        className="df-msg-notice"
        aria-label="DayFlow Messenger"
        data-good={isGood || undefined}
      >
        <Icon name={isGood ? 'circle-check' : 'triangle-alert'} size={20} />
        <div className="df-msg-notice__text" role="status">
          <p ref={said} tabIndex={-1}>
            {text}
          </p>
        </div>
        <div className="df-msg-notice__actions">
          {buttons.map((button, index) => (
            <button
              key={button}
              type="button"
              className={`df-auth-btn df-auth-btn--${index === 0 && button !== 'close' ? 'primary' : 'soft'}`}
              onClick={() => onPress(button, result)}
            >
              {NOTICE_BUTTONS[button]}
            </button>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="df-msg-notice" aria-label="DayFlow Messenger">
      <Icon name="triangle-alert" size={20} />
      <div className="df-msg-notice__text" role="status">
        <p>{waitNoticeText({ endsAt, isReady }, dayAndTime)}</p>
        {isUnclear && !isStopping ? <p>{STOP_UNCLEAR}</p> : null}
      </div>
      <div className="df-msg-notice__actions">
        <button
          type="button"
          className="df-auth-btn df-auth-btn--primary"
          // It stays focusable, so that the focus is not lost while it works.
          aria-disabled={isStopping || undefined}
          onClick={stop}
        >
          {isStopping ? 'Stopping…' : 'Stop it'}
        </button>
        <button
          type="button"
          className="df-auth-btn df-auth-btn--soft"
          aria-disabled={isStopping || undefined}
          onClick={isStopping ? undefined : onMine}
        >
          It was me
        </button>
      </div>
    </section>
  );
}

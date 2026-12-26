import { type JSX, useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../ui/Icon';
import './calls.css';
import { areCallsOffered, askCount } from './callApi';
import { callWish, inCall } from './callStore';

const LOOK_EVERY_MS = 4000;

/**
 * Voice and video call of one chat, at any moment. While a call goes on, one can join it.
 */
export function CallButtons({ roomId }: { readonly roomId: string }): JSX.Element | null {
  const [isOffered, setIsOffered] = useState(false);
  const [count, setCount] = useState(0);
  const current = useSyncExternalStore(inCall.subscribe, inCall.getSnapshot);

  useEffect(() => {
    let isCurrent = true;
    void areCallsOffered().then((yes) => isCurrent && setIsOffered(yes));
    return () => {
      isCurrent = false;
    };
  }, []);
  useEffect(() => {
    if (!isOffered) return;
    let isCurrent = true;
    const look = (): void => {
      if (document.visibilityState !== 'visible') return;
      void askCount(roomId).then((n) => isCurrent && setCount(n ?? 0));
    };
    look();
    const timer = setInterval(look, LOOK_EVERY_MS);
    return () => {
      isCurrent = false;
      clearInterval(timer);
    };
  }, [isOffered, roomId]);

  if (!isOffered || current !== null) return null;
  const start = (video: boolean): void => callWish.set({ roomId, video, ring: count === 0 });
  return (
    <div className="df-call-buttons">
      {count > 0 ? (
        <>
          <button type="button" className="df-auth-btn" onClick={() => start(true)}>
            Join call ({count})
          </button>
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft"
            onClick={() => start(false)}
          >
            Join without camera
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            className="df-msg-more"
            aria-label="Start voice call"
            title="Start voice call"
            onClick={() => start(false)}
          >
            <PhoneGlyph />
          </button>
          <button
            type="button"
            className="df-msg-more"
            aria-label="Start video call"
            title="Start video call"
            onClick={() => start(true)}
          >
            <Icon name="video" size={16} />
          </button>
        </>
      )}
    </div>
  );
}

/** Here and not among the app's icons, which every visitor loads. */
const PhoneGlyph = (): JSX.Element => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path
      d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
    />
  </svg>
);

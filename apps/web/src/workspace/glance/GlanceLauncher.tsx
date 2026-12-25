import { type JSX, useCallback, useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';
import { useGlanceMotion } from './glanceMotion';
import {
  flashGlanceMood,
  type GlanceAnchorPlacement,
  type GlancePresenceHint,
  readLightweightGlanceStatus,
  registerGlanceAnchor,
  setGlancePresence,
  useGlancePresence,
} from './glancePresence';
import './glance-workspace.css';

export interface GlanceOffer {
  readonly text: string;
  readonly prompt: string;
}

export interface GlanceLauncherProps {
  readonly open: boolean;
  readonly placement?: GlanceAnchorPlacement;
  readonly privacyActive?: boolean;
  readonly stillMotion?: boolean;
  /** Shown instead of Glance's own hints, for as long as it is given. */
  readonly offer?: GlanceOffer | undefined;
  readonly onToggle: () => void;
  readonly onRunPrompt?: (prompt: string) => void;
}

/**
 * Animated floating Glance companion anchored in the upper-right of the Orbit panel
 * or the bottom-right corner of Hub screens.
 * Hosts the portal mount point for the draggable speech bubble / Orbit-panel takeover,
 * displays expressive moods, live states, countdown timer pill, unread badge, and
 * proactive thought-bubble nudges.
 */
export function GlanceLauncher({
  open,
  placement = 'orbit-top-right',
  privacyActive = false,
  stillMotion = false,
  offer,
  onToggle,
  onRunPrompt,
}: GlanceLauncherProps): JSX.Element {
  const presence = useGlancePresence();
  const motion = useGlanceMotion(open, stillMotion);
  const [dismissed, setDismissed] = useState<readonly unknown[]>([]);
  const dismiss = (): void => {
    setDismissed([...dismissed, offer]);
    setGlancePresence({ badge: false, hint: null });
  };

  const attachAnchor = useCallback(
    (el: HTMLDivElement | null) => {
      registerGlanceAnchor(el, placement);
    },
    [placement],
  );

  // Cold-start lightweight timer, quiet-hours mood, and proactive hint sync
  useEffect(() => {
    const syncCold = (): void => {
      const status = readLightweightGlanceStatus(privacyActive);
      const nextMood = privacyActive
        ? 'shield'
        : status.quietNow
          ? 'sleepy'
          : presence.mood === 'shield' || presence.mood === 'sleepy'
            ? 'neutral'
            : presence.mood;
      setGlancePresence({
        timerText: status.timerText,
        mood: nextMood,
        ...(!open && status.hint && !presence.hint ? { hint: status.hint, badge: true } : {}),
      });
    };
    syncCold();
    const id = setInterval(syncCold, 1000);
    return () => clearInterval(id);
  }, [open, presence.hint, presence.mood, privacyActive]);

  // Subtle idle blink shimmer, held by the same triggers as the idle loops
  useEffect(() => {
    if (motion !== 'ambient') return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    let handle: ReturnType<typeof setTimeout> | null = null;
    const schedule = (): void => {
      const delay = 5200 + Math.round(Math.random() * 3400);
      handle = setTimeout(() => {
        if (
          typeof document !== 'undefined' &&
          document.visibilityState === 'visible' &&
          presence.state === 'idle' &&
          presence.mood === 'neutral'
        ) {
          flashGlanceMood('blink', 260);
        }
        schedule();
      }, delay);
    };
    schedule();
    return () => {
      if (handle) clearTimeout(handle);
    };
  }, [motion, presence.mood, presence.state]);

  const activeHint: GlancePresenceHint | null = offer ?? presence.hint;
  const showToast = !open && !dismissed.includes(offer) && !privacyActive && activeHint !== null;
  const effectiveMood = privacyActive ? 'shield' : presence.mood;

  return (
    <div
      ref={attachAnchor}
      className="df-glance-anchor"
      data-placement={placement}
      data-open={open ? 'true' : 'false'}
      data-expanded={presence.expanded ? 'true' : 'false'}
      data-state={presence.state}
      data-mood={effectiveMood}
      data-motion={motion}
    >
      <div className="df-glance-launch">
        <button
          type="button"
          className="df-glance-trigger"
          aria-expanded={open}
          aria-label={offer ? `Ask Glance: ${offer.text}` : 'Ask Glance, your personal assistant'}
          title="Ask Glance (G · Hold Alt+G to talk)"
          onClick={() => {
            setGlancePresence({ badge: false });
            onToggle();
          }}
        >
          <img src="/alpha/media/glance-avatar-128.webp" alt="" width={44} height={44} />
          <span className="df-glance-status-dot" aria-hidden="true" />
        </button>

        {presence.timerText ? (
          <span className="df-glance-timer-pill" aria-hidden="true">
            {presence.timerText}
          </span>
        ) : null}

        {!open && presence.badge ? (
          <span className="df-glance-unread-badge" aria-hidden="true">
            1
          </span>
        ) : null}
      </div>

      {showToast && activeHint ? (
        <div
          className={
            activeHint.urgent ? 'df-glance-toast df-glance-toast--urgent' : 'df-glance-toast'
          }
          role="status"
        >
          <button
            type="button"
            className="df-glance-toast__btn"
            onClick={() => {
              dismiss();
              if (onRunPrompt) onRunPrompt(activeHint.prompt);
              else onToggle();
            }}
          >
            {activeHint.text}
          </button>
          <button
            type="button"
            className="df-glance-toast__close"
            aria-label="Dismiss Glance summary tip"
            onClick={dismiss}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

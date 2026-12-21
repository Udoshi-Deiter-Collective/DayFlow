import { type CSSProperties, type JSX, useState } from 'react';
import { Icon } from '../ui/Icon';

export type TickerSpeed = 'gentle' | 'slow' | 'steady';

export interface TickerItem {
  readonly id: string;
  readonly tag: string;
  readonly body: string;
  readonly ariaLabel?: string;
  readonly tone?: 'primary' | 'good' | 'warning' | 'serious';
  readonly masked?: boolean;
  readonly onSelect?: () => void;
}

export interface TickerProps {
  readonly enabled: boolean;
  readonly items: readonly TickerItem[];
  readonly speed?: TickerSpeed;
  readonly stillMotion?: boolean;
  readonly onCustomize?: () => void;
}

/** Deterministic marquee duration matching Alpha `renderTicker()` pacing. */
export function computeTickerDurationSeconds(
  items: readonly Pick<TickerItem, 'tag' | 'body'>[],
  speed: TickerSpeed = 'slow',
): number {
  const pxPerSec = speed === 'gentle' ? 24 : speed === 'steady' ? 54 : 36;
  const totalChars = items.reduce((sum, item) => sum + item.tag.length + item.body.length, 0);
  const estWidth = Math.max(600, items.length * 64 + totalChars * 7.2);
  return Math.max(28, Math.min(180, Math.round(estWidth / pxPerSec)));
}

function dotClassFor(tone: TickerItem['tone']): string {
  switch (tone) {
    case 'good':
      return 'df-ws-ticker__dot df-ws-ticker__dot--good';
    case 'warning':
      return 'df-ws-ticker__dot df-ws-ticker__dot--warn';
    case 'serious':
      return 'df-ws-ticker__dot df-ws-ticker__dot--serious';
    default:
      return 'df-ws-ticker__dot';
  }
}

/**
 * Accessible optional live ticker strip directly below the topbar.
 * Pauses automatically on hover, focus-within, manual pause, still-motion, and reduced motion.
 */
export function Ticker({
  enabled,
  items,
  speed = 'slow',
  stillMotion = false,
  onCustomize,
}: TickerProps): JSX.Element | null {
  const [paused, setPaused] = useState(false);

  if (!enabled) return null;

  const duration = computeTickerDurationSeconds(items, speed);
  const effectivePaused = paused || stillMotion;
  const trackStyle = { '--ticker-duration': `${duration}s` } as CSSProperties;

  return (
    <section
      className={effectivePaused ? 'df-ws-ticker is-paused' : 'df-ws-ticker'}
      aria-label="Live ticker"
    >
      {items.length > 0 ? (
        <div className={stillMotion ? 'df-ws-ticker__viewport is-still' : 'df-ws-ticker__viewport'}>
          <div className="df-ws-ticker__track" style={trackStyle}>
            <div className="df-ws-ticker__group">
              {items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="df-ws-ticker__item"
                  aria-label={item.ariaLabel}
                  onClick={item.onSelect}
                >
                  <span className={dotClassFor(item.tone)} aria-hidden="true" />
                  <span className="df-ws-ticker__tag">{item.tag}</span>
                  {/* TUNE-04: a masked item's body is already MASK in the DOM, never blurred. */}
                  <span data-masked={item.masked ? 'true' : undefined}>{item.body}</span>
                </button>
              ))}
            </div>
            {!stillMotion ? (
              <div className="df-ws-ticker__group df-ws-ticker__clone" aria-hidden="true">
                {items.map((item) => (
                  <span key={`${item.id}-clone`} className="df-ws-ticker__item">
                    <span className={dotClassFor(item.tone)} aria-hidden="true" />
                    <span className="df-ws-ticker__tag">{item.tag}</span>
                    <span data-masked={item.masked ? 'true' : undefined}>{item.body}</span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <div className="df-ws-ticker__empty">
          <span>No ticker streams selected.</span>
          {onCustomize ? (
            <button type="button" className="df-ws-ticker__text-btn" onClick={onCustomize}>
              Customize in Tune
            </button>
          ) : null}
        </div>
      )}

      <div className="df-ws-ticker__controls">
        <button
          type="button"
          className="df-ws-ticker__ctrl"
          aria-pressed={paused}
          aria-label={paused ? 'Resume ticker' : 'Pause ticker'}
          title={paused ? 'Resume ticker' : 'Pause ticker'}
          onClick={() => setPaused((prev) => !prev)}
        >
          <Icon name={paused ? 'play' : 'pause'} size={14} />
        </button>
        {onCustomize ? (
          <button
            type="button"
            className="df-ws-ticker__ctrl"
            aria-label="Customize ticker in Tune"
            title="Customize ticker"
            onClick={onCustomize}
          >
            <Icon name="sliders-horizontal" size={14} />
          </button>
        ) : null}
      </div>
    </section>
  );
}

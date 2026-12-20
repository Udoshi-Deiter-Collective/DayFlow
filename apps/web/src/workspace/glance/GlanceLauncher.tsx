import { type JSX, useState } from 'react';
import { Icon } from '../ui/Icon';
import './glance-workspace.css';

export interface GlanceLauncherProps {
  readonly open: boolean;
  readonly promptHint?: string;
  readonly onToggle: () => void;
  readonly onRunPrompt?: (prompt: string) => void;
}

/**
 * Lightweight floating Glance avatar launcher placed in the upper-right of the Orbit panel.
 * Includes the wide downward-pointing proactive summary bubble beneath Glance.
 */
export function GlanceLauncher({
  open,
  promptHint,
  onToggle,
  onRunPrompt,
}: GlanceLauncherProps): JSX.Element {
  const [dismissed, setDismissed] = useState(false);

  return (
    <div className="df-glance-anchor">
      <button
        type="button"
        className="df-glance-trigger"
        aria-expanded={open}
        aria-label="Ask Glance, your personal assistant"
        title="Ask Glance (G)"
        onClick={onToggle}
      >
        <img src="/alpha/media/glance-avatar-128.webp" alt="" width={44} height={44} />
        <span className="df-glance-status-dot" aria-hidden="true" />
      </button>

      {!open && !dismissed && promptHint ? (
        <div className="df-glance-toast" role="status">
          <button
            type="button"
            className="df-glance-toast__btn"
            onClick={() => {
              setDismissed(true);
              if (onRunPrompt) onRunPrompt('/brief');
              else onToggle();
            }}
          >
            {promptHint}
          </button>
          <button
            type="button"
            className="df-glance-toast__close"
            aria-label="Dismiss Glance summary tip"
            onClick={() => setDismissed(true)}
          >
            <Icon name="x" size={14} />
          </button>
        </div>
      ) : null}
    </div>
  );
}

import { type JSX, useCallback, useState } from 'react';
import { Dialog } from '../ui/Dialog';
import './auth.css';

/** Outside the component, so that it runs once and not at every render. */
const focusFirst = (button: HTMLButtonElement | null): void => button?.focus();

/**
 * Some browsers create a passkey only right after a click, and an identity check can take longer
 * than that. The check has been passed and used, so this asks for a click and nothing else.
 */
export function usePasskeyClick(): {
  /** Resolves to true on a click, and to false when the person stops. */
  readonly askForClick: () => Promise<boolean>;
  /** Render this next to, not inside, another dialog. */
  readonly dialog: JSX.Element | null;
} {
  const [settle, setSettle] = useState<((clicked: boolean) => void) | null>(null);
  const askForClick = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        setSettle(() => (clicked: boolean) => {
          setSettle(null);
          resolve(clicked);
        });
      }),
    [],
  );
  return {
    askForClick,
    dialog: settle ? (
      <Dialog
        open
        onClose={() => settle(false)}
        title="Create your passkey"
        description="The passkey was not created yet. You do not have to confirm again that it is you."
        className="df-stepup-dialog"
      >
        <div className="df-auth-inline-row">
          <button
            type="button"
            ref={focusFirst}
            className="df-auth-btn df-auth-btn--primary"
            onClick={() => settle(true)}
          >
            Create passkey
          </button>
          <button
            type="button"
            className="df-auth-btn df-auth-btn--soft"
            onClick={() => settle(false)}
          >
            Cancel
          </button>
        </div>
      </Dialog>
    ) : null,
  };
}

import { type JSX, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../ui/Icon';

export interface KioskControllerState {
  readonly kioskMode: boolean;
  readonly setKioskMode: (next: boolean) => void;
  readonly toggleKiosk: () => void;
}

/**
 * Manages edge-to-edge Kiosk fullscreen mode (`body.df-ws-kiosk` + Fullscreen API).
 * Automatically exits when the user leaves native browser fullscreen (`fullscreenchange`).
 */
export function useKioskMode(): KioskControllerState {
  const [kioskMode, setKioskState] = useState(false);

  const setKioskMode = useCallback((next: boolean): void => {
    setKioskState(next);
    if (typeof document === 'undefined') return;
    if (next) {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().catch(() => {});
      }
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const toggleKiosk = useCallback((): void => {
    setKioskMode(!kioskMode);
  }, [kioskMode, setKioskMode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('df-ws-kiosk', kioskMode);
    return () => {
      document.body.classList.remove('df-ws-kiosk');
    };
  }, [kioskMode]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onFullscreenChange = (): void => {
      if (!document.fullscreenElement) {
        setKioskState(false);
      }
    };
    document.addEventListener('fullscreenchange', onFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', onFullscreenChange);
  }, []);

  return { kioskMode, setKioskMode, toggleKiosk };
}

export interface KioskExitButtonProps {
  readonly active: boolean;
  readonly onExit: () => void;
}

/** Subtle floating top-right exit pill visible only when Kiosk mode is active. */
export function KioskExitButton({ active, onExit }: KioskExitButtonProps): JSX.Element | null {
  if (!active || typeof document === 'undefined') return null;

  return createPortal(
    <button
      id="df-ws-kiosk-exit"
      type="button"
      className="df-ws-kiosk-exit"
      aria-label="Exit kiosk mode"
      onClick={onExit}
    >
      <Icon name="minimize-2" size={14} />
      <span>Exit kiosk</span>
    </button>,
    document.body,
  );
}

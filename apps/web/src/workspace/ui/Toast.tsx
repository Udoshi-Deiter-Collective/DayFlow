import { type JSX, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

export interface ToastMessage {
  readonly id: number;
  readonly text: string;
  readonly action?: ToastAction;
}

let nextToastId = 1;
let currentToast: ToastMessage | null = null;
let hideTimer: ReturnType<typeof setTimeout> | null = null;
const toastListeners = new Set<() => void>();

function notifyToast(): void {
  for (const listener of toastListeners) listener();
}

export function showToast(
  text: string,
  options?: { durationMs?: number; action?: ToastAction },
): number {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  const id = nextToastId++;
  currentToast = options?.action ? { id, text, action: options.action } : { id, text };
  notifyToast();

  const duration = options?.durationMs ?? (options?.action ? 30_000 : 4_000);
  if (duration > 0) {
    hideTimer = setTimeout(() => {
      if (currentToast?.id === id) {
        currentToast = null;
        notifyToast();
      }
    }, duration);
  }
  return id;
}

export function dismissToast(): void {
  if (hideTimer !== null) {
    clearTimeout(hideTimer);
    hideTimer = null;
  }
  if (currentToast !== null) {
    currentToast = null;
    notifyToast();
  }
}

function subscribeToast(listener: () => void): () => void {
  toastListeners.add(listener);
  return () => {
    toastListeners.delete(listener);
  };
}

function getToastSnapshot(): ToastMessage | null {
  return currentToast;
}

/**
 * Accessible status toast supporting both brief notifications and Phase 5's
 * 30-second undo action pattern (`showToast('Snoozed', { action: { label: 'Undo', ... } })`).
 */
export function ToastViewport(): JSX.Element | null {
  const toast = useSyncExternalStore(subscribeToast, getToastSnapshot, () => null);
  if (!toast || typeof document === 'undefined') return null;

  return createPortal(
    <div className="df-ws-toast" role="status" aria-live="polite">
      <span className="df-ws-toast__text">{toast.text}</span>
      {toast.action ? (
        <button
          type="button"
          className="df-ws-toast__action"
          onClick={() => {
            toast.action?.onClick();
            dismissToast();
          }}
        >
          {toast.action.label}
        </button>
      ) : null}
    </div>,
    document.body,
  );
}

import { type JSX, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import {
  getCurtainedNames,
  HIDDEN_WATCH,
  maskCurtainedNames,
  subscribeCurtainedNames,
} from '../privacy/curtain';
import { createToastQueue, type QueuedToast } from './toastQueue';

export interface ToastAction {
  readonly label: string;
  readonly onClick: () => void;
}

/** The one workspace queue: up to three toasts, each with its own timer (D-17). */
const queue = createToastQueue({
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
});

const EMPTY: readonly QueuedToast[] = Object.freeze([]);

/**
 * A brief notification (4 s), or a 30 s toast with one action when `action` is given. Existing
 * callers keep this signature; it no longer replaces the toast already on screen.
 */
export function showToast(
  text: string,
  options?: { durationMs?: number; action?: ToastAction },
): number {
  const action = options?.action;
  return queue.push({
    text,
    ...(action ? { action: { label: action.label, run: action.onClick } } : {}),
    ...(options?.durationMs !== undefined ? { durationMs: options.durationMs } : {}),
  });
}

/** A reasoned 30 s undo toast (D-17): what happened, why/what next, and an Undo button. */
export function showUndoToast(text: string, reason: string, onUndo: () => void): number {
  return queue.push({ text, reason, action: { label: 'Undo', run: onUndo } });
}

/** Dismiss one toast by id, or every toast when no id is given. Never runs an undo. */
export function dismissToast(id?: number): void {
  if (id === undefined) queue.dismissAll();
  else queue.dismiss(id);
}

/**
 * Run the newest pending undo (`board:undo-last`, D-17): the most recent toast whose action is an
 * Undo. Returns false when nothing is pending. Older undos keep their own toasts and timers.
 */
export function undoLatest(): boolean {
  const toasts = queue.getSnapshot();
  for (let i = toasts.length - 1; i >= 0; i -= 1) {
    const toast = toasts[i];
    if (toast?.action?.label === 'Undo') {
      queue.undo(toast.id);
      return true;
    }
  }
  return false;
}

const NO_NAMES: readonly string[] = Object.freeze([]);

/**
 * The toast stack. The live region is the container only (polite); each toast is a list item so a
 * screen reader can count and step through the pending undos.
 *
 * TUNE-04: toast text is composed when the action runs ("Muted World news"), so the names of
 * curtained Watches are masked here, at render, in the text and in the Undo button's name. Turning
 * the curtain on masks toasts already on screen too.
 */
export function ToastViewport(): JSX.Element | null {
  const toasts = useSyncExternalStore(queue.subscribe, queue.getSnapshot, () => EMPTY);
  const hidden = useSyncExternalStore(subscribeCurtainedNames, getCurtainedNames, () => NO_NAMES);
  if (typeof document === 'undefined') return null;
  const mask = (text: string): string => maskCurtainedNames(text, hidden);

  return createPortal(
    <div className="df-ws-toast-region" aria-live="polite">
      {toasts.length > 0 ? (
        <ol className="df-ws-toast-stack" aria-label="Notifications">
          {toasts.map((toast) => (
            <li key={toast.id} className="df-ws-toast">
              <span className="df-ws-toast__text">{mask(toast.text)}</span>
              {toast.reason ? (
                <span className="df-ws-toast__reason">{mask(toast.reason)}</span>
              ) : null}
              {toast.action ? (
                <button
                  type="button"
                  className="df-ws-toast__action"
                  aria-label={`${toast.action.label}: ${maskCurtainedNames(toast.text, hidden, HIDDEN_WATCH)}`}
                  onClick={() => queue.undo(toast.id)}
                >
                  {toast.action.label}
                </button>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>,
    document.body,
  );
}

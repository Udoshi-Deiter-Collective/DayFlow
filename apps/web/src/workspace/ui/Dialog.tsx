import { type JSX, type ReactNode, useId, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly description?: string;
  readonly className?: string;
  /** Off where a slip of the mouse would lose what was typed. */
  readonly closeOnBackdrop?: boolean;
  /** A window that comes back as it was is minimized, not closed. */
  readonly closeAs?: 'close' | 'minimize';
  /** More buttons of the window, before the one that closes it. */
  readonly actions?: ReactNode;
  /** Decorative backdrop layer rendered behind the dialog header content. */
  readonly headBackdrop?: ReactNode;
  readonly children: ReactNode;
}

/**
 * Portal-rendered native `<dialog>` wrapper with accessible labelling,
 * backdrop click dismissal, Escape handling, and automatic focus restoration.
 */
export function Dialog({
  open,
  onClose,
  title,
  description,
  className,
  closeOnBackdrop = true,
  closeAs = 'close',
  actions,
  headBackdrop,
  children,
}: DialogProps): JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  // Focus goes back to whatever had it when the dialog opened (WCAG 2.4.3). This has to live in
  // the open effect's cleanup: the component renders nothing once closed (and most callers unmount
  // it), so a `!open` branch would find no element and never run. A layout effect captures the
  // opener before a child's mount effect moves focus inside. The restore is deferred one task so
  // the dialog has left the DOM, and it yields when something else has already taken focus: the
  // next dialog, or a caller with its own restore (the palette, the widget spread).
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const el = dialogRef.current;
    if (el && !el.open && typeof el.showModal === 'function') {
      el.showModal();
    }
    return () => {
      if (el?.open) el.close();
      window.setTimeout(() => {
        const current = document.activeElement;
        const lost = current === null || current === document.body || !current.isConnected;
        if (lost && opener?.isConnected && opener !== document.body) {
          opener.focus({ preventScroll: true });
        }
      }, 0);
    };
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className={className ? `df-ws-dialog ${className}` : 'df-ws-dialog'}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(ev) => {
        // React also brings the events of a dialog that was opened from inside this one.
        if (ev.target !== ev.currentTarget) return;
        ev.preventDefault();
        onClose();
      }}
      onClose={(ev) => {
        // Some browsers close it in spite of `preventDefault`, for example at a second Escape or
        // Android's back gesture. It stays open for as long as the app says so.
        const el = ev.currentTarget;
        if (ev.target !== el || el.open || !el.isConnected) return;
        el.showModal();
        onClose();
      }}
      onClick={(ev) => {
        if (closeOnBackdrop && ev.target === dialogRef.current) onClose();
      }}
      onKeyDown={(ev) => {
        const isOwn =
          ev.target instanceof Element && ev.target.closest('dialog') === ev.currentTarget;
        // An Escape that something inside has used, such as a menu, is spent.
        if (ev.key === 'Escape' && isOwn && !ev.defaultPrevented) {
          ev.preventDefault();
          onClose();
        }
      }}
    >
      <div className="df-ws-dialog__surface">
        <header
          className={
            headBackdrop ? 'df-ws-dialog__head df-ws-dialog__head--backdrop' : 'df-ws-dialog__head'
          }
        >
          {headBackdrop}
          <div>
            <h2 id={titleId} className="df-ws-dialog__title">
              {title}
            </h2>
            {description ? (
              <p id={descId} className="df-ws-dialog__desc">
                {description}
              </p>
            ) : null}
          </div>
          {actions}
          <button
            type="button"
            className="df-ws-icon-btn"
            aria-label={closeAs === 'minimize' ? 'Minimize' : 'Close dialog'}
            onClick={onClose}
          >
            <Icon name={closeAs === 'minimize' ? 'minus' : 'x'} size={16} />
          </button>
        </header>
        <div className="df-ws-dialog__body">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}

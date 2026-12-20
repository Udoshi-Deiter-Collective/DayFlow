import { type JSX, type ReactNode, useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

export interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly title: string;
  readonly description?: string;
  readonly className?: string;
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
  children,
}: DialogProps): JSX.Element | null {
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;

    if (open) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!el.open && typeof el.showModal === 'function') {
        el.showModal();
      }
    } else if (el.open) {
      el.close();
      previousFocusRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <dialog
      ref={dialogRef}
      className={className ? `df-ws-dialog ${className}` : 'df-ws-dialog'}
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(ev) => {
        ev.preventDefault();
        onClose();
      }}
      onClick={(ev) => {
        if (ev.target === dialogRef.current) onClose();
      }}
      onKeyDown={(ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          onClose();
        }
      }}
    >
      <div className="df-ws-dialog__surface">
        <header className="df-ws-dialog__head">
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
          <button
            type="button"
            className="df-ws-icon-btn"
            aria-label="Close dialog"
            onClick={onClose}
          >
            <Icon name="x" size={16} />
          </button>
        </header>
        <div className="df-ws-dialog__body">{children}</div>
      </div>
    </dialog>,
    document.body,
  );
}

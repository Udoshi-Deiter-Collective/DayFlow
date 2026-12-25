import {
  type FocusEvent,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

export interface PopoverProps {
  readonly open: boolean;
  readonly onClose: (restoreFocus?: boolean) => void;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly id?: string;
  readonly align?: 'start' | 'end';
  readonly offset?: number;
  readonly className?: string;
  readonly role?: 'menu' | 'dialog';
  readonly ariaLabel?: string;
  readonly children: ReactNode;
}

interface Position {
  readonly top: number;
  readonly left: number;
}

/**
 * Portal-rendered popover (`createPortal(..., document.body)`) anchored to a trigger element.
 * Rendering into `document.body` eliminates Chromium's nested `backdrop-filter` transparency bug
 * while providing outside-click dismiss, Escape focus return, and Arrow/Home/End menu navigation.
 */
export function Popover({
  open,
  onClose,
  anchorRef,
  id,
  align = 'end',
  offset = 10,
  className,
  role = 'menu',
  ariaLabel,
  children,
}: PopoverProps): JSX.Element | null {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState<Position>({ top: 0, left: 0 });

  useLayoutEffect(() => {
    if (!open || typeof window === 'undefined') return;

    const updatePosition = (): void => {
      const anchor = anchorRef.current;
      const panel = panelRef.current;
      if (!anchor || !panel) return;
      const rect = anchor.getBoundingClientRect();
      const panelWidth = panel.offsetWidth || 248;
      const rawLeft = align === 'end' ? rect.right - panelWidth : rect.left;
      const clampedLeft = Math.max(12, Math.min(window.innerWidth - panelWidth - 12, rawLeft));
      // Near the lower edge it moves up, so that every entry can be reached.
      const lowest = window.innerHeight - panel.offsetHeight - 12;
      setPos({ top: Math.max(12, Math.min(lowest, rect.bottom + offset)), left: clampedLeft });
    };

    updatePosition();
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, anchorRef, align, offset]);

  useEffect(() => {
    if (!open || typeof document === 'undefined') return;

    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
      onClose(false);
    };

    // Escape belongs to the open popover first, wherever focus is. Its first item takes focus a
    // frame after opening; an Escape in that frame would otherwise reach a surrounding dialog (the
    // widget spread) and close it. Caught on the window in the capture phase, it closes only this
    // popover and is spent for everything under it (the approach WhyPopover takes).
    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    };

    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onClose, anchorRef]);

  if (!open || typeof document === 'undefined') return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], [role="menuitem"]',
      ) ?? [],
    );
    if (items.length === 0) return;

    const currentIndex = items.indexOf(document.activeElement as HTMLElement);
    if (event.key === 'Escape') {
      // Close only this popover: a dialog around its anchor (the widget spread) stays open.
      event.preventDefault();
      event.stopPropagation();
      onClose(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(currentIndex + 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    } else if (event.key === 'Tab' && role === 'menu') {
      onClose(false);
    }
    // A dialog popover holds controls the user tabs through and types into: its keys stay inside
    // it, so the workspace's single-key shortcuts (T, P, /, J/K…) never fire behind it.
    if (role === 'dialog') event.stopPropagation();
  };

  // Focus moving to something outside the panel and its anchor closes a dialog popover (Tab past
  // its last control, or a shortcut that opened a modal); a menu already closes on Tab.
  const handleBlur = (event: FocusEvent<HTMLDivElement>): void => {
    const next = event.relatedTarget;
    if (!(next instanceof Node)) return;
    if (panelRef.current?.contains(next) || anchorRef.current?.contains(next)) return;
    onClose(false);
  };

  const panelClass = className ? `df-ws-popover ${className}` : 'df-ws-popover';
  const style = { top: pos.top, left: pos.left };

  const content =
    role === 'dialog' ? (
      <div
        ref={panelRef}
        id={id}
        role="dialog"
        aria-label={ariaLabel}
        className={panelClass}
        style={style}
        onKeyDown={handleKeyDown}
        onBlur={handleBlur}
      >
        {children}
      </div>
    ) : (
      <div
        ref={panelRef}
        id={id}
        role="menu"
        aria-label={ariaLabel}
        className={panelClass}
        style={style}
        onKeyDown={handleKeyDown}
      >
        {children}
      </div>
    );

  // Inside a modal <dialog> everything outside it is inert, so the panel joins the anchor's dialog
  // (it is position: fixed, and the dialog sets no transform, so its placement is unchanged).
  const host = anchorRef.current?.closest('dialog') ?? document.body;
  return createPortal(content, host);
}

import { type JSX, type ReactNode, useEffect, useRef, useState } from 'react';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { Popover } from '../ui/Popover';

export interface MenuEntry {
  readonly label: string;
  /** Null: opens `next` in the same place. */
  readonly onSelect: (() => void) | null;
  readonly next?: readonly MenuEntry[];
  /** A line above it. */
  readonly isApart?: boolean;
}

const NARROW = '(max-width: 480px)';

/**
 * A "…" button with its menu. On a narrow screen the menu is a dialog at full width. Closing gives
 * the focus back to `returnTo`, or else to the button.
 */
export function ActionMenu({
  name,
  title,
  entries,
  returnTo,
  tabIndex = 0,
}: {
  /** Of the button. */
  readonly name: string;
  /** Above the entries on a narrow screen. */
  readonly title: ReactNode;
  readonly entries: readonly MenuEntry[];
  readonly returnTo?: () => HTMLElement | null;
  readonly tabIndex?: 0 | -1;
}): JSX.Element | null {
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<readonly MenuEntry[] | null>(null);
  const isOpen = shown !== null;

  useEffect(() => {
    if (shown === null) return;
    // The panel is placed first.
    const frame = requestAnimationFrame(() => list.current?.querySelector('button')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  if (entries.length === 0) return null;
  const close = (givesFocusBack = true): void => {
    setShown(null);
    if (givesFocusBack) (returnTo?.() ?? button.current)?.focus({ preventScroll: true });
  };
  const choose = ({ onSelect, next }: MenuEntry): void => {
    if (onSelect === null) {
      setShown(next ?? null);
      return;
    }
    // First, so that a dialog that opens now gives the focus back to the right place.
    close();
    onSelect();
  };
  const isNarrow = isOpen && window.matchMedia(NARROW).matches;
  const items = (
    <div ref={list} className="df-msg-menu">
      {(shown ?? []).map((entry) => (
        <button
          key={entry.label}
          type="button"
          role={isNarrow ? undefined : 'menuitem'}
          className={entry.isApart ? 'df-ws-menu-item df-msg-menu__item--apart' : 'df-ws-menu-item'}
          onClick={() => choose(entry)}
        >
          {entry.label}
        </button>
      ))}
    </div>
  );
  return (
    <>
      <button
        ref={button}
        type="button"
        className="df-msg-more"
        aria-label={name}
        aria-haspopup="menu"
        aria-expanded={isOpen}
        tabIndex={tabIndex}
        onClick={() => (isOpen ? close() : setShown(entries))}
      >
        <Icon name="ellipsis" size={16} />
      </button>
      {isNarrow ? (
        <Dialog open onClose={close} title="Actions" className="df-msg-dialog">
          <p className="df-msg-menu__title">{title}</p>
          {items}
        </Dialog>
      ) : (
        <Popover open={isOpen} onClose={close} anchorRef={button} ariaLabel={name}>
          {items}
        </Popover>
      )}
    </>
  );
}

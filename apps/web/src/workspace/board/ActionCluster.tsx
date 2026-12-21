/**
 * The card action cluster (D-12, BOARD-05): pin · snooze · why · ⋯ (mute 24 h, shelve, private, and
 * the per-card source faucet). Calm at rest: on a grid tile it is revealed by hover or keyboard
 * focus inside the tile (board.css); in the spread (05-21) it is always visible. "Why?" (05-22,
 * BOARD-03, D-14) opens the Why popover anchored to the button, with the spread's Why content.
 *
 * Every control runs a registry action through `dispatch` with an explicit `targetId` and carries a
 * literal `data-action` (D-18, the BOARD-07 gate). The handlers write the ledger and offer the 30 s
 * reasoned undo (05-14), and refuse Watch-field actions on Hub signals with a toast; a Hub tile
 * therefore only offers Why and Mute.
 *
 * Keyboard: the cluster is one `role="toolbar"` tab stop with a roving tabindex (Arrow keys, Home,
 * End). The ⋯ button opens a `role="menu"` popover (Arrow keys inside, Escape returns focus).
 */

import type { ActionId } from '@dayflow/ui';
import {
  type JSX,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { Icon } from '../ui/Icon';
import { Popover } from '../ui/Popover';
import { useWhyPopoverTarget, whyPopoverStore } from '../why/whyOverlayStore';

export interface ActionClusterProps {
  readonly watchId: string;
  readonly watchName: string;
  readonly pinned: boolean;
  readonly snoozed: boolean;
  readonly isPrivate: boolean;
  readonly variant: 'tile' | 'spread';
  /** A promoted Hub signal: it can be muted, never pinned, snoozed, shelved or marked private. */
  readonly hub?: boolean;
  /** The Watch's desk faucet: true closed, false open, null/absent when it has no desk source. */
  readonly sourceClosed?: boolean | null;
}

const ITEM_SELECTOR = '[data-cluster-item]';

export function ActionCluster({
  watchId,
  watchName,
  pinned,
  snoozed,
  isPrivate,
  variant,
  hub = false,
  sourceClosed = null,
}: ActionClusterProps): JSX.Element {
  const dispatch = useDispatch();
  const menuId = useId();
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLButtonElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [active, setActive] = useState(0);
  const whyOpen = useWhyPopoverTarget() === watchId;

  const run = useCallback(
    (id: ActionId): void => {
      dispatch(id, { targetId: watchId, source: 'button' });
    },
    [dispatch, watchId],
  );

  const closeMenu = useCallback((restoreFocus = false): void => {
    setMenuOpen(false);
    if (restoreFocus) moreRef.current?.focus({ preventScroll: true });
  }, []);

  const runFromMenu = (id: ActionId): void => {
    closeMenu(true);
    run(id);
  };

  // The first menu item takes focus when the menu opens (WAI-ARIA menu button pattern).
  useEffect(() => {
    if (!menuOpen) return;
    const frame = requestAnimationFrame(() => {
      const panel = document.getElementById(menuId);
      panel?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [menuOpen, menuId]);

  const items = (): HTMLElement[] =>
    Array.from(toolbarRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);

  const onToolbarKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const list = items();
    if (list.length === 0) return;
    const current = list.indexOf(document.activeElement as HTMLElement);
    if (current < 0) return;
    let next = current;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (current + 1) % list.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      next = (current - 1 + list.length) % list.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = list.length - 1;
    else return;
    event.preventDefault();
    // Arrow keys stay inside the toolbar: J/K and the tile never see them.
    event.stopPropagation();
    setActive(next);
    list[next]?.focus();
  };

  // pin · snooze · why · ⋯, or why · ⋯ on a Hub tile.
  const count = hub ? 2 : 4;
  const whyIndex = hub ? 0 : 2;
  const roving = (index: number): 0 | -1 => (Math.min(active, count - 1) === index ? 0 : -1);
  const onItemFocus = (index: number) => (): void => setActive(index);

  return (
    <div
      ref={toolbarRef}
      role="toolbar"
      aria-label={`Actions for ${watchName}`}
      className={`df-cluster df-cluster--${variant}`}
      data-open={menuOpen || whyOpen ? 'true' : undefined}
      onKeyDown={onToolbarKeyDown}
    >
      {hub ? null : (
        <>
          <button
            type="button"
            className="df-cluster__btn"
            data-cluster-item=""
            data-action="widget:pin"
            aria-label={pinned ? `Unpin ${watchName}` : `Pin ${watchName}`}
            title={pinned ? 'Unpin' : 'Pin to the top'}
            tabIndex={roving(0)}
            onFocus={onItemFocus(0)}
            onClick={() => run('widget:pin')}
          >
            <Icon name={pinned ? 'check' : 'arrow-up-right'} size={16} />
          </button>
          {snoozed ? (
            <button
              type="button"
              className="df-cluster__btn"
              data-cluster-item=""
              data-action="widget:unsnooze"
              aria-label={`Wake ${watchName}`}
              title="Wake"
              tabIndex={roving(1)}
              onFocus={onItemFocus(1)}
              onClick={() => run('widget:unsnooze')}
            >
              <Icon name="sun" size={16} />
            </button>
          ) : (
            <button
              type="button"
              className="df-cluster__btn"
              data-cluster-item=""
              data-action="widget:snooze"
              aria-label={`Snooze ${watchName} for 4 hours`}
              title="Snooze for 4 hours"
              tabIndex={roving(1)}
              onFocus={onItemFocus(1)}
              onClick={() => run('widget:snooze')}
            >
              <Icon name="clock-3" size={16} />
            </button>
          )}
        </>
      )}
      <button
        type="button"
        className="df-cluster__btn"
        data-cluster-item=""
        data-action="why:explain"
        data-why-for={watchId}
        aria-label={`Why is ${watchName} here?`}
        title="Why is this here?"
        aria-haspopup="dialog"
        aria-expanded={whyOpen}
        tabIndex={roving(whyIndex)}
        onFocus={onItemFocus(whyIndex)}
        // A second press closes it (the popover ignores presses on its own anchor).
        onClick={() => (whyOpen ? whyPopoverStore.close() : run('why:explain'))}
      >
        <Icon name="circle-help" size={16} />
      </button>
      <button
        ref={moreRef}
        type="button"
        className="df-cluster__btn"
        data-cluster-item=""
        aria-label={`More actions for ${watchName}`}
        title="More"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? menuId : undefined}
        tabIndex={roving(count - 1)}
        onFocus={onItemFocus(count - 1)}
        onClick={() => setMenuOpen((open) => !open)}
      >
        <Icon name="ellipsis" size={16} />
      </button>

      <Popover
        id={menuId}
        open={menuOpen}
        onClose={closeMenu}
        anchorRef={moreRef}
        ariaLabel={`More actions for ${watchName}`}
        className="df-cluster-menu"
      >
        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="topic:mute24h"
          onClick={() => runFromMenu('topic:mute24h')}
        >
          <Icon name="bell-off" size={16} />
          <span>Mute for 24 hours</span>
        </button>
        {hub ? null : (
          <>
            <button
              type="button"
              role="menuitem"
              className="df-ws-menu-item"
              data-action="widget:shelve"
              onClick={() => runFromMenu('widget:shelve')}
            >
              <Icon name="archive" size={16} />
              <span>Shelve</span>
            </button>
            {isPrivate ? (
              <button
                type="button"
                role="menuitem"
                className="df-ws-menu-item"
                data-action="widget:unprivate"
                onClick={() => runFromMenu('widget:unprivate')}
              >
                <Icon name="eye" size={16} />
                <span>Unmark private</span>
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                className="df-ws-menu-item"
                data-action="widget:private"
                onClick={() => runFromMenu('widget:private')}
              >
                <Icon name="eye-off" size={16} />
                <span>Mark private</span>
              </button>
            )}
            {sourceClosed === null ? null : (
              <button
                type="button"
                role="menuitem"
                className="df-ws-menu-item"
                data-action="tune:faucet-toggle"
                onClick={() => runFromMenu('tune:faucet-toggle')}
              >
                <Icon name={sourceClosed ? 'play' : 'pause'} size={16} />
                <span>{sourceClosed ? 'Open this source' : 'Close this source'}</span>
              </button>
            )}
          </>
        )}
      </Popover>
    </div>
  );
}

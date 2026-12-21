import type { ActionId } from '@dayflow/ui';
import { type JSX, type KeyboardEvent, useCallback, useRef } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import type { AppearanceMode } from '../state/appearanceBridge';
import { Icon } from '../ui/Icon';
import { Popover } from '../ui/Popover';

export interface NavMenuProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly displayName: string;
  readonly hasLiveSession: boolean;
  readonly privacyOn: boolean;
  readonly kioskMode: boolean;
  readonly appearance: AppearanceMode;
  readonly onHub?: () => void;
}

/**
 * Consolidated workspace dropdown menu rendered via portal `Popover`.
 * Houses the decluttered quick tools (Search, Glance assistant, Privacy curtain, Kiosk mode)
 * alongside workspace navigation and account actions. Every item dispatches its registry action
 * (D-18) and names it in `data-action`.
 */
export function NavMenu({
  open,
  onOpenChange,
  displayName,
  hasLiveSession,
  privacyOn,
  kioskMode,
  appearance,
  onHub,
}: NavMenuProps): JSX.Element {
  const dispatch = useDispatch();
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const initial = displayName ? displayName.trim().charAt(0).toUpperCase() : '';
  const triggerLabel = displayName ? `${displayName} menu` : 'Menu';
  const statusText = hasLiveSession
    ? `Signed in as ${displayName || 'you'}`
    : displayName
      ? `${displayName} · stored in this browser`
      : 'Guest · stored in this browser';

  const close = useCallback(
    (restoreFocus = false): void => {
      onOpenChange(false);
      if (restoreFocus) {
        triggerRef.current?.focus({ preventScroll: true });
      }
    },
    [onOpenChange],
  );

  const runItem = (id: ActionId, restoreFocus = true): void => {
    close(restoreFocus);
    dispatch(id, { source: 'menu' });
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      onOpenChange(true);
      requestAnimationFrame(() => {
        const panel = document.getElementById('df-ws-menu-panel');
        const items = Array.from(panel?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        const target = event.key === 'ArrowDown' ? items[0] : items[items.length - 1];
        target?.focus({ preventScroll: true });
      });
    }
  };

  return (
    <>
      <button
        ref={triggerRef}
        id="df-ws-menu-trigger"
        type="button"
        className="df-ws-menu-trigger"
        aria-label={triggerLabel}
        aria-expanded={open}
        aria-controls="df-ws-menu-panel"
        onClick={() => onOpenChange(!open)}
        onKeyDown={handleTriggerKeyDown}
      >
        {initial ? (
          <span className="df-ws-avatar" aria-hidden="true">
            {initial}
          </span>
        ) : (
          <Icon name="layers" size={16} />
        )}
        <span className="df-ws-menu-label">{displayName || 'Menu'}</span>
        <span className="df-ws-chevron" aria-hidden="true">
          <Icon name="chevron-right" size={15} />
        </span>
      </button>

      <Popover
        id="df-ws-menu-panel"
        open={open}
        onClose={close}
        anchorRef={triggerRef}
        ariaLabel="Workspace menu"
      >
        <p className="df-ws-menu-status">{statusText}</p>

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="catalog:open"
          onClick={() => runItem('catalog:open')}
        >
          <Icon name="compass" size={16} />
          <span>Interests</span>
        </button>

        {onHub ? (
          <button
            type="button"
            role="menuitem"
            className="df-ws-menu-item"
            onClick={() => {
              close(false);
              onHub();
            }}
          >
            <Icon name="layers" size={16} />
            <span>Business &amp; School Hub</span>
          </button>
        ) : null}

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="view:saved"
          onClick={() => runItem('view:saved', false)}
        >
          <Icon name="bookmark" size={16} />
          <span>Saved</span>
        </button>

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="search:open"
          onClick={() => runItem('search:open')}
        >
          <Icon name="search" size={16} />
          <span>Search</span>
        </button>

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="glance:toggle"
          onClick={() => runItem('glance:toggle')}
        >
          <Icon name="sparkles" size={16} />
          <span>Glance assistant</span>
        </button>

        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={privacyOn}
          className={privacyOn ? 'df-ws-menu-item df-ws-menu-item--active' : 'df-ws-menu-item'}
          data-action="privacy:curtain"
          onClick={() => runItem('privacy:curtain')}
        >
          <Icon name={privacyOn ? 'eye-off' : 'eye'} size={16} />
          <span>{privacyOn ? 'Privacy curtain: On' : 'Privacy curtain: Off'}</span>
        </button>

        <button
          type="button"
          role="menuitem"
          className={kioskMode ? 'df-ws-menu-item df-ws-menu-item--active' : 'df-ws-menu-item'}
          data-action="kiosk:toggle"
          onClick={() => runItem('kiosk:toggle', false)}
        >
          <Icon name={kioskMode ? 'minimize-2' : 'maximize-2'} size={16} />
          <span>{kioskMode ? 'Exit kiosk' : 'Kiosk mode'}</span>
        </button>

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="tune:open"
          onClick={() => runItem('tune:open')}
        >
          <Icon name="sliders-horizontal" size={16} />
          <span>Tune board</span>
        </button>

        <hr className="df-ws-menu-sep" />

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="account:open"
          onClick={() => runItem('account:open')}
        >
          <Icon name="shield-check" size={16} />
          <span>Account &amp; devices</span>
        </button>

        <button
          type="button"
          role="menuitem"
          className="df-ws-menu-item"
          data-action="appearance:toggle"
          onClick={() => runItem('appearance:toggle')}
        >
          <Icon name={appearance === 'dark' ? 'sun' : 'moon'} size={16} />
          <span>Switch to {appearance === 'dark' ? 'light' : 'dark'} mode</span>
        </button>

        {hasLiveSession ? (
          <button
            type="button"
            role="menuitem"
            className="df-ws-menu-item"
            data-action="auth:sign-out"
            onClick={() => runItem('auth:sign-out', false)}
          >
            <Icon name="arrow-left" size={16} />
            <span>Sign out</span>
          </button>
        ) : (
          <button
            type="button"
            role="menuitem"
            className="df-ws-menu-item"
            data-action="auth:sign-in"
            onClick={() => runItem('auth:sign-in', false)}
          >
            <Icon name="user" size={16} />
            <span>Sign in</span>
          </button>
        )}

        <hr className="df-ws-menu-sep" />

        <a className="df-ws-menu-item" role="menuitem" href="/alpha/index.html#overview">
          <Icon name="arrow-up-right" size={16} />
          <span>Open current Alpha board</span>
        </a>
      </Popover>
    </>
  );
}

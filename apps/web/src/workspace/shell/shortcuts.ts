import { useEffect } from 'react';
import type { WorkspaceRoute } from '../router';

export type WorkspaceShortcutAction =
  | 'close-menu'
  | 'close-dialog'
  | 'exit-kiosk'
  | 'exit-orbit'
  | 'open-tune'
  | 'quick-tune'
  | 'toggle-privacy'
  | 'toggle-glance'
  | 'open-search'
  | 'open-palette'
  | 'focus-next'
  | 'focus-prev'
  | 'snooze'
  | 'shelve'
  | 'mute'
  | 'undo'
  | 'why-hold'
  | 'why-release'
  | 'why-latch'
  | 'why-close';

/** Which edge of the key: the Why overlay's `?` hold needs the keyup too (DF-042). */
export type ShortcutPhase = 'down' | 'up';

export interface ShortcutContext {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  /** Shift+T opens the quick tune popover; T alone opens the Tune board (05-26). */
  readonly shiftKey?: boolean;
  readonly isEditableTarget: boolean;
  readonly menuOpen: boolean;
  readonly dialogOpen: boolean;
  readonly kioskMode: boolean;
  readonly route: WorkspaceRoute;
  /** WCAG 2.1.4: false turns off every single-character shortcut (⌘K and Escape still work). */
  readonly singleKeyEnabled: boolean;
  /** The board-wide Why overlay is open (held or latched): Escape closes it after dialogs. */
  readonly whyOpen?: boolean;
  /** Keydown (default) or keyup. Only `?` (and the `/` under it) means anything on keyup. */
  readonly phase?: ShortcutPhase;
}

/** Single-character shortcuts. Each runs a registry action through the dispatcher (D-18, D-19). */
const SINGLE_KEYS: Readonly<Record<string, WorkspaceShortcutAction>> = {
  t: 'open-tune',
  p: 'toggle-privacy',
  g: 'toggle-glance',
  '/': 'open-search',
  j: 'focus-next',
  k: 'focus-prev',
  s: 'snooze',
  x: 'shelve',
  m: 'mute',
  z: 'undo',
  // BOARD-04 / DF-042: hold `?` for the board-wide Why overlay, `W` latches it.
  '?': 'why-hold',
  w: 'why-latch',
};

/** Board-only single keys (Overview / Orbit): suppressed on Hub so off-screen watches aren't triaged. */
const BOARD_ONLY_KEYS: ReadonlySet<string> = new Set(['j', 'k', 's', 'x', 'm', 'z', '?', 'w']);

/** Keys whose keyup lets go of a held `?`: '/' too, when Shift is released first. */
const WHY_RELEASE_KEYS: ReadonlySet<string> = new Set(['?', '/']);

/**
 * Pure shortcut resolver preserving Alpha's exact layered Escape and hotkey priority:
 * Escape: Menu → Dialog → Why overlay → Kiosk → Fullscreen Orbit → Overview.
 * ⌘K / Ctrl+K opens the command palette whenever no dialog is open, including from a text field.
 * Single keys (when enabled, not editing text, no modifier and no dialog open): T (Tune),
 * Shift+T (quick tune popover),
 * P (Privacy), G (Glance), / (Search), and the D-19 triage keys J/K (focus next/previous in
 * salience order), S (snooze), X (shelve), M (mute 24 h), Z (undo), and the Why overlay: `?`
 * held (keydown opens, keyup closes) and W (latch).
 * Keyup resolves only the `?` release, and always (whatever the gates say), so a held overlay can
 * never stick open; release is a no-op unless the overlay is held.
 */
export function resolveWorkspaceShortcut(ctx: ShortcutContext): WorkspaceShortcutAction | null {
  if (ctx.phase === 'up') {
    return WHY_RELEASE_KEYS.has(ctx.key) ? 'why-release' : null;
  }
  if (ctx.key === 'Escape') {
    if (ctx.menuOpen) return 'close-menu';
    if (ctx.dialogOpen) return 'close-dialog';
    if (ctx.whyOpen === true) return 'why-close';
    if (ctx.kioskMode) return 'exit-kiosk';
    if (ctx.route === 'orbit') return 'exit-orbit';
    return null;
  }

  const lower = ctx.key.toLowerCase();
  // Before the modifier bail-out: the one chord the workspace owns.
  if (lower === 'k' && (ctx.metaKey || ctx.ctrlKey) && !ctx.altKey) {
    return ctx.dialogOpen ? null : 'open-palette';
  }

  if (ctx.dialogOpen || ctx.isEditableTarget || ctx.altKey || ctx.ctrlKey || ctx.metaKey) {
    return null;
  }
  // In a chat, a letter that opens something would be a slip.
  if (!ctx.singleKeyEnabled || ctx.route === 'messages') return null;
  // Shift+T is still a character key (WCAG 2.1.4), so the single-key switch governs it too. It
  // wins over T: the L0 popover is the lighter surface; Caps Lock alone still opens the board.
  if (lower === 't' && ctx.shiftKey === true) return 'quick-tune';
  if (ctx.route === 'hub' && BOARD_ONLY_KEYS.has(lower)) return null;
  return Object.hasOwn(SINGLE_KEYS, lower) ? (SINGLE_KEYS[lower] ?? null) : null;
}

/** Apple platforms show ⌘K; everyone else sees Ctrl K. */
export function isApplePlatform(): boolean {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

export interface WorkspaceShortcutsConfig {
  readonly enabled: boolean;
  readonly menuOpen: boolean;
  readonly dialogOpen: boolean;
  readonly kioskMode: boolean;
  readonly route: WorkspaceRoute;
  readonly singleKeyEnabled: boolean;
  /** The Why overlay is open (Escape layering). */
  readonly whyOpen?: boolean;
  readonly onAction: (action: WorkspaceShortcutAction) => void;
}

export function useWorkspaceShortcuts(config: WorkspaceShortcutsConfig): void {
  const {
    enabled,
    menuOpen,
    dialogOpen,
    kioskMode,
    route,
    singleKeyEnabled,
    whyOpen = false,
    onAction,
  } = config;

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      // An Escape a dialog or popover already handled (it calls preventDefault) is spent: without
      // this, closing the spread on /orbit would also leave the fullscreen Orbit, because React
      // re-subscribes this listener with `dialogOpen: false` before the event reaches document.
      if (event.key === 'Escape' && event.defaultPrevented) return;
      const action = resolveWorkspaceShortcut(contextFor(event, 'down'));
      if (!action) return;
      event.preventDefault();
      onAction(action);
    };
    // One keyup listener for the held `?` (T-05-22-03: one pair, removed on unmount).
    const onKeyUp = (event: KeyboardEvent): void => {
      if (resolveWorkspaceShortcut(contextFor(event, 'up')) === 'why-release') {
        onAction('why-release');
      }
    };
    // Letting go of `?` in another window never reaches this document: a blur releases it too.
    const onBlur = (): void => onAction('why-release');
    const contextFor = (event: KeyboardEvent, phase: ShortcutPhase): ShortcutContext => ({
      key: event.key,
      altKey: event.altKey,
      ctrlKey: event.ctrlKey,
      metaKey: event.metaKey,
      shiftKey: event.shiftKey,
      isEditableTarget: isEditableElement(event.target),
      menuOpen,
      dialogOpen,
      kioskMode,
      route,
      singleKeyEnabled,
      whyOpen,
      phase,
    });

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [enabled, menuOpen, dialogOpen, kioskMode, route, singleKeyEnabled, whyOpen, onAction]);
}

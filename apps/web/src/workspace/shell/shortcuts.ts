import { useEffect } from 'react';
import type { WorkspaceRoute } from '../router';

export type WorkspaceShortcutAction =
  | 'close-menu'
  | 'close-dialog'
  | 'exit-kiosk'
  | 'exit-orbit'
  | 'open-tune'
  | 'toggle-privacy'
  | 'toggle-glance'
  | 'open-search'
  | 'open-palette'
  | 'focus-next'
  | 'focus-prev'
  | 'snooze'
  | 'shelve'
  | 'mute'
  | 'undo';

export interface ShortcutContext {
  readonly key: string;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly isEditableTarget: boolean;
  readonly menuOpen: boolean;
  readonly dialogOpen: boolean;
  readonly kioskMode: boolean;
  readonly route: WorkspaceRoute;
  /** WCAG 2.1.4: false turns off every single-character shortcut (⌘K and Escape still work). */
  readonly singleKeyEnabled: boolean;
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
};

/**
 * Pure shortcut resolver preserving Alpha's exact layered Escape and hotkey priority:
 * Escape: Menu → Dialog → Kiosk → Fullscreen Orbit → Overview.
 * ⌘K / Ctrl+K opens the command palette whenever no dialog is open, including from a text field.
 * Single keys (when enabled, not editing text, no modifier and no dialog open): T (Tune),
 * P (Privacy), G (Glance), / (Search), and the D-19 triage keys J/K (focus next/previous in
 * salience order), S (snooze), X (shelve), M (mute 24 h), Z (undo).
 */
export function resolveWorkspaceShortcut(ctx: ShortcutContext): WorkspaceShortcutAction | null {
  if (ctx.key === 'Escape') {
    if (ctx.menuOpen) return 'close-menu';
    if (ctx.dialogOpen) return 'close-dialog';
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
  if (!ctx.singleKeyEnabled) return null;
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
  readonly onAction: (action: WorkspaceShortcutAction) => void;
}

export function useWorkspaceShortcuts(config: WorkspaceShortcutsConfig): void {
  const { enabled, menuOpen, dialogOpen, kioskMode, route, singleKeyEnabled, onAction } = config;

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
      // An Escape a dialog or popover already handled (it calls preventDefault) is spent: without
      // this, closing the spread on /orbit would also leave the fullscreen Orbit, because React
      // re-subscribes this listener with `dialogOpen: false` before the event reaches document.
      if (event.key === 'Escape' && event.defaultPrevented) return;
      const action = resolveWorkspaceShortcut({
        key: event.key,
        altKey: event.altKey,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        isEditableTarget: isEditableElement(event.target),
        menuOpen,
        dialogOpen,
        kioskMode,
        route,
        singleKeyEnabled,
      });
      if (!action) return;
      event.preventDefault();
      onAction(action);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled, menuOpen, dialogOpen, kioskMode, route, singleKeyEnabled, onAction]);
}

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
  | 'open-search';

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
}

/**
 * Pure shortcut resolver preserving Alpha's exact layered Escape and hotkey priority:
 * Escape: Menu → Dialog → Kiosk → Fullscreen Orbit → Overview.
 * Hotkeys (when not editing text and no dialog is open): T (Tune), P (Privacy), G (Glance), / (Search).
 */
export function resolveWorkspaceShortcut(ctx: ShortcutContext): WorkspaceShortcutAction | null {
  if (ctx.key === 'Escape') {
    if (ctx.menuOpen) return 'close-menu';
    if (ctx.dialogOpen) return 'close-dialog';
    if (ctx.kioskMode) return 'exit-kiosk';
    if (ctx.route === 'orbit') return 'exit-orbit';
    return null;
  }

  if (ctx.dialogOpen || ctx.isEditableTarget || ctx.altKey || ctx.ctrlKey || ctx.metaKey) {
    return null;
  }

  const lower = ctx.key.toLowerCase();
  if (lower === 't') return 'open-tune';
  if (lower === 'p') return 'toggle-privacy';
  if (lower === 'g') return 'toggle-glance';
  if (ctx.key === '/') return 'open-search';
  return null;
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
  readonly onAction: (action: WorkspaceShortcutAction) => void;
}

export function useWorkspaceShortcuts(config: WorkspaceShortcutsConfig): void {
  const { enabled, menuOpen, dialogOpen, kioskMode, route, onAction } = config;

  useEffect(() => {
    if (!enabled || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent): void => {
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
      });
      if (!action) return;
      event.preventDefault();
      onAction(action);
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [enabled, menuOpen, dialogOpen, kioskMode, route, onAction]);
}

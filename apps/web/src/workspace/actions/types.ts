/**
 * Workspace action pipeline types (D-18, BOARD-07). Every discrete user action, whether it comes
 * from a button, a menu, a shortcut, Glance or the ⌘K palette, runs one handler keyed by a
 * registry id from `@dayflow/ui`.
 */

import type { WorkspaceRoute } from '../router';

/** Where an action was invoked from. Handlers behave the same; the source is for telemetry/tests. */
export type ActionSource = 'button' | 'shortcut' | 'palette' | 'glance' | 'menu';

export interface ActionContext {
  /** The Watch the action applies to. For `needsTarget` actions the dispatcher fills it in. */
  readonly targetId?: string;
  readonly source: ActionSource;
}

export type ActionHandler = (ctx: ActionContext) => void;

/** What a caller passes to `dispatch`: the source, and a target when it has one. */
export type DispatchContext = Partial<ActionContext> & { readonly source: ActionSource };

/** The views a nav action can open. */
export type NavView = Extract<WorkspaceRoute, 'overview' | 'orbit' | 'watches' | 'saved'>;

/**
 * Shell commands only `WorkspaceApp` can perform: it owns the dialog, view and kiosk state. Board
 * state changes are not here; handlers read those from `useBoard()`.
 */
export interface WorkspaceUiCommands {
  openTune(): void;
  openSearch(): void;
  openCatalog(): void;
  openScenarios(): void;
  openBrief(): void;
  openLocation(): void;
  openAccount(): void;
  toggleGlance(): void;
  toggleKiosk(): void;
  navigate(view: NavView): void;
  toggleAppearance(): void;
  signIn(): void;
  signOut(): void;
  /** The import field lives in Tune; a code cannot be passed through an action. */
  importTuneCode(): void;
  /** Open the ⌘K command palette (05-17). */
  openPalette(): void;
  /** Open the widget spread for one Watch (05-21, D-13); focus returns to the opener on close. */
  openSpread(watchId: string): void;
}

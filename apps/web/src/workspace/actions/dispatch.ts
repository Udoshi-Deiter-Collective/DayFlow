/**
 * The workspace dispatcher (D-18, BOARD-07): one entry point for every discrete user action. Pure,
 * no React: `ActionDispatchProvider` feeds it the merged handler map and its two dependencies.
 *
 * - `needsTarget` actions without a `targetId` fall back to the focused Watch; with neither they
 *   are a no-op.
 * - `dispatchUnknown` narrows untrusted strings (DOM attributes, Glance tool output) through
 *   `isActionId`, so only registered actions run, through the same handlers as a click (T-05-16-01).
 * - A handler that throws never reaches React: the error is reported through `onError`
 *   (T-05-16-03). The actions themselves write the board ledger (05-14).
 */

import { type ActionId, ALL_ACTIONS, actionById, isActionId } from '@dayflow/ui';
import type { ActionContext, ActionHandler, DispatchContext } from './types';

export interface DispatcherDeps {
  /** The Watch a target-needing action applies to when the caller names none. */
  focusedId(): string | null;
  onError(message: string): void;
}

export interface Dispatcher {
  dispatch(id: ActionId, ctx: DispatchContext): boolean;
  dispatchUnknown(id: string, ctx: DispatchContext): boolean;
}

/** Registry ids without a handler. Always empty when the map type-checks; a runtime mirror. */
export const missingHandlers = (handlers: Partial<Record<ActionId, ActionHandler>>): ActionId[] =>
  ALL_ACTIONS.map((a) => a.id).filter((id) => typeof handlers[id] !== 'function');

export const createDispatcher = (
  handlers: Record<ActionId, ActionHandler>,
  deps: DispatcherDeps,
): Dispatcher => {
  const dispatch = (id: ActionId, ctx: DispatchContext): boolean => {
    if (!isActionId(id)) return false;
    const action = actionById(id);
    const targetId = ctx.targetId ?? (action.needsTarget ? deps.focusedId() : null) ?? undefined;
    if (action.needsTarget && targetId === undefined) return false;

    const handler = handlers[id];
    if (typeof handler !== 'function') {
      deps.onError(`${action.label}: not available`);
      return false;
    }
    const resolved: ActionContext =
      targetId === undefined ? { source: ctx.source } : { source: ctx.source, targetId };
    try {
      handler(resolved);
      return true;
    } catch {
      // The message names the action only; internal error text never reaches the UI.
      deps.onError(`${action.label} did not complete`);
      return false;
    }
  };

  return {
    dispatch,
    dispatchUnknown: (id, ctx) => (isActionId(id) ? dispatch(id, ctx) : false),
  };
};

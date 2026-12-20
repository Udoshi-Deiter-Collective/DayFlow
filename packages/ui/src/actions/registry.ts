/**
 * The action registry: single source of truth for every user action (D-18, BOARD-07).
 *
 * The ⌘K palette lists `ALL_ACTIONS`; the workspace dispatcher's handler map is checked against
 * `ActionId` by tsc; `scripts/check-orphaned-actions.mjs` fails CI on any control that acts
 * without an entry here. Each group lives in its own file under `groups/` so parallel plans never
 * edit the same file; this module only composes them.
 *
 * Deliberate deviations from PRD §9.7 keyboard map (research Pitfall 10):
 * - `P` toggles the Privacy Curtain (TUNE-04 / D-19), not Pin. Pin has no single key; it stays in
 *   the Watch action cluster and in ⌘K.
 * - `G` toggles Glance (the 5.1 workspace binding), not the PRD's `G` then B/W/A go-to chord.
 */

import { BOARD_ACTIONS } from './groups/board.js';
import { NAV_ACTIONS } from './groups/nav.js';
import { PALETTE_ACTIONS } from './groups/palette.js';
import { PRIVACY_ACTIONS } from './groups/privacy.js';
import { STAGE_ACTIONS } from './groups/stage.js';
import { TUNE_ACTIONS } from './groups/tune.js';
import { WHY_ACTIONS } from './groups/why.js';
import { WIDGET_ACTIONS } from './groups/widget.js';
import type { ActionDescriptor, ActionGroup } from './types.js';

export const ALL_ACTIONS = [
  ...NAV_ACTIONS,
  ...WIDGET_ACTIONS,
  ...BOARD_ACTIONS,
  ...STAGE_ACTIONS,
  ...PALETTE_ACTIONS,
  ...WHY_ACTIONS,
  ...TUNE_ACTIONS,
  ...PRIVACY_ACTIONS,
] as const;

export type ActionId = (typeof ALL_ACTIONS)[number]['id'];

/** The group files in composition order (the order `ALL_ACTIONS` spreads them). */
export const ACTION_GROUP_FILES: readonly ActionGroup[] = [
  'nav',
  'widget',
  'board',
  'stage',
  'palette',
  'why',
  'tune',
  'privacy',
];

const BY_ID: ReadonlyMap<string, ActionDescriptor<ActionId>> = new Map(
  ALL_ACTIONS.map((action): [string, ActionDescriptor<ActionId>] => [action.id, action]),
);

/**
 * Narrow an untrusted string (palette input, `data-action` attribute, URL) to a registered id.
 * A Map lookup, not an `in` check, so prototype keys such as `__proto__` are rejected.
 */
export function isActionId(value: string): value is ActionId {
  return BY_ID.has(value);
}

/** The descriptor for a registered id. Throws on an id that bypassed the type system. */
export function actionById(id: ActionId): ActionDescriptor<ActionId> {
  const action = BY_ID.get(id);
  if (action === undefined) throw new Error(`Unknown action id: ${id}`);
  return action;
}

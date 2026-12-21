/**
 * The Orbit card's face (D-30): the Spatial Orbit or the salience grid. One toggle on the Overview
 * card and on `/orbit` switches both, and the choice persists.
 *
 * Stored per device (unscoped), like the keyboard preferences: it is a way of looking at the board,
 * not account data. The key literal lives here so `storage.ts` stays untouched by this plan. Only
 * `'orbit'` and `'grid'` are ever accepted from storage (T-05-19-03).
 */

import { useSyncExternalStore } from 'react';
import { type WorkspaceStorage, workspaceStorage } from './storage';

export type StageView = 'orbit' | 'grid';

export const STAGE_VIEW_KEY = 'df_stage_view_v1';

export const DEFAULT_STAGE_VIEW: StageView = 'orbit';

const UNSCOPED = { scoped: false } as const;

/** Narrow an untrusted stored value; anything unexpected reads as the Orbit. */
export function parseStageView(raw: unknown): StageView {
  return raw === 'grid' || raw === 'orbit' ? raw : DEFAULT_STAGE_VIEW;
}

export function loadStageView(store: WorkspaceStorage = workspaceStorage): StageView {
  return parseStageView(store.getJson<unknown>(STAGE_VIEW_KEY, null, UNSCOPED));
}

/** Persist the face. Returns false when the device refused the write, so the caller can say so. */
export function saveStageView(
  view: StageView,
  store: WorkspaceStorage = workspaceStorage,
): boolean {
  return store.setJson(STAGE_VIEW_KEY, parseStageView(view), UNSCOPED);
}

const subscribe = (onChange: () => void): (() => void) => workspaceStorage.subscribe(onChange);

// A string snapshot is stable by value, so useSyncExternalStore needs no cache here.
const snapshot = (): StageView => loadStageView();

const serverSnapshot = (): StageView => DEFAULT_STAGE_VIEW;

/** The live face; re-renders when it changes in this tab or another. */
export function useStageView(): StageView {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}

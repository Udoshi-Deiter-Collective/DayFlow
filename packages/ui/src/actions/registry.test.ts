import { describe, expect, it } from 'vitest';
import { BOARD_ACTIONS } from './groups/board.js';
import { NAV_ACTIONS } from './groups/nav.js';
import { PALETTE_ACTIONS } from './groups/palette.js';
import { PRIVACY_ACTIONS } from './groups/privacy.js';
import { STAGE_ACTIONS } from './groups/stage.js';
import { TUNE_ACTIONS } from './groups/tune.js';
import { WHY_ACTIONS } from './groups/why.js';
import { WIDGET_ACTIONS } from './groups/widget.js';
import { ACTION_GROUP_FILES, ALL_ACTIONS, actionById, isActionId } from './registry.js';
import type { ActionDescriptor, ActionGroup } from './types.js';

const BY_GROUP: Readonly<Record<ActionGroup, readonly ActionDescriptor[]>> = {
  nav: NAV_ACTIONS,
  widget: WIDGET_ACTIONS,
  board: BOARD_ACTIONS,
  stage: STAGE_ACTIONS,
  palette: PALETTE_ACTIONS,
  why: WHY_ACTIONS,
  tune: TUNE_ACTIONS,
  privacy: PRIVACY_ACTIONS,
};

describe('action registry (D-18)', () => {
  it('has unique ids of the form group:verb', () => {
    const ids = ALL_ACTIONS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z]+:[a-z0-9-]+$/);
  });

  it('gives every descriptor a non-empty label of at most 48 characters', () => {
    for (const action of ALL_ACTIONS) {
      expect(action.label.trim().length).toBeGreaterThan(0);
      expect(action.label.length).toBeLessThanOrEqual(48);
    }
  });

  it('declares each descriptor in the group file matching its group', () => {
    for (const [group, actions] of Object.entries(BY_GROUP)) {
      for (const action of actions) expect(action.group).toBe(group);
    }
  });

  it('composes ALL_ACTIONS from every group file, in ACTION_GROUP_FILES order', () => {
    expect(ACTION_GROUP_FILES).toEqual([
      'nav',
      'widget',
      'board',
      'stage',
      'palette',
      'why',
      'tune',
      'privacy',
    ]);
    const composed = ACTION_GROUP_FILES.flatMap((g) => BY_GROUP[g].map((a) => a.id));
    expect(ALL_ACTIONS.map((a) => a.id)).toEqual(composed);
  });

  it('names the existing workspace capabilities', () => {
    const ids = new Set<string>(ALL_ACTIONS.map((a) => a.id));
    for (const id of [
      'view:overview',
      'view:orbit',
      'search:open',
      'glance:toggle',
      'widget:pin',
      'topic:mute24h',
      'tune:open',
      'tune:import-code',
      'privacy:curtain',
      'digest:export',
    ]) {
      expect(ids.has(id)).toBe(true);
    }
  });

  it('binds P to the Privacy Curtain (TUNE-04), not Pin', () => {
    expect(actionById('privacy:curtain').keys).toBe('P');
    expect(actionById('widget:pin').keys).toBeUndefined();
  });

  it('marks focused-watch actions as needing a target', () => {
    expect(actionById('widget:pin').needsTarget).toBe(true);
    expect(actionById('view:saved').needsTarget).toBe(false);
  });

  it('registers the 05-16 overrides on the focused watch and undo-last', () => {
    for (const id of [
      'widget:snooze',
      'widget:unsnooze',
      'widget:shelve',
      'widget:unshelve',
      'widget:private',
      'widget:unprivate',
    ] as const) {
      expect(actionById(id).needsTarget).toBe(true);
    }
    expect(actionById('widget:snooze').keys).toBe('S');
    expect(actionById('widget:shelve').keys).toBe('X');
    expect(actionById('board:undo-last').keys).toBe('Z');
    expect(actionById('board:undo-last').needsTarget).toBe(false);
    expect(actionById('board:focus-next').keys).toBe('J');
    expect(actionById('board:focus-prev').keys).toBe('K');
  });

  it('narrows untrusted strings with isActionId', () => {
    expect(isActionId('widget:pin')).toBe(true);
    expect(isActionId('widget:explode')).toBe(false);
    expect(isActionId('')).toBe(false);
    expect(isActionId('__proto__')).toBe(false);
    expect(isActionId('toString')).toBe(false);
  });

  it('returns the descriptor for a known id', () => {
    const pin = actionById('widget:pin');
    expect(pin.id).toBe('widget:pin');
    expect(pin.group).toBe('widget');
  });
});

import { type ActionDescriptor, ALL_ACTIONS } from '@dayflow/ui';
import { describe, expect, it } from 'vitest';
import {
  displayKeys,
  initialPaletteState,
  PALETTE_MAX_ROWS,
  type PaletteState,
  paletteKey,
  paletteReducer,
  rowLabel,
} from './paletteModel';

const typeQuery = <Id extends string>(state: PaletteState<Id>, query: string): PaletteState<Id> =>
  paletteReducer(state, { type: 'query', query });

const activeId = <Id extends string>(state: PaletteState<Id>): Id | undefined =>
  state.rows[state.active]?.id;

const SMALL: readonly ActionDescriptor[] = [
  { id: 'a:one', label: 'Alpha one', group: 'nav', needsTarget: false },
  { id: 'a:two', label: 'Alpha two on focused watch', group: 'widget', needsTarget: true },
  { id: 'a:three', label: 'Alpha three', group: 'board', needsTarget: false },
  { id: 'a:four', label: 'Pin it', group: 'widget', needsTarget: true },
];

describe('paletteModel (D-18)', () => {
  it('starts empty: query "", first row active, every registered action in registry order', () => {
    const state = initialPaletteState(ALL_ACTIONS, 'weather');
    expect(state.query).toBe('');
    expect(state.active).toBe(0);
    expect(state.rows.map((r) => r.id)).toEqual(ALL_ACTIONS.map((a) => a.id));
  });

  it('fuzzy-filters: "snz" puts widget:snooze first', () => {
    const state = typeQuery(initialPaletteState(ALL_ACTIONS, 'weather'), 'snz');
    expect(state.rows[0]?.id).toBe('widget:snooze');
    expect(state.active).toBe(0);
  });

  it('wraps ArrowDown / ArrowUp and jumps with Home / End', () => {
    let state = initialPaletteState(SMALL, 'w1');
    const move = (key: string): void => {
      const result = paletteKey(state, key);
      if (result && 'event' in result) state = paletteReducer(state, result.event);
    };
    move('ArrowUp');
    expect(activeId(state)).toBe('a:four');
    move('ArrowDown');
    expect(activeId(state)).toBe('a:one');
    move('End');
    expect(activeId(state)).toBe('a:four');
    move('Home');
    expect(activeId(state)).toBe('a:one');
  });

  it('disables needs-target rows when nothing is focused and skips them with the arrows', () => {
    let state = initialPaletteState(SMALL, null);
    expect(state.rows.map((r) => r.disabled)).toEqual([false, true, false, true]);
    state = paletteReducer(state, { type: 'move', to: 'next' });
    expect(activeId(state)).toBe('a:three');
    state = paletteReducer(state, { type: 'move', to: 'next' });
    expect(activeId(state)).toBe('a:one');
    state = paletteReducer(state, { type: 'move', to: 'last' });
    expect(activeId(state)).toBe('a:three');
    // Pointer picks never land on a disabled row.
    expect(paletteReducer(state, { type: 'pick', index: 1 }).active).toBe(state.active);
  });

  it('re-enables needs-target rows once a watch is focused', () => {
    const state = paletteReducer(initialPaletteState(SMALL, null), {
      type: 'focused',
      focusedId: 'w1',
    });
    expect(state.rows.every((r) => !r.disabled)).toBe(true);
  });

  it('labels targeted rows "(focused watch)" without echoing a watch name', () => {
    const [, two, , four] = initialPaletteState(SMALL, null).rows;
    expect(two?.label).toBe('Alpha two on focused watch');
    expect(four?.label).toBe('Pin it (focused watch)');
    expect(rowLabel({ id: 'x:y', label: 'Plain', group: 'nav', needsTarget: false })).toBe('Plain');
  });

  it('Enter runs the active enabled row; Escape closes', () => {
    const state = typeQuery(initialPaletteState(ALL_ACTIONS, 'weather'), 'pin');
    expect(paletteKey(state, 'Enter')).toEqual({ run: 'widget:pin' });
    expect(paletteKey(state, 'Escape')).toEqual({ close: true });
    expect(paletteKey(state, 'a')).toBeNull();
  });

  it('Enter with only disabled matches reports the missing target instead of running', () => {
    const state = typeQuery(initialPaletteState(SMALL, null), 'pin it');
    expect(state.active).toBe(-1);
    expect(paletteKey(state, 'Enter')).toEqual({ blocked: 'a:four' });
    expect(paletteKey(typeQuery(state, 'zzzz'), 'Enter')).toBeNull();
  });

  it('caps rendered rows at PALETTE_MAX_ROWS (T-05-17-03)', () => {
    const many: ActionDescriptor[] = Array.from({ length: PALETTE_MAX_ROWS + 20 }, (_, i) => ({
      id: `n:a${i}`,
      label: `Action ${i}`,
      group: 'nav',
      needsTarget: false,
    }));
    expect(initialPaletteState(many, null).rows).toHaveLength(PALETTE_MAX_ROWS);
    expect(PALETTE_MAX_ROWS).toBeGreaterThanOrEqual(ALL_ACTIONS.length);
  });

  it('shows ⌘K as Ctrl K off Apple platforms', () => {
    expect(displayKeys('⌘K', true)).toBe('⌘K');
    expect(displayKeys('⌘K', false)).toBe('Ctrl K');
    expect(displayKeys('S', false)).toBe('S');
  });
});

import { type ActionId, ALL_ACTIONS } from '@dayflow/ui';
import { describe, expect, it, vi } from 'vitest';
import { createDispatcher, type DispatcherDeps, missingHandlers } from './dispatch';
import type { ActionContext, ActionHandler } from './types';

const allHandlers = (
  calls: { id: ActionId; ctx: ActionContext }[],
  overrides: Partial<Record<ActionId, ActionHandler>> = {},
): Record<ActionId, ActionHandler> => {
  const map = {} as Record<ActionId, ActionHandler>;
  for (const action of ALL_ACTIONS) {
    map[action.id] = overrides[action.id] ?? ((ctx) => calls.push({ id: action.id, ctx }));
  }
  return map;
};

const without = (
  handlers: Record<ActionId, ActionHandler>,
  id: ActionId,
): Partial<Record<ActionId, ActionHandler>> =>
  Object.fromEntries(Object.entries(handlers).filter(([key]) => key !== id));

const deps = (focused: string | null = null): DispatcherDeps & { errors: string[] } => {
  const errors: string[] = [];
  return { errors, focusedId: () => focused, onError: (m) => errors.push(m) };
};

describe('createDispatcher (D-18, BOARD-07)', () => {
  it('runs the widget pin handler with the given target', () => {
    const calls: { id: ActionId; ctx: ActionContext }[] = [];
    const d = createDispatcher(allHandlers(calls), deps());
    expect(d.dispatch('widget:pin', { targetId: 'world', source: 'button' })).toBe(true);
    expect(calls).toEqual([{ id: 'widget:pin', ctx: { targetId: 'world', source: 'button' } }]);
  });

  it('falls back to the focused watch for a target-needing action', () => {
    const calls: { id: ActionId; ctx: ActionContext }[] = [];
    const d = createDispatcher(allHandlers(calls), deps('culture'));
    expect(d.dispatch('widget:snooze', { source: 'shortcut' })).toBe(true);
    expect(calls[0]?.ctx).toEqual({ targetId: 'culture', source: 'shortcut' });
  });

  it('is a no-op when a target-needing action has no target and nothing is focused', () => {
    const calls: { id: ActionId; ctx: ActionContext }[] = [];
    const d = createDispatcher(allHandlers(calls), deps(null));
    expect(d.dispatch('topic:mute24h', { source: 'palette' })).toBe(false);
    expect(calls).toEqual([]);
  });

  it('does not invent a target for board-wide actions', () => {
    const calls: { id: ActionId; ctx: ActionContext }[] = [];
    const d = createDispatcher(allHandlers(calls), deps('culture'));
    expect(d.dispatch('board:undo-last', { source: 'shortcut' })).toBe(true);
    expect(calls[0]?.ctx).toEqual({ source: 'shortcut' });
  });

  it('rejects unregistered ids from untrusted strings', () => {
    const calls: { id: ActionId; ctx: ActionContext }[] = [];
    const d = createDispatcher(allHandlers(calls), deps('world'));
    expect(d.dispatchUnknown('not:real', { source: 'glance' })).toBe(false);
    expect(d.dispatchUnknown('__proto__', { source: 'glance' })).toBe(false);
    expect(d.dispatch('widget:explode' as ActionId, { source: 'button' })).toBe(false);
    expect(calls).toEqual([]);
    expect(d.dispatchUnknown('privacy:curtain', { source: 'glance' })).toBe(true);
    expect(calls.map((c) => c.id)).toEqual(['privacy:curtain']);
  });

  it('catches handler errors and reports them without the internal message', () => {
    const calls: { id: ActionId; ctx: ActionContext }[] = [];
    const d0 = deps();
    const d = createDispatcher(
      allHandlers(calls, {
        'tune:open': () => {
          throw new Error('secret internals');
        },
      }),
      d0,
    );
    expect(() => d.dispatch('tune:open', { source: 'menu' })).not.toThrow();
    expect(d.dispatch('tune:open', { source: 'menu' })).toBe(false);
    expect(d0.errors).toHaveLength(2);
    expect(d0.errors[0]).toContain('Open Tune board');
    expect(d0.errors[0]).not.toContain('secret');
  });

  it('reports a missing handler instead of throwing', () => {
    const onError = vi.fn();
    const partial = without(allHandlers([]), 'board:keep-still');
    const d = createDispatcher(partial as Record<ActionId, ActionHandler>, {
      focusedId: () => null,
      onError,
    });
    expect(d.dispatch('board:keep-still', { source: 'palette' })).toBe(false);
    expect(onError).toHaveBeenCalledOnce();
  });
});

describe('missingHandlers', () => {
  it('is empty when every registry id has a handler', () => {
    expect(missingHandlers(allHandlers([]))).toEqual([]);
  });

  it('names the ids without a handler', () => {
    expect(missingHandlers(without(allHandlers([]), 'widget:shelve'))).toEqual(['widget:shelve']);
  });
});

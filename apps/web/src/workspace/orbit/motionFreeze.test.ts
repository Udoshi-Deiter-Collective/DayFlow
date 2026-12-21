import { afterEach, describe, expect, it, vi } from 'vitest';
import { FREEZE_REASONS, motionFreeze } from './motionFreeze';

afterEach(() => {
  motionFreeze.reset();
});

describe('motionFreeze (ADR-0014)', () => {
  it('lists exactly the ADR-0014 triggers', () => {
    expect([...FREEZE_REASONS]).toEqual([
      'reduced-motion',
      'keep-still',
      'pointer',
      'focus',
      'spread',
      'why-popover',
      'why-overlay',
      'palette',
      'dialog',
      'privacy',
      'hidden',
    ]);
  });

  it('starts unfrozen', () => {
    expect(motionFreeze.isFrozen()).toBe(false);
    expect(motionFreeze.reasons()).toEqual([]);
  });

  it('freezes while a reason is on and thaws when the last one goes off', () => {
    motionFreeze.set('palette', true);
    expect(motionFreeze.isFrozen()).toBe(true);
    expect(motionFreeze.reasons()).toContain('palette');

    motionFreeze.set('hidden', true);
    motionFreeze.set('palette', false);
    expect(motionFreeze.isFrozen()).toBe(true);
    expect(motionFreeze.reasons()).toEqual(['hidden']);

    motionFreeze.set('hidden', false);
    expect(motionFreeze.isFrozen()).toBe(false);
  });

  it('keeps reasons in canonical order whatever order they were raised in', () => {
    motionFreeze.set('hidden', true);
    motionFreeze.set('reduced-motion', true);
    motionFreeze.set('focus', true);
    expect(motionFreeze.reasons()).toEqual(['reduced-motion', 'focus', 'hidden']);
  });

  it('notifies subscribers only on transitions', () => {
    const fn = vi.fn();
    const unsubscribe = motionFreeze.subscribe(fn);

    motionFreeze.set('pointer', true);
    motionFreeze.set('pointer', true);
    expect(fn).toHaveBeenCalledTimes(1);

    motionFreeze.set('pointer', false);
    motionFreeze.set('pointer', false);
    expect(fn).toHaveBeenCalledTimes(2);

    unsubscribe();
    motionFreeze.set('pointer', true);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('returns a stable snapshot between transitions and a new one after', () => {
    const a = motionFreeze.getSnapshot();
    motionFreeze.set('dialog', false);
    expect(motionFreeze.getSnapshot()).toBe(a);

    motionFreeze.set('dialog', true);
    const b = motionFreeze.getSnapshot();
    expect(b).not.toBe(a);
    motionFreeze.set('dialog', true);
    expect(motionFreeze.getSnapshot()).toBe(b);
  });

  it('never mutates a snapshot it already handed out', () => {
    motionFreeze.set('spread', true);
    const before = motionFreeze.getSnapshot();
    motionFreeze.set('why-popover', true);
    expect(before).toEqual(['spread']);
    expect(Object.isFrozen(before)).toBe(true);
  });

  it('reset clears every reason and notifies once', () => {
    const fn = vi.fn();
    motionFreeze.subscribe(fn);
    motionFreeze.set('privacy', true);
    motionFreeze.set('keep-still', true);
    fn.mockClear();

    motionFreeze.reset();
    expect(motionFreeze.isFrozen()).toBe(false);
    expect(fn).toHaveBeenCalledTimes(1);
    motionFreeze.reset();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

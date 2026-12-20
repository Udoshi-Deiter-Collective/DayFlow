import { describe, expect, it } from 'vitest';
import { createFocusLockTracker, type FocusRoot } from './focus-lock';

type Listener = (e: unknown) => void;

/** A minimal EventTarget that counts live listeners so dispose() can be proven complete. */
class FakeTarget {
  readonly listeners = new Map<string, Set<Listener>>();

  addEventListener(type: string, fn: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: Listener): void {
    this.listeners.get(type)?.delete(fn);
  }

  dispatchEvent(): boolean {
    return true;
  }

  fire(type: string, event: unknown = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event);
  }

  count(): number {
    let n = 0;
    for (const set of this.listeners.values()) n += set.size;
    return n;
  }
}

class FakeRoot extends FakeTarget {
  readonly inside = new Set<unknown>();

  contains(other: unknown): boolean {
    return this.inside.has(other);
  }
}

class FakeDoc extends FakeTarget {
  visibilityState = 'visible';
  activeElement: unknown = null;
}

const setup = (opts: { contains?: boolean } = {}) => {
  let t = 10_000;
  const root = opts.contains === false ? new FakeTarget() : new FakeRoot();
  const doc = new FakeDoc();
  const tracker = createFocusLockTracker({
    root: root as unknown as FocusRoot,
    doc: doc as unknown as EventTarget & { visibilityState?: string; activeElement?: unknown },
    now: () => t,
  });
  return {
    root,
    doc,
    tracker,
    advance: (ms: number) => {
      t += ms;
    },
  };
};

describe('createFocusLockTracker', () => {
  it('starts unlocked with idle flags', () => {
    const { tracker } = setup();
    expect(tracker.locked()).toBe(false);
    expect(tracker.flags()).toEqual({
      pointerWithin: false,
      focusWithin: false,
      scrollAgeMs: Number.POSITIVE_INFINITY,
      foregroundAgeMs: Number.POSITIVE_INFINITY,
      widgetExpanded: false,
      inputFocused: false,
    });
  });

  it('locks while the pointer is over the board root', () => {
    const { root, tracker } = setup();
    root.fire('pointerenter');
    expect(tracker.locked()).toBe(true);
    root.fire('pointerleave');
    expect(tracker.locked()).toBe(false);
  });

  it('stays locked on pointerleave while focus is still within', () => {
    const { root, tracker } = setup();
    root.fire('pointerenter');
    root.fire('focusin');
    root.fire('pointerleave');
    expect(tracker.locked()).toBe(true);
  });

  it('locks on focusin and unlocks when focus moves outside', () => {
    const { root, tracker } = setup();
    root.fire('focusin');
    expect(tracker.flags().focusWithin).toBe(true);
    root.fire('focusout', { relatedTarget: null });
    expect(tracker.locked()).toBe(false);
  });

  it('keeps focusWithin when focus moves to another element inside the root', () => {
    const { root, tracker } = setup();
    const child = { tagName: 'BUTTON' };
    (root as FakeRoot).inside.add(child);
    root.fire('focusin');
    root.fire('focusout', { relatedTarget: child });
    expect(tracker.flags().focusWithin).toBe(true);
  });

  it('treats focusout as leaving when the root cannot answer contains()', () => {
    const { root, tracker } = setup({ contains: false });
    root.fire('focusin');
    root.fire('focusout', { relatedTarget: { tagName: 'BUTTON' } });
    expect(tracker.flags().focusWithin).toBe(false);
  });

  it('locks for 400 ms after a scroll', () => {
    const { root, tracker, advance } = setup();
    root.fire('scroll');
    expect(tracker.locked()).toBe(true);
    advance(399);
    expect(tracker.locked()).toBe(true);
    advance(1);
    expect(tracker.locked()).toBe(false);
  });

  it('locks for 1500 ms after the app foregrounds', () => {
    const { doc, tracker, advance } = setup();
    doc.visibilityState = 'visible';
    doc.fire('visibilitychange');
    expect(tracker.locked()).toBe(true);
    advance(1499);
    expect(tracker.locked()).toBe(true);
    advance(1);
    expect(tracker.locked()).toBe(false);
  });

  it('does not count a transition to hidden as foregrounding', () => {
    const { doc, tracker } = setup();
    doc.visibilityState = 'hidden';
    doc.fire('visibilitychange');
    expect(tracker.locked()).toBe(false);
  });

  it('locks while a widget, popover or palette is expanded', () => {
    const { tracker } = setup();
    tracker.setExpanded(true);
    expect(tracker.locked()).toBe(true);
    tracker.setExpanded(false);
    expect(tracker.locked()).toBe(false);
  });

  it('locks while a text entry has focus anywhere in the document', () => {
    const { doc, tracker } = setup();
    doc.activeElement = { tagName: 'INPUT', type: 'search' };
    expect(tracker.flags().inputFocused).toBe(true);
    doc.activeElement = { tagName: 'textarea' };
    expect(tracker.locked()).toBe(true);
    doc.activeElement = { tagName: 'DIV', isContentEditable: true };
    expect(tracker.locked()).toBe(true);
  });

  it('does not treat buttons, checkboxes or plain elements as text entry', () => {
    const { doc, tracker } = setup();
    doc.activeElement = { tagName: 'INPUT', type: 'checkbox' };
    expect(tracker.locked()).toBe(false);
    doc.activeElement = { tagName: 'BUTTON' };
    expect(tracker.locked()).toBe(false);
    doc.activeElement = 'not-an-element';
    expect(tracker.locked()).toBe(false);
  });

  it('notifies onChange only on transitions and stops after unsubscribe', () => {
    const { root, tracker } = setup();
    const seen: boolean[] = [];
    const off = tracker.onChange((v) => seen.push(v));
    root.fire('pointerenter');
    root.fire('focusin');
    root.fire('pointerleave');
    root.fire('focusout', { relatedTarget: null });
    tracker.setExpanded(true);
    off();
    tracker.setExpanded(false);
    expect(seen).toEqual([true, false, true]);
  });

  it('notifies when an input gains focus outside the board (document focusin)', () => {
    const { doc, tracker } = setup();
    const seen: boolean[] = [];
    tracker.onChange((v) => seen.push(v));
    doc.activeElement = { tagName: 'INPUT' };
    doc.fire('focusin');
    doc.activeElement = null;
    doc.fire('focusout');
    expect(seen).toEqual([true, false]);
  });

  it('dispose() removes every listener it added and silences onChange', () => {
    const { root, doc, tracker } = setup();
    expect(root.count()).toBeGreaterThan(0);
    expect(doc.count()).toBeGreaterThan(0);
    const seen: boolean[] = [];
    tracker.onChange((v) => seen.push(v));
    tracker.dispose();
    expect(root.count()).toBe(0);
    expect(doc.count()).toBe(0);
    tracker.setExpanded(true);
    expect(seen).toEqual([]);
  });
});

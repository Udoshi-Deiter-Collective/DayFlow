/**
 * Focus lock from real attention signals (ENG-04 / BOARD-08). The board never moves under the user:
 * the pointer over the board root, focus within it, a scroll in the last 400 ms, the app
 * foregrounded under 1.5 s ago, an expanded widget/popover/palette, or a focused text entry anywhere
 * in the document all hold the lock. The boolean itself comes from core `isFocusLocked`, so the
 * thresholds live in one place.
 *
 * DOM-free by construction: the root and document are injected `EventTarget`s and the active
 * element is duck-typed (`tagName`, `type`, `isContentEditable`), so the tracker runs under Node.
 * `locked()` is time-aware (it reads the injected clock), so the scroll/foreground windows expire on
 * their own; `onChange` fires on event-driven transitions only — the tick reads `locked()` fresh.
 * `dispose()` removes every listener it added (T-05-11-04: no stale handler can pin the board).
 */

import type { FocusLockFlags } from '@dayflow/core';
import { isFocusLocked } from '@dayflow/core';

/** The board root: any EventTarget; `contains` (an Element's) refines focusout to "left the root". */
export interface FocusRoot extends EventTarget {
  contains?(other: unknown): boolean;
}

export interface FocusDocument extends EventTarget {
  readonly visibilityState?: string;
  readonly activeElement?: unknown;
}

export interface FocusLockDeps {
  readonly root: FocusRoot;
  readonly doc: FocusDocument;
  readonly now: () => number;
}

export interface FocusLockTracker {
  flags(): FocusLockFlags;
  locked(): boolean;
  /** A widget spread, popover or the command palette opened (true) or closed (false). */
  setExpanded(v: boolean): void;
  onChange(fn: (locked: boolean) => void): () => void;
  dispose(): void;
}

/** `<input>` types that take no typed text — focusing one is not "typing". */
const NON_TEXT_INPUT_TYPES: ReadonlySet<string> = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** The few Element fields the tracker reads, all unverified until narrowed. */
interface ElementLike {
  readonly tagName?: unknown;
  readonly type?: unknown;
  readonly isContentEditable?: unknown;
}

const isElementLike = (x: unknown): x is ElementLike => typeof x === 'object' && x !== null;

/** True when the element accepts typed text: a text-like input, a textarea, or contenteditable. */
const isTextEntry = (el: unknown): boolean => {
  if (!isElementLike(el)) return false;
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'TEXTAREA') return true;
  if (tag !== 'INPUT') return false;
  const type = typeof el.type === 'string' ? el.type.toLowerCase() : 'text';
  return !NON_TEXT_INPUT_TYPES.has(type);
};

/** `FocusEvent.relatedTarget` — where focus went — read without assuming a DOM FocusEvent. */
const relatedTargetOf = (e: Event): unknown =>
  (e as { readonly relatedTarget?: unknown }).relatedTarget;

export const createFocusLockTracker = (deps: FocusLockDeps): FocusLockTracker => {
  const { root, doc, now } = deps;
  let pointerWithin = false;
  let focusWithin = false;
  let expanded = false;
  let lastScrollAt = Number.NEGATIVE_INFINITY;
  let lastForegroundAt = Number.NEGATIVE_INFINITY;
  let disposed = false;
  const listeners = new Set<(locked: boolean) => void>();

  const flags = (): FocusLockFlags => {
    const t = now();
    return {
      pointerWithin,
      focusWithin,
      scrollAgeMs: t - lastScrollAt,
      foregroundAgeMs: t - lastForegroundAt,
      widgetExpanded: expanded,
      inputFocused: isTextEntry(doc.activeElement),
    };
  };

  const locked = (): boolean => isFocusLocked(flags());

  let lastLocked = locked();
  const evaluate = (): void => {
    if (disposed) return;
    const next = locked();
    if (next === lastLocked) return;
    lastLocked = next;
    for (const fn of [...listeners]) fn(next);
  };

  const onPointerEnter = (): void => {
    pointerWithin = true;
    evaluate();
  };
  const onPointerLeave = (): void => {
    pointerWithin = false;
    evaluate();
  };
  const onFocusIn = (): void => {
    focusWithin = true;
    evaluate();
  };
  const onFocusOut = (e: Event): void => {
    const next = relatedTargetOf(e);
    // Without `contains` (or a destination) the focus is treated as having left the board.
    focusWithin = next !== null && next !== undefined && root.contains?.(next) === true;
    evaluate();
  };
  const onScroll = (): void => {
    lastScrollAt = now();
    evaluate();
  };
  const onVisibility = (): void => {
    if (doc.visibilityState === 'visible') lastForegroundAt = now();
    evaluate();
  };
  // A text entry outside the board (e.g. the palette input) still locks; re-evaluate on doc focus.
  const onDocFocus = (): void => {
    evaluate();
  };

  const scrollOptions: AddEventListenerOptions = { capture: true, passive: true };
  root.addEventListener('pointerenter', onPointerEnter);
  root.addEventListener('pointerleave', onPointerLeave);
  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  root.addEventListener('scroll', onScroll, scrollOptions);
  doc.addEventListener('visibilitychange', onVisibility);
  doc.addEventListener('focusin', onDocFocus);
  doc.addEventListener('focusout', onDocFocus);

  return {
    flags,
    locked,
    setExpanded: (v) => {
      expanded = v;
      evaluate();
    },
    onChange: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      root.removeEventListener('pointerenter', onPointerEnter);
      root.removeEventListener('pointerleave', onPointerLeave);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', onFocusOut);
      root.removeEventListener('scroll', onScroll, { capture: true });
      doc.removeEventListener('visibilitychange', onVisibility);
      doc.removeEventListener('focusin', onDocFocus);
      doc.removeEventListener('focusout', onDocFocus);
    },
  };
};

import { type FocusEvent, type KeyboardEvent, type RefObject, useState } from 'react';

const KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'ArrowUp', 'Home', 'End']);
const itemsIn = (box: HTMLElement | null): readonly HTMLElement[] => [
  ...(box?.querySelectorAll<HTMLElement>('[data-roving]') ?? []),
];

/** Makes a list one tab stop: arrow keys, Home and End move inside it. */
export function useRovingFocus(
  box: RefObject<HTMLElement | null>,
  keys: readonly string[],
  start: string | null,
) {
  const [chosen, setChosen] = useState<string | null>(null);
  const isThere = (key: string | null): key is string => key !== null && keys.includes(key);
  const current = isThere(chosen) ? chosen : isThere(start) ? start : (keys[0] ?? null);

  const focus = (key: string): void => {
    setChosen(key);
    itemsIn(box.current)
      .find((item) => item.dataset['roving'] === key)
      ?.focus();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    // Only on an entry itself, not on a control inside it.
    if (!(event.target instanceof HTMLElement) || !('roving' in event.target.dataset)) return;
    if (!KEYS.has(event.key) || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const items = itemsIn(box.current);
    const at = items.indexOf(event.target);
    const last = items.length - 1;
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: last }[event.key] ?? at;
    const key = items[Math.max(0, Math.min(last, next))]?.dataset['roving'];
    if (key !== undefined) focus(key);
  };
  const onFocus = (event: FocusEvent): void => {
    const entry = event.target.closest<HTMLElement>('[data-roving]');
    if (entry?.dataset['roving'] !== undefined) setChosen(entry.dataset['roving']);
  };
  return { current, focus, onKeyDown, onFocus };
}

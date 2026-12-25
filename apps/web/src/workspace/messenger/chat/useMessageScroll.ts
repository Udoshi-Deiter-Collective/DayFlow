import type { TimelineItem } from '@dayflow/messenger';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { isNearEnd, moveFor } from './chatModel';

/** Keeps the place while messages come in above and below. */
export function useMessageScroll(
  box: RefObject<HTMLElement | null>,
  items: readonly TimelineItem[],
  newKey: string | null,
  onEnd: () => void,
) {
  const before = useRef({
    first: null as string | null,
    last: null as string | null,
    atEnd: true,
    height: 0,
  });
  const [hasBelow, setHasBelow] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the place depends on the messages only.
  useLayoutEffect(() => {
    const el = box.current;
    if (el === null) return;
    const was = before.current;
    switch (moveFor(was, items, newKey)) {
      case 'to_new':
        el.querySelector('.df-chat__new')?.scrollIntoView({ block: 'start' });
        break;
      case 'to_end':
        el.scrollTop = el.scrollHeight;
        setHasBelow(false);
        break;
      case 'keep':
        el.scrollTop += el.scrollHeight - was.height;
        break;
      case 'offer':
        setHasBelow(true);
        break;
      case 'stay':
        break;
    }
    before.current = {
      first: items[0]?.key ?? null,
      last: items.at(-1)?.key ?? null,
      atEnd: isNearEnd(el),
      height: el.scrollHeight,
    };
    if (before.current.atEnd) onEnd();
  }, [items]);

  return {
    hasBelow,
    isAtEnd: (): boolean => before.current.atEnd,
    onScroll: (): void => {
      const el = box.current;
      if (el === null) return;
      before.current = { ...before.current, atEnd: isNearEnd(el), height: el.scrollHeight };
      if (!before.current.atEnd) return;
      setHasBelow(false);
      onEnd();
    },
    toEnd: (): void => {
      const el = box.current;
      if (el !== null) el.scrollTop = el.scrollHeight;
    },
  };
}

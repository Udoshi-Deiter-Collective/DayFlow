import type { Editor } from '@tiptap/core';
import {
  type JSX,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { createPortal } from 'react-dom';
import type { MenuStore } from './menuStore';
import { type MenuPlace, placeMenu } from './suggestionModel';

const ARIA = ['aria-controls', 'aria-activedescendant'] as const;

/**
 * The open menu, if any. Keyboard focus stays in the page text, which names the highlighted option
 * for screen readers.
 */
export function SuggestionMenu({
  editor,
  store,
}: {
  readonly editor: Editor;
  readonly store: MenuStore;
}): JSX.Element | null {
  const id = useId();
  const state = useSyncExternalStore(store.subscribe, store.get);
  const list = useRef<HTMLDivElement | null>(null);
  const [place, setPlace] = useState<MenuPlace | null>(null);

  const reposition = useCallback((): void => {
    const cursor = store.get()?.cursor() ?? null;
    if (cursor === null || list.current === null) return;
    setPlace(
      placeMenu(cursor, list.current.getBoundingClientRect(), {
        width: window.innerWidth,
        height: window.innerHeight,
      }),
    );
  }, [store]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the size changes with the items
  useLayoutEffect(reposition, [reposition, state?.items]);

  const isOpen = state !== null;
  useEffect(() => {
    if (!isOpen) return;
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    return () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
    };
  }, [isOpen, reposition]);

  const active = state === null ? null : `${id}-${state.index}`;
  useEffect(() => {
    if (active === null || editor.isDestroyed) return;
    const { dom } = editor.view;
    dom.setAttribute('aria-controls', id);
    dom.setAttribute('aria-activedescendant', active);
    document.getElementById(active)?.scrollIntoView({ block: 'nearest' });
    return () => {
      for (const name of ARIA) dom.removeAttribute(name);
    };
  }, [active, editor, id]);

  if (state === null) return null;
  return createPortal(
    <div
      ref={list}
      id={id}
      role="listbox"
      aria-label={state.label}
      className="df-notebook-menu"
      style={place === null ? { visibility: 'hidden' } : place}
    >
      {state.items.map((item, i) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the page text handles the keys for this list
        <div
          key={item.id}
          id={`${id}-${i}`}
          role="option"
          tabIndex={-1}
          aria-selected={i === state.index}
          className="df-notebook-menu__item"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => state.choose(item)}
        >
          <span>{item.label}</span>
          {item.hint ? <span className="df-notebook-menu__hint">{item.hint}</span> : null}
        </div>
      ))}
    </div>,
    document.body,
  );
}

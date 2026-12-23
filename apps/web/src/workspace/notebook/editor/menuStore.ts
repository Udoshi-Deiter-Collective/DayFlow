/** The state of the one open editor menu, shared between the editor plugins and its React view. */

import type { Editor, Range } from '@tiptap/core';
import type { Choice } from './suggestionModel';

export interface MenuItem extends Choice {
  readonly hint?: string;
  readonly run: (editor: Editor, range: Range) => void;
  /** Choosing it leads to more typing in the same menu. */
  readonly keepOpen?: boolean;
}

/** Where the typed command starts, in window coordinates. */
export interface CursorBox {
  readonly left: number;
  readonly top: number;
  readonly bottom: number;
}

export interface MenuState {
  readonly label: string;
  readonly items: readonly MenuItem[];
  readonly index: number;
  readonly choose: (item: MenuItem) => void;
  readonly cursor: () => CursorBox | null;
}

export interface MenuStore {
  get(): MenuState | null;
  set(next: MenuState | null): void;
  subscribe(fn: () => void): () => void;
}

export const createMenuStore = (): MenuStore => {
  let state: MenuState | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (next) => {
      if (next === state) return;
      state = next;
      for (const fn of [...listeners]) fn();
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
};

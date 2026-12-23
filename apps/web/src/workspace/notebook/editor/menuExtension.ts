import { type Editor, Extension } from '@tiptap/core';
import { type EditorState, Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import type { MenuItem, MenuStore } from './menuStore';
import { findTrigger, step } from './suggestionModel';

export interface MenuSource {
  readonly name: string;
  readonly label: string;
  readonly char: string;
  /** Characters allowed right before `char`, besides the start of a line; null for any. */
  readonly after: readonly string[] | null;
  readonly items: (query: string) => readonly MenuItem[];
}

interface Trigger {
  readonly from: number;
  readonly to: number;
  readonly query: string;
}
interface MenuPluginState {
  readonly trigger: Trigger | null;
  /** Where the user closed the menu; it stays closed until that text is gone. */
  readonly dismissedAt: number | null;
}

const CLOSED: MenuPluginState = { trigger: null, dismissedAt: null };
const DISMISS = 'dismiss';
/** Stands for a link, line break or other item in the line; a command cannot reach across one. */
const ITEM = '\ufffc';

const triggerIn = ({ selection }: EditorState, source: MenuSource): Trigger | null => {
  const { $from, empty, from } = selection;
  const inCode =
    $from.parent.type.spec.code === true || $from.marks().some((m) => m.type.spec.code === true);
  if (!empty || !$from.parent.isTextblock || inCode) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, ITEM);
  const line = before.slice(before.lastIndexOf(ITEM) + 1);
  const found = findTrigger(line, source.char, source.after);
  return found === null
    ? null
    : { from: from - line.length + found.index, to: from, query: found.query };
};

const next = (
  tr: Transaction,
  prev: MenuPluginState,
  state: EditorState,
  source: MenuSource,
  key: PluginKey<MenuPluginState>,
): MenuPluginState => {
  const dismissedAt = prev.dismissedAt === null ? null : tr.mapping.map(prev.dismissedAt);
  if (tr.getMeta(key) === DISMISS) {
    return { trigger: null, dismissedAt: prev.trigger?.from ?? dismissedAt };
  }
  if (!tr.docChanged && !tr.selectionSet) return prev;
  const trigger = triggerIn(state, source);
  if (trigger === null) return CLOSED;
  // Moving the cursor into old text such as "/etc" opens nothing; typing does.
  const opens = tr.docChanged || prev.trigger !== null;
  return opens && trigger.from !== dismissedAt
    ? { trigger, dismissedAt: null }
    : { trigger: null, dismissedAt };
};

const menuPlugin = (editor: Editor, source: MenuSource, store: MenuStore): Plugin => {
  const key = new PluginKey<MenuPluginState>(source.name);
  /** Whether the menu in the store is this plugin's; two menus share one store. */
  let showing = false;
  const hide = (): void => {
    if (!showing) return;
    showing = false;
    store.set(null);
  };
  const dismiss = (): void => editor.view.dispatch(editor.state.tr.setMeta(key, DISMISS));

  const choose = (item: MenuItem): void => {
    const trigger = key.getState(editor.state)?.trigger;
    if (!trigger) return;
    // Close first: an item may need to save something, and a second Enter must not run it again.
    if (item.keepOpen !== true) dismiss();
    item.run(editor, { from: trigger.from, to: trigger.to });
  };
  const show = ({ from, query }: Trigger, sameQuery: boolean): void => {
    const items = source.items(query);
    if (items.length === 0) {
      hide();
      return;
    }
    const index = sameQuery && showing ? (store.get()?.index ?? 0) : 0;
    showing = true;
    store.set({
      label: source.label,
      items,
      index: Math.min(index, items.length - 1),
      choose,
      cursor: () => (editor.isDestroyed ? null : editor.view.coordsAtPos(from)),
    });
  };

  return new Plugin<MenuPluginState>({
    key,
    state: {
      init: () => CLOSED,
      apply: (tr, prev, _old, state) => next(tr, prev, state, source, key),
    },
    view: () => ({
      update: (view, before) => {
        const trigger = key.getState(view.state)?.trigger ?? null;
        const previous = key.getState(before)?.trigger ?? null;
        if (trigger === previous) return;
        if (trigger === null) hide();
        else show(trigger, trigger.query === previous?.query);
      },
      destroy: hide,
    }),
    props: {
      handleDOMEvents: {
        blur: () => {
          if (showing) dismiss();
          return false;
        },
      },
      handleKeyDown: (_view, event) => {
        const state = store.get();
        if (!showing || state === null || event.isComposing) return false;
        if (event.key === 'Escape') {
          dismiss();
          return true;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          store.set({ ...state, index: step(state.index, delta, state.items.length) });
          return true;
        }
        const item = state.items[state.index];
        if ((event.key !== 'Enter' && event.key !== 'Tab') || item === undefined) return false;
        choose(item);
        return true;
      },
    },
  });
};

/** A menu that opens while the user types after `char`. Focus never leaves the page text. */
export const menuExtension = (source: MenuSource, store: MenuStore): Extension =>
  Extension.create({
    name: source.name,
    // Ahead of the editor's own Enter and Tab.
    priority: 1_000,
    addProseMirrorPlugins() {
      return [menuPlugin(this.editor, source, store)];
    },
  });

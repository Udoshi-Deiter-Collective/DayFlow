import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { Suggestion, type SuggestionProps } from '@tiptap/suggestion';
import type { MenuItem, MenuStore } from './menuStore';
import { step } from './suggestionModel';

export interface MenuSource {
  readonly name: string;
  readonly label: string;
  readonly char: string;
  /** Characters allowed right before `char`; null for any. */
  readonly after: string[] | null;
  readonly items: (query: string) => readonly MenuItem[];
}

/** A menu that opens while the user types after `char`. Focus never leaves the page text. */
export const menuExtension = (source: MenuSource, store: MenuStore): Extension =>
  Extension.create({
    name: source.name,
    addProseMirrorPlugins() {
      const show = (props: SuggestionProps<MenuItem, MenuItem>, index: number): void => {
        store.set(
          props.items.length === 0
            ? null
            : {
                label: source.label,
                items: props.items,
                index: Math.min(index, props.items.length - 1),
                choose: (item) => props.command(item),
                cursor: () => props.clientRect?.() ?? null,
              },
        );
      };
      return [
        Suggestion<MenuItem, MenuItem>({
          editor: this.editor,
          pluginKey: new PluginKey(source.name),
          char: source.char,
          allowSpaces: true,
          allowedPrefixes: source.after,
          allow: ({ state }) => state.selection.$from.parent.type.spec.code !== true,
          items: ({ query }) => [...source.items(query)],
          command: ({ editor, range, props }) => props.run(editor, range),
          render: () => {
            let query = '';
            return {
              onStart: (props) => {
                query = props.query;
                show(props, 0);
              },
              onUpdate: (props) => {
                const same = props.query === query;
                query = props.query;
                show(props, same ? (store.get()?.index ?? 0) : 0);
              },
              onKeyDown: ({ event }) => {
                const state = store.get();
                if (state === null) return false;
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  const delta = event.key === 'ArrowDown' ? 1 : -1;
                  store.set({ ...state, index: step(state.index, delta, state.items.length) });
                  return true;
                }
                const item = state.items[state.index];
                if ((event.key !== 'Enter' && event.key !== 'Tab') || item === undefined) {
                  return false;
                }
                state.choose(item);
                return true;
              },
              onExit: () => store.set(null),
            };
          },
        }),
      ];
    },
  });

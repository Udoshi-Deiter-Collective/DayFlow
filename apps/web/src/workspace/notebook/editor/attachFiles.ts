/** Getting files into the page: chosen, pasted or dropped. */

import { type Editor, Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from '@tiptap/y-tiptap';
import { showToast } from '../../ui/Toast';
import type { NotebookContext } from './notebookContext';

/**
 * Put the cursor in the text right after a file, adding a line if there is none, and return where that
 * is. Left alone, the editor would select the file, and the next key typed would replace it.
 */
const continueAfter = (editor: Editor, fileId: string): number | null => {
  const { tr, schema } = editor.state;
  let after: number | null = null;
  tr.doc.descendants((node, pos) => {
    if (node.attrs['fileId'] === fileId) after = pos + node.nodeSize;
    return after === null;
  });
  const line = schema.nodes['paragraph'];
  if (after === null || line === undefined) return null;
  if (!tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, line.create());
  tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView();
  editor.view.dispatch(tr);
  return after + 1;
};

/**
 * Remember a place in the page while something else happens. A change from another tab replaces the
 * whole document in the editor, so an ordinary position would be lost; the shared document knows
 * where it went.
 */
const holdPlace = (editor: Editor, at: number): (() => number) => {
  const sync = ySyncPluginKey.getState(editor.state);
  const held =
    sync === undefined
      ? null
      : absolutePositionToRelativePosition(at, sync.type, sync.binding.mapping);
  return () => {
    const now = ySyncPluginKey.getState(editor.state);
    const place =
      now === undefined || held === null
        ? null
        : relativePositionToAbsolutePosition(now.doc, now.type, held, now.binding.mapping);
    return Math.min(place ?? at, editor.state.doc.content.size);
  };
};

/** Store the files, then put each at `at`, wherever editing has moved that place meanwhile. */
export const attachFiles = async (
  editor: Editor,
  ctx: NotebookContext,
  files: readonly File[],
  at: number = editor.state.selection.to,
): Promise<void> => {
  let place = at;
  for (const file of files) {
    const current = holdPlace(editor, place);
    const attrs = await ctx.addFile(file);
    if (editor.isDestroyed) {
      showToast('The page closed before the file was added. Add it again.');
      return;
    }
    place = current();
    if (attrs === null) continue;
    const node = { type: 'attachment', attrs };
    if (editor.commands.insertContentAt(place, node, { updateSelection: false })) {
      place = continueAfter(editor, attrs.fileId) ?? place;
    }
  }
};

/** Open the browser's file chooser. Call it straight from a click or key press. */
export const chooseFiles = (editor: Editor, ctx: NotebookContext): void => {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.addEventListener('change', () => {
    if (editor.isDestroyed) return;
    editor.view.focus();
    void attachFiles(editor, ctx, [...(input.files ?? [])]);
  });
  input.addEventListener('cancel', () => {
    if (!editor.isDestroyed) editor.view.focus();
  });
  input.click();
};

/**
 * Paste and drop. Office apps put a picture of the copied cells or text next to the text itself, so a
 * paste that has text stays a text paste.
 */
export const fileDropExtension = (ctx: NotebookContext): Extension =>
  Extension.create({
    name: 'fileDrop',
    priority: 1_000,
    addProseMirrorPlugins() {
      const { editor } = this;
      return [
        new Plugin({
          key: new PluginKey('fileDrop'),
          props: {
            handlePaste: (_view, { clipboardData }) => {
              const files = [...(clipboardData?.files ?? [])];
              if (files.length === 0 || clipboardData?.getData('text/plain') !== '') return false;
              void attachFiles(editor, ctx, files);
              return true;
            },
            handleDrop: (view, event, _slice, moved) => {
              const files = [...(event.dataTransfer?.files ?? [])];
              if (moved || files.length === 0) return false;
              event.preventDefault();
              const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
              void attachFiles(editor, ctx, files, at);
              return true;
            },
          },
        }),
      ];
    },
  });

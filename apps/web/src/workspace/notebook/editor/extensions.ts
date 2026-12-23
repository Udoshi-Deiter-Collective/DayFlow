import type { Extensions } from '@tiptap/core';
import { Collaboration } from '@tiptap/extension-collaboration';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import type * as Y from 'yjs';
import { BODY_FIELD } from '../../../content-host/page-body';

/**
 * What a page can contain. Adding a node or mark here means raising `PAGE_FORMAT`: an editor that
 * does not know a node deletes it from the shared document.
 */
export const baseExtensions = (doc: Y.Doc): Extensions => [
  StarterKit.configure({
    undoRedo: false, // Collaboration brings an undo that leaves other tabs' edits alone.
    link: { openOnClick: false, defaultProtocol: 'https' },
  }),
  TableKit.configure({ table: { resizable: false } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Placeholder.configure({ placeholder: 'Start writing' }),
  Collaboration.configure({ document: doc, field: BODY_FIELD }),
];

import type { Extensions } from '@tiptap/core';
import { Collaboration } from '@tiptap/extension-collaboration';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import type * as Y from 'yjs';
import { BODY_FIELD } from '../../../content-host/page-body';
import { fileDropExtension } from './attachFiles';
import { attachmentNode } from './attachment';
import { menuExtension } from './menuExtension';
import { pageItems, slashItems } from './menuItems';
import type { MenuStore } from './menuStore';
import type { NotebookContext } from './notebookContext';
import { pageLinkNode } from './pageLink';
import { taskRefNode } from './taskRef';

/**
 * What a page can contain. Adding a node or mark here means raising `PAGE_FORMAT`: an editor that
 * does not know a node deletes it from the shared document.
 */
export const pageExtensions = (doc: Y.Doc, ctx: NotebookContext, menu: MenuStore): Extensions => [
  StarterKit.configure({
    undoRedo: false, // Collaboration brings an undo that leaves other tabs' edits alone.
    link: { openOnClick: false, defaultProtocol: 'https' },
  }),
  TableKit.configure({ table: { resizable: false } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Placeholder.configure({ placeholder: 'Write, or type / for commands' }),
  Collaboration.configure({ document: doc, field: BODY_FIELD }),
  pageLinkNode(ctx),
  taskRefNode(ctx),
  attachmentNode,
  fileDropExtension(ctx),
  menuExtension(
    {
      name: 'slashMenu',
      label: 'Commands',
      char: '/',
      after: [' '],
      items: (query) => slashItems(query, ctx),
    },
    menu,
  ),
  menuExtension(
    {
      name: 'pageMenu',
      label: 'Pages',
      char: '[[',
      after: null,
      items: (query) => pageItems(query, ctx),
    },
    menu,
  ),
];

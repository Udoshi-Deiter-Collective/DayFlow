import type { AttachmentAttrs } from '../../../content-host/attachment-types';
import type { PageRecord } from '../../../content-host/page-types';
import type { TaskRecord } from '../../../content-host/task-types';

/** What the editor's menus and embedded items need from the Notebook. Read when used, not copied. */
export interface NotebookContext {
  readonly scope: string;
  readonly pageId: string;
  readonly pages: () => readonly PageRecord[];
  readonly tasks: () => readonly TaskRecord[];
  readonly openPage: (id: string) => void;
  /** Resolves to the new id once saved, or null when it was not. */
  readonly createPage: (title: string) => Promise<string | null>;
  readonly createTask: (text: string) => Promise<string | null>;
  /** Store a file; resolves to what the page keeps about it, or null when it was not stored. */
  readonly addFile: (file: File) => Promise<AttachmentAttrs | null>;
}

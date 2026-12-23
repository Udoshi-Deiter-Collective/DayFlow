/**
 * Names and message shapes shared by the content worker, its client and the operations module. Kept
 * free of runtime imports from the store and Yjs so the main thread does not download either.
 */

import type { AttachmentRow } from '@dayflow/store';
import type { BodyNode } from './page-body';
import type { PageRecord } from './page-types';
import type { TaskRecord } from './task-types';

export const CONTENT_OP_TYPES = [
  'tasks-list',
  'task-mutate',
  'reminder-claim',
  'scope-adopt',
  'content-export',
  'meta-read',
  'meta-write',
  'pages-list',
  'page-mutate',
  'page-read',
  'page-update',
  'pages-search',
  'page-backlinks',
  'attachment-add',
  'attachments-unused',
  'attachments-delete-unused',
] as const;
export type ContentOpType = (typeof CONTENT_OP_TYPES)[number];

const OP_SET: ReadonlySet<string> = new Set(CONTENT_OP_TYPES);
export const isContentOpType = (v: unknown): v is ContentOpType =>
  typeof v === 'string' && OP_SET.has(v);

export interface ExportedPage {
  readonly record: PageRecord;
  /** The page as editor JSON. */
  readonly body: BodyNode;
}

/** Reply to `page-read`: what the caller's copy of the body is missing. */
export interface PageBodyUpdate {
  readonly update: Uint8Array;
  readonly formatVersion: number;
}

/** Reply to `page-update`. */
export interface PageSaved {
  /** The page's details changed too, so page lists are out of date. */
  readonly recordChanged: boolean;
  /** Set when the page had moved to this scope, and the text was saved there. */
  readonly movedTo?: string;
}

/** Reply to `scope-adopt`: how many live tasks and pages moved. */
export interface ScopeAdopted {
  readonly moved: number;
  readonly pages: number;
}

export interface ContentExport {
  readonly format: 'dayflow-content';
  readonly version: 3;
  readonly exportedAt: number;
  readonly tasks: readonly TaskRecord[];
  readonly pages: readonly ExportedPage[];
  /** The stored files those pages use. A page names a file by id. */
  readonly files: readonly AttachmentRow[];
}

/** Worker input. */
export interface ContentWorkerRequest {
  readonly id: string;
  readonly type: ContentOpType;
  readonly payload: unknown;
}

/** Worker output: how the database open went, or the reply to one request. */
export type ContentWorkerMessage =
  | { readonly t: 'ready' }
  | { readonly t: 'failed'; readonly message: string }
  | { readonly t: 'res'; readonly id: string; readonly result: unknown }
  | { readonly t: 'res'; readonly id: string; readonly error: string };

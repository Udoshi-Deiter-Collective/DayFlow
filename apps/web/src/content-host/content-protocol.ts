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
  'sync-read',
  'sync-start',
  'sync-stop',
  'sync-apply',
  'sync-outgoing',
  'sync-sent',
  'sync-whole',
  'sync-files',
  'sync-deleted-files',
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

/** One Yjs update of one document. */
export interface SyncChange {
  readonly docId: string;
  readonly update: Uint8Array;
}
/** Reply to `sync-read`: the vault this device syncs a scope with, or null. */
export type SyncReading = { readonly vaultId: string; readonly position: number } | null;
/** Reply to `sync-apply`: what changed here. */
export interface SyncApplied {
  readonly tasks: boolean;
  readonly pages: boolean;
  /** Pages whose text changed. */
  readonly bodies: readonly string[];
}
/** Reply to `sync-outgoing`. `upTo` confirms these documents; null when nothing is waiting. */
export interface SyncOutgoing {
  readonly changes: readonly SyncChange[];
  readonly upTo: number | null;
  /** The last relay position applied here. */
  readonly position: number;
}
/** Reply to `sync-whole`: the document, and what it includes of the queue and of the relay. */
export interface SyncWhole {
  readonly update: Uint8Array;
  readonly upTo: number;
  readonly position: number;
}
/** Reply to `sync-files`: the files a scope's pages use, stored here or not. */
export interface SyncFiles {
  readonly present: readonly AttachmentRow[];
  readonly missing: readonly string[];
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

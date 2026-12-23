/**
 * Names and message shapes shared by the content worker, its client and the operations module. Kept
 * free of imports from the store and Yjs so the main thread does not download either.
 */

import type { TaskRecord } from './task-types';

export const CONTENT_OP_TYPES = [
  'tasks-list',
  'task-mutate',
  'reminder-claim',
  'scope-adopt',
  'content-export',
  'meta-read',
  'meta-write',
] as const;
export type ContentOpType = (typeof CONTENT_OP_TYPES)[number];

const OP_SET: ReadonlySet<string> = new Set(CONTENT_OP_TYPES);
export const isContentOpType = (v: unknown): v is ContentOpType =>
  typeof v === 'string' && OP_SET.has(v);

export interface ContentExport {
  readonly format: 'dayflow-content';
  readonly version: 1;
  readonly exportedAt: number;
  readonly tasks: readonly TaskRecord[];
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

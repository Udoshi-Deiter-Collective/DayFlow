/// <reference lib="webworker" />
/**
 * The content worker: the single writer of the content database (tasks, notes). It is separate from
 * the signal store's worker because that one is terminated on any engine or feed error, which must
 * never take the user's own writing with it. All logic lives in `content-ops.ts`.
 */

import { CONTENT_MIGRATIONS } from '@dayflow/store';
import { openOpfsDb } from '../store-host/opfs-db';
import { opfsFileStore } from './attachment-files';
import { type ContentHandler, createContentHandler } from './content-ops';
import type { ContentWorkerMessage, ContentWorkerRequest } from './content-protocol';

const post = (message: ContentWorkerMessage): void => self.postMessage(message);
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const boot = async (): Promise<ContentHandler> => {
  const db = await openOpfsDb({
    vfsName: 'dayflow-content-opfs',
    filename: '/dayflow-content.db',
    migrations: CONTENT_MIGRATIONS,
  });
  return createContentHandler(db, { now: () => Date.now() }, opfsFileStore);
};

const handler = boot();
handler.then(
  () => post({ t: 'ready' }),
  (err: unknown) => post({ t: 'failed', message: messageOf(err) }),
);

self.onmessage = (event: MessageEvent<ContentWorkerRequest>): void => {
  const { id, type, payload } = event.data;
  handler
    .then((h) => h.handle(type, payload))
    .then(
      (result) => post({ t: 'res', id, result }),
      (err: unknown) => post({ t: 'res', id, error: messageOf(err) }),
    );
};

import type { SyncLocal } from '@dayflow/sync';
import type { ContentClient } from '../../content-host/content-client';
import type {
  SyncApplied,
  SyncFiles,
  SyncOutgoing,
  SyncReading,
} from '../../content-host/content-protocol';

/** This device's content, as the sync engine sees it. */
export const createLocalPort = (
  request: ContentClient['request'],
  scope: string,
  vaultId: string,
  readBytes: (id: string) => Promise<Blob | null>,
): SyncLocal => {
  const at = { scope, vaultId };
  const files = (): Promise<SyncFiles> => request('sync-files', at);
  return {
    position: async () => {
      const state = await request<SyncReading>('sync-read', { scope });
      if (state?.vaultId !== vaultId) throw new Error('sync has stopped on this device');
      return state.position;
    },
    apply: async (changes, position) => {
      await request<SyncApplied>('sync-apply', { ...at, changes, position });
    },
    outgoing: () => request<SyncOutgoing>('sync-outgoing', at),
    sent: async (upTo, position) => {
      await request('sync-sent', { ...at, upTo, position });
    },
    whole: (docId) => request('sync-whole', { ...at, docId }),
    files: async () => {
      const { present, missing } = await files();
      return { present: present.map((a) => a.id), missing };
    },
    readFile: async (id) => {
      const details = (await files()).present.find((a) => a.id === id);
      const blob = details === undefined ? null : await readBytes(id);
      if (details === undefined || blob === null) return null;
      const { name, type } = details;
      return { name, type, bytes: new Uint8Array(await blob.arrayBuffer()) };
    },
    addFile: async (id, { name, type, bytes }) => {
      const file = new Blob([bytes as Uint8Array<ArrayBuffer>], { type });
      await request('attachment-add', { scope, id, name, type, file });
    },
  };
};

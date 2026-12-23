import { fromBase64, type SyncRemote, toBase64, type VaultRecord } from '@dayflow/sync';
import { RelayApiError, type RelayClient } from '../api/relayClient';

export interface VaultApi {
  read(): Promise<VaultRecord | null>;
  /** Create the vault, or replace the one named. */
  put(record: VaultRecord, replaces: string | null): Promise<void>;
  remove(id: string): Promise<void>;
  open(id: string): SyncRemote;
}

/** A request that never ends would keep other tabs waiting for their turn. */
const TIMEOUT_MS = 60_000;
const FILE_TIMEOUT_MS = 5 * 60_000;
const BYTES = 'application/octet-stream';

const soon = () => ({ signal: AbortSignal.timeout(TIMEOUT_MS) });
const later = () => ({ signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
const encoded = ({ doc, data }: { readonly doc: string; readonly data: Uint8Array }) => ({
  doc,
  data: toBase64(data),
});

interface ItemsReply {
  readonly items: readonly { readonly seq: number; readonly doc: string; readonly data: string }[];
  readonly lastSeq: number;
}

export const createVaultApi = (relay: Pick<RelayClient, 'request'>): VaultApi => ({
  read: async () =>
    (await relay.request<{ vault: VaultRecord | null }>('/v1/sync/vault', soon())).vault,
  put: async (record, replaces) => {
    await relay.request('/v1/sync/vault', {
      method: 'PUT',
      body: { ...record, replaces },
      ...soon(),
    });
  },
  remove: async (id) => {
    await relay.request(`/v1/sync/vault/${id}`, { method: 'DELETE', ...soon() });
  },
  open: (id) => {
    const base = `/v1/sync/${id}`;
    return {
      pull: async (after) => {
        const page = await relay.request<ItemsReply>(`${base}/items?after=${after}`, soon());
        return { ...page, items: page.items.map((i) => ({ ...i, data: fromBase64(i.data) })) };
      },
      push: (items) =>
        relay.request(`${base}/items`, {
          method: 'POST',
          body: { items: items.map(encoded) },
          ...soon(),
        }),
      snapshot: async (item, upTo) => {
        await relay.request(`${base}/snapshot`, {
          method: 'POST',
          body: { ...encoded(item), upTo },
          ...soon(),
        });
      },
      listFiles: async () =>
        (await relay.request<{ files: readonly string[] }>(`${base}/files`, soon())).files,
      getFile: async (tag) => {
        try {
          return new Uint8Array(await relay.request<ArrayBuffer>(`${base}/files/${tag}`, later()));
        } catch (err) {
          if (err instanceof RelayApiError && err.status === 404) return null;
          throw err;
        }
      },
      putFile: async (tag, data) => {
        await relay.request(`${base}/files/${tag}`, {
          method: 'PUT',
          body: data,
          headers: { 'Content-Type': BYTES },
          ...later(),
        });
      },
      deleteFile: async (tag) => {
        await relay.request(`${base}/files/${tag}`, { method: 'DELETE', ...soon() });
      },
    };
  },
});

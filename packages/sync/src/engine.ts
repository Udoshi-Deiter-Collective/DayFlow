/**
 * One sync: download and apply, then upload, then files. Storage and network are passed in.
 *
 * Changes are Yjs updates, so applying one twice or out of order is harmless. That is what makes a
 * lost reply safe: whatever was not confirmed is simply sent again.
 */

import {
  type FileDetails,
  nameTag,
  openChange,
  openFile,
  sealChange,
  sealFile,
  type VaultKeys,
} from './envelope.js';

export interface DocChange {
  readonly docId: string;
  readonly update: Uint8Array;
}
export interface Outgoing {
  /** One merged change per document. */
  readonly changes: readonly DocChange[];
  /** Files whose synced copy should go. */
  readonly deletedFiles: readonly string[];
  /** Confirms everything in this batch. Null when nothing is waiting. */
  readonly upTo: number | null;
  /** The last relay position applied here. */
  readonly position: number;
}
export interface LocalFiles {
  /** Files that pages use and this device has. */
  readonly present: readonly string[];
  /** Files that pages use and this device does not have. */
  readonly missing: readonly string[];
}

export interface SyncLocal {
  /** The last relay position applied here. */
  position(): Promise<number>;
  /** Apply changes and move the position, together or not at all. */
  apply(changes: readonly DocChange[], position: number): Promise<void>;
  outgoing(): Promise<Outgoing>;
  /** Drop what was sent; `position` also moves when nothing else came in between. */
  sent(upTo: number, position: number | null): Promise<void>;
  /** The whole document as one change; it holds everything up to `position`. */
  whole(docId: string): Promise<{ readonly update: Uint8Array; readonly position: number }>;
  files(): Promise<LocalFiles>;
  readFile(id: string): Promise<(FileDetails & { readonly bytes: Uint8Array }) | null>;
  addFile(id: string, file: FileDetails & { readonly bytes: Uint8Array }): Promise<void>;
}

export interface RemoteChange {
  readonly seq: number;
  readonly doc: string;
  readonly data: Uint8Array;
}
export interface SyncRemote {
  pull(
    after: number,
  ): Promise<{ readonly items: readonly RemoteChange[]; readonly lastSeq: number }>;
  push(items: readonly { readonly doc: string; readonly data: Uint8Array }[]): Promise<{
    readonly first: number;
    readonly last: number;
    readonly counts: Readonly<Record<string, number>>;
  }>;
  snapshot(item: { readonly doc: string; readonly data: Uint8Array }, upTo: number): Promise<void>;
  listFiles(): Promise<readonly string[]>;
  getFile(tag: string): Promise<Uint8Array | null>;
  putFile(tag: string, data: Uint8Array): Promise<void>;
  deleteFile(tag: string): Promise<void>;
}

/** Changes the relay keeps for a document before a device replaces them with one. */
export const SNAPSHOT_AT = 64;
/** The relay takes 8 MB per change; the rest is room for the encryption's own bytes. */
export const MAX_CHANGE_BYTES = 8 * 1024 * 1024;

/** A document is larger than the relay accepts. */
export class TooLargeError extends Error {
  override readonly name = 'TooLargeError';
}

const pullAll = async (local: SyncLocal, remote: SyncRemote, keys: VaultKeys): Promise<void> => {
  let position = await local.position();
  for (;;) {
    const { items, lastSeq } = await remote.pull(position);
    const last = items.at(-1);
    if (last === undefined) return;
    // Open every change before applying any, so one bad change leaves nothing half done.
    await local.apply(
      items.map((item) => openChange(keys, item)),
      last.seq,
    );
    if (last.seq >= lastSeq) return;
    position = last.seq;
  }
};

const pushAll = async (local: SyncLocal, remote: SyncRemote, keys: VaultKeys): Promise<void> => {
  const crowded = new Set<string>();
  for (;;) {
    const { changes, deletedFiles, upTo, position } = await local.outgoing();
    if (upTo === null) break;
    for (const id of deletedFiles) await remote.deleteFile(await nameTag(keys, 'file', id));
    let next: number | null = null;
    if (changes.length > 0) {
      if (changes.some((c) => c.update.length > MAX_CHANGE_BYTES)) throw new TooLargeError();
      const sealed = await Promise.all(changes.map((c) => sealChange(keys, c.docId, c.update)));
      const done = await remote.push(sealed);
      // With nothing from other devices in between, there is no need to download our own changes.
      if (done.first === position + 1) next = done.last;
      changes.forEach(({ docId }, i) => {
        if ((done.counts[sealed[i]?.doc ?? ''] ?? 0) >= SNAPSHOT_AT) crowded.add(docId);
      });
    }
    await local.sent(upTo, next);
  }
  for (const docId of crowded) {
    const { update, position } = await local.whole(docId);
    if (update.length > MAX_CHANGE_BYTES) continue;
    await remote.snapshot(await sealChange(keys, docId, update), position);
  }
};

export const syncChanges = async (
  local: SyncLocal,
  remote: SyncRemote,
  keys: VaultKeys,
): Promise<void> => {
  await pullAll(local, remote, keys);
  await pushAll(local, remote, keys);
};

/** Returns how many files this device still lacks because no other device has uploaded them. */
export const syncFiles = async (
  local: SyncLocal,
  remote: SyncRemote,
  keys: VaultKeys,
): Promise<number> => {
  const { present, missing } = await local.files();
  if (present.length === 0 && missing.length === 0) return 0;
  const stored = new Set(await remote.listFiles());
  for (const id of present) {
    if (stored.has(await nameTag(keys, 'file', id))) continue;
    const file = await local.readFile(id);
    if (file === null) continue;
    const { tag, data } = await sealFile(keys, id, file, file.bytes);
    await remote.putFile(tag, data);
  }
  let lacking = 0;
  for (const id of missing) {
    const tag = await nameTag(keys, 'file', id);
    const data = stored.has(tag) ? await remote.getFile(tag) : null;
    if (data === null) lacking += 1;
    else await local.addFile(id, openFile(keys, tag, data));
  }
  return lacking;
};

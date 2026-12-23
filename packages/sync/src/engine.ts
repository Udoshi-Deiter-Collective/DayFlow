/**
 * One sync: download and apply, then upload, then files. Storage and network are passed in.
 *
 * Changes are Yjs updates, so applying one twice or out of order is harmless. That is what makes a
 * lost reply safe: whatever was not confirmed is simply sent again.
 */

import {
  DamagedError,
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
  /** Confirms these changes. Null when nothing is waiting. */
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
  /** The oldest waiting changes, leaving out the documents in `held`. */
  outgoing(held: readonly string[]): Promise<Outgoing>;
  /** Drop what was sent of these documents; `position` also moves unless null. */
  sent(docIds: readonly string[], upTo: number, position: number | null): Promise<void>;
  /** The whole document as one change, with everything queued until `upTo` and applied until `position`. */
  whole(docId: string): Promise<{
    readonly update: Uint8Array;
    readonly upTo: number;
    readonly position: number;
  }>;
  /** Files deleted here whose synced copies should go. */
  deletedFiles(): Promise<readonly string[]>;
  fileDeleted(id: string): Promise<void>;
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

/** The relay has gone back in time, as after a restored backup. Everything must be sent again. */
export class RewoundError extends Error {
  override readonly name = 'RewoundError';
}

const pullAll = async (local: SyncLocal, remote: SyncRemote, keys: VaultKeys): Promise<void> => {
  let position = await local.position();
  for (;;) {
    const { items, lastSeq } = await remote.pull(position);
    if (lastSeq < position) throw new RewoundError();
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

/**
 * Apply every change that can be read and pass over the others. The position stays, so the damage
 * is still reported afterwards.
 */
export const takeReadable = async (
  local: SyncLocal,
  remote: SyncRemote,
  keys: VaultKeys,
): Promise<void> => {
  const position = await local.position();
  for (let after = position; ; ) {
    const { items, lastSeq } = await remote.pull(after);
    const last = items.at(-1);
    if (last === undefined) return;
    const readable = items.flatMap((item) => {
      try {
        return [openChange(keys, item)];
      } catch (err) {
        if (err instanceof DamagedError) return [];
        throw err;
      }
    });
    await local.apply(readable, position);
    if (last.seq >= lastSeq) return;
    after = last.seq;
  }
};

const pushAll = async (local: SyncLocal, remote: SyncRemote, keys: VaultKeys): Promise<void> => {
  const crowded = new Set<string>();
  /** Documents too large to send. They wait, and must not keep the others waiting. */
  const held: string[] = [];

  const push = async (
    changes: readonly DocChange[],
    upTo: number,
    position: number,
  ): Promise<void> => {
    const sealed = await Promise.all(changes.map((c) => sealChange(keys, c.docId, c.update)));
    const done = await remote.push(sealed);
    changes.forEach(({ docId }, i) => {
      if ((done.counts[sealed[i]?.doc ?? ''] ?? 0) >= SNAPSHOT_AT) crowded.add(docId);
    });
    // With nothing from other devices in between, there is no need to download our own changes.
    const next = done.first === position + 1 ? done.last : null;
    await local.sent(
      changes.map((c) => c.docId),
      upTo,
      next,
    );
  };

  for (;;) {
    const { changes, upTo, position } = await local.outgoing(held);
    if (upTo === null) break;
    const large = changes.find((c) => c.update.length > MAX_CHANGE_BYTES);
    if (large === undefined) {
      await push(changes, upTo, position);
      continue;
    }
    // Its history may be large while the document is not, once the text has been deleted again.
    const { docId } = large;
    const whole = await local.whole(docId);
    if (whole.update.length > MAX_CHANGE_BYTES) held.push(docId);
    else await push([{ docId, update: whole.update }], whole.upTo, whole.position);
  }
  for (const docId of crowded) {
    const { update, position } = await local.whole(docId);
    if (update.length > MAX_CHANGE_BYTES) continue;
    await remote.snapshot(await sealChange(keys, docId, update), position);
  }
  if (held.length > 0) throw new TooLargeError();
};

export const syncChanges = async (
  local: SyncLocal,
  remote: SyncRemote,
  keys: VaultKeys,
): Promise<void> => {
  await pullAll(local, remote, keys);
  // Before anything is sent: when the account is full, this is what makes room.
  for (const id of await local.deletedFiles()) {
    await remote.deleteFile(await nameTag(keys, 'file', id));
    await local.fileDeleted(id);
  }
  await pushAll(local, remote, keys);
};

/**
 * Downloads come first, so a full account still gets its files. A file that is damaged or cannot be
 * stored here stops neither the others nor the uploads; it is reported at the end. Returns how many files are still missing because no device has uploaded them.
 */
export const syncFiles = async (
  local: SyncLocal,
  remote: SyncRemote,
  keys: VaultKeys,
): Promise<number> => {
  const { present, missing } = await local.files();
  if (present.length === 0 && missing.length === 0) return 0;
  const stored = new Set(await remote.listFiles());
  let lacking = 0;
  let failed: unknown = null;
  for (const id of missing) {
    const tag = await nameTag(keys, 'file', id);
    const data = stored.has(tag) ? await remote.getFile(tag) : null;
    if (data === null) {
      lacking += 1;
      continue;
    }
    try {
      await local.addFile(id, openFile(keys, tag, data));
    } catch (err) {
      // Damage matters most: it decides whether the synced copy may be replaced.
      if (failed === null || err instanceof DamagedError) failed = err;
    }
  }
  try {
    for (const id of present) {
      if (stored.has(await nameTag(keys, 'file', id))) continue;
      const file = await local.readFile(id);
      if (file === null) continue;
      const { tag, data } = await sealFile(keys, id, file, file.bytes);
      await remote.putFile(tag, data);
    }
  } catch (err) {
    failed ??= err;
  }
  if (failed !== null) throw failed;
  return lacking;
};

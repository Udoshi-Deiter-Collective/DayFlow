/**
 * Sealed files, opened in this page. Whole, for a picture or a download; in parts, for video and
 * sound, which the service worker asks this page for. Keys stay in the page.
 */

import { relayClient } from '../../api/relayClient';
import type { ChatFile } from '../api';
import { CHUNK_BYTES, decryptRange } from './files';
import { fromBase64 } from './sealed';

export type Sealed = ChatFile & { readonly sealed: NonNullable<ChatFile['sealed']> };

/** The path the service worker answers itself. Nothing is there on the server. */
const MEDIA = '/sealed-media/';
/** How much one open-ended request is given: the player asks again for the rest. */
const AT_ONCE = 4 * CHUNK_BYTES;
/** A link lasts a day. A new one is fetched well before. */
const LINK_MS = 60 * 60_000;

const links = new Map<string, { at: number; url: Promise<string> }>();

function linkTo(roomId: string, fileId: string): Promise<string> {
  const known = links.get(fileId);
  if (known && Date.now() - known.at < LINK_MS) return known.url;
  const url = relayClient
    .get<{ url: string }>(
      `/v1/chat/rooms/${encodeURIComponent(roomId)}/sealed/${encodeURIComponent(fileId)}`,
    )
    .then((found) => found.url);
  url.catch(() => links.delete(fileId));
  links.set(fileId, { at: Date.now(), url });
  return url;
}

/** The plain bytes `start` to `end`, both included. */
export async function readRange(
  roomId: string,
  file: Sealed,
  start: number,
  end: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const url = await linkTo(roomId, file.id);
  return decryptRange(
    async (from, to) => {
      const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` } });
      if (!res.ok) throw new Error('The file could not be fetched');
      return new Uint8Array(await res.arrayBuffer());
    },
    fromBase64(file.sealed.key),
    { size: file.size, chunk: file.sealed.chunk },
    start,
    end,
  );
}

/** The whole file. Part by part, so that the sealed and the plain copy are never both held. */
export async function openFile(roomId: string, file: Sealed, type = file.mime): Promise<Blob> {
  const parts: Blob[] = [];
  for (let at = 0; at === 0 || at < file.size; at += file.sealed.chunk) {
    const end = Math.min(at + file.sealed.chunk, file.size) - 1;
    parts.push(new Blob([await readRange(roomId, file, at, end)]));
  }
  return new Blob(parts, { type });
}

export async function download(roomId: string, file: Sealed): Promise<void> {
  // As plain bytes, whatever it is: a download is never to be shown as part of this site.
  const url = URL.createObjectURL(await openFile(roomId, file, 'application/octet-stream'));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/* -------------------------------- streaming -------------------------------- */

const playing = new Map<string, { roomId: string; file: Sealed }>();
let isListening = false;

interface RangeQuestion {
  readonly type: 'sealed-range';
  readonly id: string;
  readonly start: number;
  readonly end: number | null;
  readonly isRanged: boolean;
}

async function answer({ data, ports }: MessageEvent<RangeQuestion>): Promise<void> {
  const [port] = ports;
  if (data?.type !== 'sealed-range' || !port) return;
  try {
    const found = playing.get(data.id);
    if (!found) return port.postMessage(null);
    const { roomId, file } = found;
    const { start } = data;
    if (start >= file.size) return port.postMessage({ size: file.size });
    const asked = data.end ?? (data.isRanged ? start + AT_ONCE - 1 : file.size - 1);
    const end = Math.min(asked, file.size - 1);
    const bytes = await readRange(roomId, file, start, end);
    port.postMessage({ size: file.size, mime: file.mime, start, bytes }, [bytes.buffer]);
  } catch {
    port.postMessage(null);
  }
}

/** Has the service worker in place before a file is first played. */
export function prepareStreaming(): void {
  void navigator.serviceWorker?.register('/push-sw.js').catch(() => undefined);
}

/**
 * An address that a video or sound element can seek in. Null where no service worker is in charge of
 * this page: then the file is opened whole.
 */
export function streamUrl(roomId: string, file: Sealed): string | null {
  const worker = globalThis.navigator?.serviceWorker;
  if (!worker?.controller) return null;
  if (!isListening) {
    worker.addEventListener('message', (event) => void answer(event));
    worker.startMessages();
    isListening = true;
  }
  playing.set(file.id, { roomId, file });
  return `${MEDIA}${encodeURIComponent(file.id)}`;
}

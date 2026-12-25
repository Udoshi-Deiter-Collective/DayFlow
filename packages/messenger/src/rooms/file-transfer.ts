import { decryptAttachment, encryptAttachment } from 'matrix-encrypt-attachment/lib/webcrypto.js';
import {
  FILE_MAX_BYTES,
  type FileSource,
  readFileSource,
  type ShownType,
  shownTypeOf,
  statedTypeOf,
} from '../chat/files.js';
import { MessengerError } from '../errors.js';
import type { TokenKeeper } from '../session/token-keeper.js';

/**
 * Files leave this device locked, and are checked before they are unlocked. The server gets bytes
 * without a name and without a type.
 *
 * The upload does not go through the SDK: its `uploadContent` puts the name of the file into the
 * address, and takes its token from a place that our token keeper does not renew in time.
 */

const UPLOAD_PATH = '/_matrix/media/v3/upload';
const DOWNLOAD_PATH = '/_matrix/client/v1/media/download';
const BYTES = 'application/octet-stream';
/** Enough to tell every type we show. */
const HEAD = 16;

/** Written as a method, so that the browser's own listener type fits it too. */
type ProgressListener = {
  listen(event: { readonly loaded: number; readonly total: number }): void;
}['listen'];

type EndListener = { listen(event?: object): void }['listen'];

/** The part of `XMLHttpRequest` that an upload needs: `fetch` reports no progress of a request. */
export interface UploadRequest {
  open(method: string, url: string): void;
  setRequestHeader(name: string, value: string): void;
  send(body: Blob): void;
  abort(): void;
  readonly status: number;
  readonly responseText: string;
  readonly upload: { onprogress: ProgressListener | null };
  onload: EndListener | null;
  onerror: EndListener | null;
  onabort: EndListener | null;
  ontimeout: EndListener | null;
}

export interface FileTransferOptions {
  readonly homeserverUrl: string;
  /** Of our own server. A file that lies anywhere else is never asked for. */
  readonly serverName: string;
  readonly tokens: Pick<TokenKeeper, 'accessToken' | 'renewAfter'>;
  /** The client has closed. */
  readonly stopped: AbortSignal;
  readonly newRequest?: () => UploadRequest;
}

export interface LockedFile {
  readonly source: FileSource;
  readonly size: number;
  readonly type: ShownType;
}

export interface FileTransfer {
  /**
   * Rejects with `file_too_large` before anything is read, with `stopped` after a stop, and with
   * `not_sent` if the server does not have the whole file.
   */
  send(
    file: Blob,
    onProgress: (step: 'locking' | 'sending', percent: number) => void,
    stop: AbortSignal,
  ): Promise<LockedFile>;
  /** Rejects with `expired`, `damaged`, `no_answer` or `stopped`. Gives out no byte of a changed file. */
  open(file: LockedFile, onProgress: (percent: number) => void, stop: AbortSignal): Promise<Blob>;
}

const jwkOf = (key: string) => ({
  ...{ kty: 'oct', alg: 'A256CTR', k: key, ext: true },
  key_ops: ['encrypt', 'decrypt'],
});
const percentOf = (done: number, all: number): number =>
  all <= 0 ? 100 : Math.min(100, Math.floor((done / all) * 100));

const isUnknownToken = (status: number, text: string): boolean => {
  if (status !== 401) return false;
  try {
    return (JSON.parse(text) as { errcode?: unknown } | null)?.errcode === 'M_UNKNOWN_TOKEN';
  } catch {
    return false;
  }
};

export function createFileTransfer(options: FileTransferOptions): FileTransfer {
  const { homeserverUrl, serverName, tokens, stopped } = options;
  const newRequest = options.newRequest ?? ((): UploadRequest => new XMLHttpRequest());
  const { origin } = new URL(homeserverUrl);
  const isOver = (stop: AbortSignal): boolean => stop.aborted || stopped.aborted;

  /** One request, with the token of the moment. Renews it once if the server does not know it. */
  const withToken = async <T extends { readonly status: number; readonly text: string }>(
    failure: 'not_sent' | 'no_answer',
    ask: (token: string) => Promise<T>,
  ): Promise<T> => {
    const first = tokens.accessToken();
    if (first === null) throw new MessengerError(failure);
    const answer = await ask(first);
    if (!isUnknownToken(answer.status, answer.text)) return answer;
    const second = await tokens.renewAfter(first);
    if (second === null) throw new MessengerError(failure);
    return ask(second);
  };

  const upload = (
    token: string,
    body: Blob,
    onPercent: (percent: number) => void,
    stop: AbortSignal,
  ): Promise<{ readonly status: number; readonly text: string }> =>
    new Promise((resolve, reject) => {
      const request = newRequest();
      const abort = (): void => request.abort();
      const end = (): void => {
        stop.removeEventListener('abort', abort);
        stopped.removeEventListener('abort', abort);
      };
      const fail = (code: 'stopped' | 'not_sent') => (): void => {
        end();
        reject(new MessengerError(code));
      };
      request.open('POST', `${origin}${UPLOAD_PATH}`);
      request.setRequestHeader('Authorization', `Bearer ${token}`);
      // No name and no type: both stand only inside the encrypted message.
      request.setRequestHeader('Content-Type', BYTES);
      request.upload.onprogress = ({ loaded, total }) => onPercent(percentOf(loaded, total));
      request.onload = () => {
        end();
        resolve({ status: request.status, text: request.responseText });
      };
      request.onerror = fail('not_sent');
      request.ontimeout = fail('not_sent');
      request.onabort = fail('stopped');
      stop.addEventListener('abort', abort);
      stopped.addEventListener('abort', abort);
      if (isOver(stop)) return fail('stopped')();
      request.send(body);
    });

  const addressOf = (text: string): string | null => {
    try {
      const { content_uri: url } = JSON.parse(text) as { readonly content_uri?: unknown };
      return typeof url === 'string' ? url : null;
    } catch {
      return null;
    }
  };
  /** The path of a file on our own server, or null. */
  const pathOf = (url: string): string | null => {
    const [, server, id] = /^mxc:\/\/([^/]+)\/([A-Za-z0-9_-]+)$/.exec(url) ?? [];
    if (server !== serverName || id === undefined) return null;
    return `${DOWNLOAD_PATH}/${encodeURIComponent(server)}/${encodeURIComponent(id)}`;
  };

  const download = async (
    path: string,
    size: number,
    onPercent: (percent: number) => void,
    signal: AbortSignal,
  ): Promise<ArrayBuffer> => {
    const answer = await withToken('no_answer', async (token) => {
      const response = await globalThis.fetch(`${origin}${path}`, {
        headers: { Authorization: `Bearer ${token}` },
        ...{ credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal },
      });
      // Only a refusal is read as text: the file itself is read below, piece by piece.
      const text = response.status === 401 ? await response.text() : '';
      return { status: response.status, text, response };
    });
    if (answer.status === 404) throw new MessengerError('expired');
    if (answer.status !== 200 || answer.response.body === null) {
      throw new MessengerError('no_answer');
    }
    const reader = answer.response.body.getReader();
    const parts: Uint8Array[] = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      // More than was sent: not ours, and not worth the memory.
      if (length > Math.min(size, FILE_MAX_BYTES)) {
        await reader.cancel().catch(() => undefined);
        throw new MessengerError('damaged');
      }
      parts.push(value);
      onPercent(percentOf(length, size));
    }
    const all = new Uint8Array(length);
    let at = 0;
    for (const part of parts) {
      all.set(part, at);
      at += part.length;
    }
    return all.buffer;
  };

  return {
    send: async (file, onProgress, stop) => {
      if (file.size > FILE_MAX_BYTES) throw new MessengerError('file_too_large');
      if (isOver(stop)) throw new MessengerError('stopped');
      onProgress('locking', 0);
      const plain = await file.arrayBuffer();
      const type = statedTypeOf(
        new Uint8Array(plain, 0, Math.min(HEAD, plain.byteLength)),
        file.type,
      );
      const { data, info } = await encryptAttachment(plain);
      if (isOver(stop)) throw new MessengerError('stopped');
      onProgress('locking', 100);

      onProgress('sending', 0);
      // As a blob, which the browser hands on in pieces and holds only once.
      const locked = new Blob([data]);
      const answer = await withToken('not_sent', (token) =>
        upload(token, locked, (percent) => onProgress('sending', percent), stop),
      );
      const url = answer.status === 200 ? addressOf(answer.text) : null;
      const source = readFileSource({
        ...{ url, key: info.key.k, iv: info.iv, sha256: info.hashes?.sha256 },
      });
      if (source === null || pathOf(source.url) === null) throw new MessengerError('not_sent');
      if (isOver(stop)) throw new MessengerError('stopped');
      onProgress('sending', 100);
      return { source, size: plain.byteLength, type };
    },

    open: async ({ source, size, type }, onProgress, stop) => {
      const path = pathOf(source.url);
      if (path === null) throw new MessengerError('damaged');
      const signal = AbortSignal.any([stop, stopped]);
      let locked: ArrayBuffer;
      try {
        locked = await download(path, size, onProgress, signal);
      } catch (error) {
        if (isOver(stop)) throw new MessengerError('stopped');
        throw error instanceof MessengerError ? error : new MessengerError('no_answer');
      }
      let plain: ArrayBuffer;
      try {
        // Compares the hash of the locked bytes first, and unlocks nothing if it differs.
        plain = await decryptAttachment(locked, {
          ...{ v: 'v2', key: jwkOf(source.key), iv: source.iv },
          hashes: { sha256: source.sha256 },
        });
      } catch {
        throw new MessengerError('damaged');
      }
      if (plain.byteLength !== size) throw new MessengerError('damaged');
      const head = new Uint8Array(plain, 0, Math.min(HEAD, plain.byteLength));
      return new Blob([plain], { type: shownTypeOf(head, type) });
    },
  };
}

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessengerError } from '../errors.js';
import { createFileTransfer, type LockedFile, type UploadRequest } from './file-transfer.js';

const SERVER = 'dayflow.test';
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4];
const HTML = [...'<!doctype html><script>alert(1)</script>'].map((c) => c.charCodeAt(0));
const blob = (bytes: readonly number[], type = ''): Blob =>
  new Blob([new Uint8Array(bytes)], { type });
const bytesOf = async (data: Blob | ArrayBuffer): Promise<readonly number[]> => [
  ...new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data),
];
const codeOf = (error: unknown): string =>
  error instanceof MessengerError ? error.code : `not ours: ${String(error)}`;

/** What the server got, and how it answers. */
interface Upload {
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: ArrayBuffer;
  readonly request: FakeRequest;
}
type Answer = { readonly status: number; readonly text: string } | 'error' | 'hang';

class FakeRequest implements UploadRequest {
  static uploads: Upload[] = [];
  static answer: (upload: Upload, count: number) => Answer = () => ({
    status: 200,
    text: JSON.stringify({ content_uri: `mxc://${SERVER}/Media${FakeRequest.uploads.length}` }),
  });
  status = 0;
  responseText = '';
  upload: UploadRequest['upload'] = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  #url = '';
  #headers: Record<string, string> = {};
  open(method: string, url: string): void {
    expect(method).toBe('POST');
    this.#url = url;
  }
  setRequestHeader(name: string, value: string): void {
    this.#headers = { ...this.#headers, [name]: value };
  }
  send(blob: Blob): void {
    // No type of its own, so that the header alone says what it is.
    expect(blob.type).toBe('');
    void this.#arrive(blob);
  }
  async #arrive(blob: Blob): Promise<void> {
    const body = await blob.arrayBuffer();
    const upload = { url: this.#url, headers: this.#headers, body, request: this };
    FakeRequest.uploads = [...FakeRequest.uploads, upload];
    const answer = FakeRequest.answer(upload, FakeRequest.uploads.length);
    queueMicrotask(() => {
      if (answer === 'hang') return;
      if (answer === 'error') return this.onerror?.();
      this.upload.onprogress?.({ loaded: body.byteLength / 2, total: body.byteLength });
      this.upload.onprogress?.({ loaded: body.byteLength, total: body.byteLength });
      this.status = answer.status;
      this.responseText = answer.text;
      this.onload?.();
    });
  }
  abort(): void {
    queueMicrotask(() => this.onabort?.());
  }
}

let token: string | null = 'first';
const renewAfter = vi.fn(async (_used: string): Promise<string | null> => {
  token = 'second';
  return token;
});
let stopped: AbortController;
let stop: AbortController;
let download: (request: Request) => Response | Promise<Response>;
let asked: Request[] = [];
const transfer = () =>
  createFileTransfer({
    ...{ homeserverUrl: 'https://matrix.test/', serverName: SERVER, stopped: stopped.signal },
    tokens: { accessToken: () => token, renewAfter },
    newRequest: () => new FakeRequest(),
  });
const steps: string[] = [];
const send = (file: Blob) =>
  transfer().send(file, (step, percent) => steps.push(`${step} ${percent}`), stop.signal);
const open = (file: LockedFile) => transfer().open(file, () => undefined, stop.signal);
const stored = (): ArrayBuffer => FakeRequest.uploads.at(-1)?.body ?? new ArrayBuffer(0);
const unknownToken = { status: 401, text: JSON.stringify({ errcode: 'M_UNKNOWN_TOKEN' }) };

beforeEach(() => {
  // The library asks `window` for the browser's cryptography.
  vi.stubGlobal('window', globalThis);
  token = 'first';
  renewAfter.mockClear();
  FakeRequest.uploads = [];
  FakeRequest.answer = (_upload, count) => ({
    status: 200,
    text: JSON.stringify({ content_uri: `mxc://${SERVER}/Media${count}` }),
  });
  [stopped, stop] = [new AbortController(), new AbortController()];
  steps.length = 0;
  asked = [];
  download = () => new Response(stored());
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    asked = [...asked, request];
    return download(request);
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('sending a file', () => {
  it('uploads locked bytes without a name and without a type', async () => {
    const file = await send(
      new File([new Uint8Array(PNG)], 'secret-name.png', { type: 'image/png' }),
    );
    const [upload] = FakeRequest.uploads;
    expect(upload?.url).toBe('https://matrix.test/_matrix/media/v3/upload');
    expect(upload?.headers).toEqual({
      Authorization: 'Bearer first',
      'Content-Type': 'application/octet-stream',
    });
    expect(upload?.body.byteLength).toBe(PNG.length);
    expect(await bytesOf(upload?.body ?? new ArrayBuffer(0))).not.toEqual(PNG);
    expect(file).toMatchObject({ size: PNG.length, type: 'image/png' });
    expect(file.source.url).toBe(`mxc://${SERVER}/Media1`);
    expect(steps).toEqual([
      ...['locking 0', 'locking 100', 'sending 0'],
      ...['sending 50', 'sending 100', 'sending 100'],
    ]);
  });

  it('states a type only for what the content shows', async () => {
    expect((await send(blob(HTML, 'image/png'))).type).toBe('application/octet-stream');
    expect((await send(blob(PNG, 'text/html'))).type).toBe('image/png');
  });

  it('refuses more than 100 MB before anything is read', async () => {
    const arrayBuffer = vi.fn();
    const large = { size: 104_857_601, type: '', arrayBuffer } as unknown as Blob;
    await expect(send(large).catch(codeOf)).resolves.toBe('file_too_large');
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(FakeRequest.uploads).toHaveLength(0);
    expect(steps).toEqual([]);
  });

  it('renews the token once after a 401, and repeats', async () => {
    FakeRequest.answer = (_upload, count) =>
      count === 1 ? unknownToken : { status: 200, text: `{"content_uri":"mxc://${SERVER}/M2"}` };
    const file = await send(blob(PNG));
    expect(renewAfter).toHaveBeenCalledExactlyOnceWith('first');
    expect(FakeRequest.uploads.map((u) => u.headers['Authorization'])).toEqual([
      'Bearer first',
      'Bearer second',
    ]);
    expect(file.source.url).toBe(`mxc://${SERVER}/M2`);
  });

  it.each([
    ['a second 401', () => unknownToken],
    ['a refusal', () => ({ status: 413, text: '{}' })],
    ['an outage', () => 'error' as const],
    ['an answer without an address', () => ({ status: 200, text: '{}' })],
    [
      'an address on another server',
      () => ({ status: 200, text: '{"content_uri":"mxc://evil.test/x"}' }),
    ],
    ['an answer that is no JSON', () => ({ status: 200, text: '<html>' })],
  ])('is not sent after %s', async (_case, answer) => {
    FakeRequest.answer = answer;
    await expect(send(blob(PNG)).catch(codeOf)).resolves.toBe('not_sent');
  });

  it('is not sent without a token, and asks nobody', async () => {
    token = null;
    await expect(send(blob(PNG)).catch(codeOf)).resolves.toBe('not_sent');
    expect(FakeRequest.uploads).toHaveLength(0);
  });

  it('stops during the upload', async () => {
    FakeRequest.answer = () => 'hang';
    const sending = send(blob(PNG)).catch(codeOf);
    await vi.waitFor(() => expect(FakeRequest.uploads).toHaveLength(1));
    stop.abort();
    await expect(sending).resolves.toBe('stopped');
  });

  it('stops when the client closes', async () => {
    FakeRequest.answer = () => 'hang';
    const sending = send(blob(PNG)).catch(codeOf);
    await vi.waitFor(() => expect(FakeRequest.uploads).toHaveLength(1));
    stopped.abort();
    await expect(sending).resolves.toBe('stopped');
  });

  it('uploads nothing after a stop before the start', async () => {
    stop.abort();
    await expect(send(blob(PNG)).catch(codeOf)).resolves.toBe('stopped');
    expect(FakeRequest.uploads).toHaveLength(0);
  });
});

describe('opening a file', () => {
  it('gives back what was sent, with a type from its content', async () => {
    const file = await send(blob(PNG, 'image/png'));
    const opened = await open(file);
    expect(await bytesOf(opened)).toEqual(PNG);
    expect(opened.type).toBe('image/png');
    expect(asked[0]?.url).toBe(
      `https://matrix.test/_matrix/client/v1/media/download/${SERVER}/Media1`,
    );
    expect(asked[0]?.headers.get('Authorization')).toBe('Bearer first');
  });

  it('hands out a page only as a download, whatever was stated', async () => {
    const file = await send(blob(HTML));
    const opened = await open({ ...file, type: 'image/png' });
    expect(opened.type).toBe('application/octet-stream');
    expect(await bytesOf(opened)).toEqual(HTML);
  });

  it.each([
    ['one changed byte', (b: Uint8Array) => b.map((byte, i) => (i === 3 ? byte ^ 1 : byte))],
    ['a missing byte', (b: Uint8Array) => b.slice(0, -1)],
    ['an added byte', (b: Uint8Array) => new Uint8Array([...b, 0])],
    ['nothing', () => new Uint8Array()],
  ])('refuses %s, and gives out no byte', async (_case, change) => {
    const file = await send(blob(PNG));
    download = () => new Response(change(new Uint8Array(stored())));
    await expect(open(file).catch(codeOf)).resolves.toBe('damaged');
  });

  it('refuses a file under another key or hash', async () => {
    const [file, other] = [await send(blob(PNG)), await send(blob(PNG))];
    download = () => new Response(FakeRequest.uploads[0]?.body ?? null);
    const mixed = { ...file, source: { ...file.source, key: other.source.key } };
    // The hash still fits, so the bytes are unlocked, but with the wrong key they are no picture.
    expect((await open(mixed)).type).toBe('application/octet-stream');
    const wrongHash = { ...file, source: { ...file.source, sha256: other.source.sha256 } };
    await expect(open(wrongHash).catch(codeOf)).resolves.toBe('damaged');
  });

  it.each([
    ['another server', 'mxc://evil.test/Media1'],
    ['a path', `mxc://${SERVER}/../../admin`],
    ['a web address', 'https://matrix.test/x'],
  ])('never asks for a file at %s', async (_case, url) => {
    const file = await send(blob(PNG));
    const moved = { ...file, source: { ...file.source, url } };
    await expect(open(moved).catch(codeOf)).resolves.toBe('damaged');
    expect(asked).toHaveLength(0);
  });

  it('says that a file is gone', async () => {
    const file = await send(blob(PNG));
    download = () => Response.json({ errcode: 'M_NOT_FOUND' }, { status: 404 });
    await expect(open(file).catch(codeOf)).resolves.toBe('expired');
  });

  it.each([
    ['an outage', () => Promise.reject(new TypeError('offline'))],
    ['a failure of the server', () => new Response('', { status: 502 })],
    ['a refusal', () => Response.json({ errcode: 'M_FORBIDDEN' }, { status: 403 })],
  ])('has no answer after %s', async (_case, answer) => {
    const file = await send(blob(PNG));
    download = answer;
    await expect(open(file).catch(codeOf)).resolves.toBe('no_answer');
  });

  it('renews the token once after a 401', async () => {
    const file = await send(blob(PNG));
    download = (request) =>
      request.headers.get('Authorization') === 'Bearer first'
        ? Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 })
        : new Response(stored());
    expect(await bytesOf(await open(file))).toEqual(PNG);
    expect(renewAfter).toHaveBeenCalledExactlyOnceWith('first');
  });

  it('stops', async () => {
    const file = await send(blob(PNG));
    download = (request) =>
      new Promise((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      });
    const opening = open(file).catch(codeOf);
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    stop.abort();
    await expect(opening).resolves.toBe('stopped');
  });
});

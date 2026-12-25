import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALLOWED_PATHS, createMatrixFetch, REFUSED_PATHS } from './matrix-fetch.js';

const HOME = 'https://matrix.test';
const AUTH = { headers: { Authorization: 'Bearer old' } };
const SYNC = `${HOME}/_matrix/client/v3/sync`;
const unknownToken = (): Response => Response.json({ errcode: 'M_UNKNOWN_TOKEN' }, { status: 401 });

const network = vi.fn<typeof fetch>();
const sentTokens = (): (string | null)[] =>
  network.mock.calls.map(([, init]) => new Headers(init?.headers).get('Authorization'));
let current: string | null = 'old';
const renewAfter = vi.fn(async (): Promise<string | null> => 'new');
let stopping = new AbortController();
const tokens = { accessToken: () => current, renewAfter };
const gate = {
  check: vi.fn(async (_body: unknown): Promise<void> => undefined),
  answered: vi.fn(),
};
const matrixFetch: typeof fetch = (...request) =>
  createMatrixFetch(HOME, tokens, stopping.signal, gate)(...request);

beforeEach(() => {
  current = 'old';
  stopping = new AbortController();
  network.mockReset().mockImplementation(async () => Response.json({}));
  renewAfter.mockReset().mockResolvedValue('new');
  gate.check.mockReset().mockResolvedValue(undefined);
  gate.answered.mockReset();
  vi.stubGlobal('fetch', network);
});
afterEach(() => vi.unstubAllGlobals());

it('sends nothing after the end, also not what the SDK sends without a token', async () => {
  stopping.abort();
  for (const init of [AUTH, {}]) {
    await expect(matrixFetch(SYNC, init)).rejects.toThrow('no_valid_token');
  }
  expect(network).not.toHaveBeenCalled();
});

describe('the paths', () => {
  it('are those of the proxy', () => {
    const conf = readFileSync(
      join(import.meta.dirname, '../../../../deploy/apache/matrix.dayflow.my.conf.example'),
      'utf8',
    );
    const rules = (access: string): string[] =>
      [
        ...conf.matchAll(
          new RegExp(`<LocationMatch "([^"]+)">\\s*Require all ${access}\\s*</LocationMatch>`, 'g'),
        ),
      ].map((m) => m[1] ?? '');
    const sources = (list: readonly RegExp[]): string[] =>
      list.map((p) => p.source.replaceAll('\\/', '/'));
    expect(rules('granted').length).toBeGreaterThan(0);
    expect(sources(ALLOWED_PATHS)).toEqual(rules('granted'));
    expect(sources(REFUSED_PATHS)).toEqual(rules('denied'));
  });

  it.each([
    '/_matrix/client/v3/voip/turnServer',
    '/_matrix/client/v3/login',
    '/_matrix/client/v3/pushers/set',
    '/_synapse/admin/v1/users',
    '/_matrix/client/v3/rooms/!a/report/$b',
    '/_matrix/client/v3/rooms/%E0%A4%A',
  ])('%s fails here', async (path) => {
    await expect(matrixFetch(HOME + path, AUTH)).rejects.toThrow('path_not_allowed');
    expect(network).not.toHaveBeenCalled();
  });

  it('let no unencrypted room event out, however the path is written', async () => {
    const send = (type: string): string => `${HOME}/_matrix/client/v3/rooms/!a/send/${type}/t1`;
    for (const type of [
      'm.room.message',
      'm%2Eroom%2Emessage',
      'm.reaction',
      'm.room.encryptedx',
    ]) {
      await expect(matrixFetch(send(type), AUTH)).rejects.toThrow('path_not_allowed');
    }
    expect(network).not.toHaveBeenCalled();
    await matrixFetch(send('m.room.encrypted'), AUTH);
    expect(network).toHaveBeenCalledOnce();
  });

  it('never leads to another origin', async () => {
    const other = 'https://other.test/_matrix/client/v3/sync';
    await expect(matrixFetch(other, AUTH)).rejects.toThrow('path_not_allowed');
    expect(network).not.toHaveBeenCalled();
  });

  it.each([
    '/_matrix/client/v1/rtc/transports',
    '/_matrix/client/unstable/org.matrix.msc4143/rtc/transports',
    '/_matrix/client/unstable/org.matrix.msc3814.v1/dehydrated_device',
  ])('%s is answered without a request', async (path) => {
    const response = await matrixFetch(HOME + path, AUTH);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ errcode: 'M_UNRECOGNIZED' });
    expect(network).not.toHaveBeenCalled();
  });
});

describe('the token', () => {
  it('of the moment is sent, and none where the SDK sends none', async () => {
    current = 'newer';
    await matrixFetch(new URL(SYNC), AUTH);
    await matrixFetch(`${HOME}/_matrix/client/versions`);
    expect(sentTokens()).toEqual(['Bearer newer', null]);
  });

  it('is renewed, and the request repeated once with the same body', async () => {
    network.mockResolvedValueOnce(unknownToken());
    const response = await matrixFetch(SYNC, { ...AUTH, method: 'POST', body: '{"a":1}' });
    expect(response.status).toBe(200);
    expect(renewAfter).toHaveBeenCalledExactlyOnceWith('old');
    expect(sentTokens()).toEqual(['Bearer old', 'Bearer new']);
    expect(network.mock.calls.map(([, init]) => init?.body)).toEqual(['{"a":1}', '{"a":1}']);
  });

  it('is never tried a third time, and the SDK sees a lost connection, not a sign-out', async () => {
    network.mockImplementation(async () => unknownToken());
    await expect(matrixFetch(SYNC, AUTH)).rejects.toThrow('no_valid_token');
    expect(network).toHaveBeenCalledTimes(2);

    renewAfter.mockResolvedValue(null);
    await expect(matrixFetch(SYNC, AUTH)).rejects.toThrow('no_valid_token');
    expect(network).toHaveBeenCalledTimes(3);
  });

  it('is not renewed for other answers, which arrive unchanged', async () => {
    for (const [status, body] of [
      [401, { flows: [] }],
      [403, { errcode: 'M_FORBIDDEN' }],
      [503, {}],
    ] as const) {
      network.mockResolvedValueOnce(Response.json(body, { status }));
      const response = await matrixFetch(SYNC, AUTH);
      expect([response.status, await response.json()]).toEqual([status, body]);
    }
    expect(renewAfter).not.toHaveBeenCalled();
  });

  it('is missing after the end: no request leaves', async () => {
    current = null;
    await expect(matrixFetch(SYNC, AUTH)).rejects.toThrow('no_valid_token');
    expect(network).not.toHaveBeenCalled();
  });
});

describe('an upload of a public identity', () => {
  const UPLOAD = `${HOME}/_matrix/client/v3/keys/device_signing/upload`;
  const init = { ...AUTH, method: 'POST', body: '{"master_key":{}}' };

  it('leaves only after the gate has seen its body, and the gate hears the answer', async () => {
    await matrixFetch(UPLOAD, init);
    expect(gate.check).toHaveBeenCalledWith(init.body);
    expect(gate.check.mock.invocationCallOrder[0]).toBeLessThan(
      network.mock.invocationCallOrder[0] ?? 0,
    );
    expect(gate.answered).toHaveBeenCalledWith(true);
  });

  it('does not leave if the gate refuses', async () => {
    gate.check.mockRejectedValue(new Error('no_new_identity'));
    await expect(matrixFetch(UPLOAD, init)).rejects.toThrow('no_new_identity');
    expect(network).not.toHaveBeenCalled();
    expect(gate.answered).not.toHaveBeenCalled();
  });

  it('tells the gate about a refusal of the server', async () => {
    network.mockResolvedValue(Response.json({ errcode: 'M_FORBIDDEN' }, { status: 403 }));
    await matrixFetch(UPLOAD, init);
    expect(gate.answered).toHaveBeenCalledWith(false);
  });

  it('is the only request the gate sees', async () => {
    await matrixFetch(`${HOME}/_matrix/client/v3/keys/signatures/upload`, init);
    await matrixFetch(SYNC, AUTH);
    expect(gate.check).not.toHaveBeenCalled();
  });
});

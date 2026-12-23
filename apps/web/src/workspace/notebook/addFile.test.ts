import { afterEach, expect, it, vi } from 'vitest';
import {
  FILE_NAME_MAX,
  isFileId,
  MAX_FILE_BYTES,
  NO_SPACE,
} from '../../content-host/attachment-types';
import type { ContentClient } from '../../content-host/content-client';
import { addFile, shortName } from './addFile';

const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock('../ui/Toast', () => ({ showToast }));

const clientWith = (request: ContentClient['request']): ContentClient =>
  ({ request }) as unknown as ContentClient;

afterEach(() => {
  showToast.mockReset();
  vi.unstubAllGlobals();
});

it('stores a file and describes it for the page', async () => {
  const request = vi.fn().mockResolvedValue(null);
  const file = new File(['abc'], 'labs.pdf', { type: 'application/pdf' });
  const attrs = await addFile(clientWith(request), 'guest', file);
  expect(attrs).toMatchObject({ name: 'labs.pdf', size: 3, width: null, height: null, alt: '' });
  expect(isFileId(attrs?.fileId)).toBe(true);
  expect(request).toHaveBeenCalledWith(
    'attachment-add',
    expect.objectContaining({ scope: 'guest', id: attrs?.fileId, file }),
  );
});

it('measures images, and treats a damaged one as a plain file', async () => {
  const bitmap = { width: 4, height: 2, close: vi.fn() };
  const decode = vi.fn().mockResolvedValueOnce(bitmap).mockRejectedValueOnce(new Error('bad'));
  vi.stubGlobal('createImageBitmap', decode);
  const client = clientWith(vi.fn().mockResolvedValue(null));
  const png = new File(['x'], 'a.png', { type: 'image/png' });
  expect(await addFile(client, 'guest', png)).toMatchObject({ width: 4, height: 2 });
  expect(await addFile(client, 'guest', png)).toMatchObject({ width: null, height: null });
  const svg = new File(['<svg/>'], 'a.svg', { type: 'image/svg+xml' });
  expect(await addFile(client, 'guest', svg)).toMatchObject({ width: null });
  expect(decode).toHaveBeenCalledTimes(2);
});

it('says why a file was not added, without naming it', async () => {
  const request = vi.fn().mockRejectedValue(new Error(NO_SPACE));
  const big = new File([new Uint8Array(MAX_FILE_BYTES + 1)], 'secret.bin');
  expect(await addFile(clientWith(request), 'guest', big)).toBeNull();
  expect(request).not.toHaveBeenCalled();
  expect(await addFile(clientWith(request), 'guest', new File(['x'], 'secret.txt'))).toBeNull();
  expect(showToast.mock.calls.map(([text]) => text)).toEqual([
    expect.stringContaining('10 MB'),
    expect.stringContaining('out of space'),
  ]);
  expect(JSON.stringify(showToast.mock.calls)).not.toContain('secret');
});

it('keeps the ending of a long name', () => {
  const short = shortName(`${'a'.repeat(400)}.docx`);
  expect(short.length).toBeLessThanOrEqual(FILE_NAME_MAX);
  expect(short.endsWith('.docx')).toBe(true);
  expect(shortName('  ')).toBe('File');
});

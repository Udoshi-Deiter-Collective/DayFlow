import { describe, expect, it } from 'vitest';
import { CHUNK_BYTES, newFileKey } from './files';
import { fromBase64, parseSealed, safeMime, toBase64 } from './sealed';

const good = {
  id: 'abc_123',
  name: 'scan.png',
  mime: 'image/png',
  size: 10,
  chunk: CHUNK_BYTES,
  key: toBase64(newFileKey()),
};

describe('a sealed file in a message', () => {
  it('is read back, key and all', () => {
    expect(parseSealed(good)).toEqual(good);
    const key = newFileKey();
    expect(fromBase64(toBase64(key))).toEqual(key);
  });

  it('never gets a type that could run script here', () => {
    for (const mime of ['text/html', 'image/svg+xml', 'application/pdf', 'video/mp4; x']) {
      expect(safeMime(mime)).toBe('application/octet-stream');
    }
    expect(parseSealed({ ...good, mime: 'text/html' })?.mime).toBe('application/octet-stream');
  });

  it('is refused when it is not what it should be', () => {
    for (const bad of [
      null,
      'x',
      { ...good, id: '../../v1/chat' },
      { ...good, name: '' },
      { ...good, size: -1 },
      { ...good, size: 1e12 },
      { ...good, chunk: 1 },
      { ...good, key: 'short' },
    ]) {
      expect(parseSealed(bad)).toBeNull();
    }
  });
});

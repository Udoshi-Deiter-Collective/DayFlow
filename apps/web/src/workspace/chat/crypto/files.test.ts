import { describe, expect, it } from 'vitest';
import { cipherSize, decryptRange, encryptFile, newFileKey } from './files';

const CHUNK = 16; // small, so that a few bytes cross chunk borders

const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => i % 251);
const read = (cipher: Uint8Array) => async (start: number, end: number) =>
  cipher.slice(start, end + 1);
const seal = async (plain: Uint8Array<ArrayBuffer>) => {
  const key = newFileKey();
  const blob = await encryptFile(new Blob([plain]), key, CHUNK);
  return { key, cipher: new Uint8Array(await blob.arrayBuffer()) };
};

describe('chunked file encryption', () => {
  it.each([0, 1, CHUNK - 1, CHUNK, CHUNK + 1, CHUNK * 3, CHUNK * 3 + 5])(
    'gives back a file of %i bytes',
    async (size) => {
      const plain = bytes(size);
      const { key, cipher } = await seal(plain);
      expect(cipher.length).toBe(cipherSize(size, CHUNK));
      const out = await decryptRange(read(cipher), key, { size, chunk: CHUNK }, 0, size - 1);
      expect(out).toEqual(plain);
    },
  );

  it('gives back any part, asking only for the chunks it needs', async () => {
    const plain = bytes(100);
    const { key, cipher } = await seal(plain);
    const asked: [number, number][] = [];
    const out = await decryptRange(
      async (start, end) => {
        asked.push([start, end]);
        return cipher.slice(start, end + 1);
      },
      key,
      { size: 100, chunk: CHUNK },
      20,
      40,
    );
    expect(out).toEqual(plain.slice(20, 41));
    // Chunks 1 and 2, each 16 bytes and a 16 byte tag.
    expect(asked).toEqual([[32, 95]]);
  });

  it('does not carry the text in the clear', async () => {
    const plain = new TextEncoder().encode('the patient is in room nine, the patient is in room');
    const { cipher } = await seal(plain);
    expect(new TextDecoder().decode(cipher)).not.toContain('patient');
  });

  it.each([
    ['a changed byte', (c: Uint8Array) => c.map((b, i) => (i === 5 ? b ^ 1 : b))],
    [
      'chunks in another order',
      (c: Uint8Array) => new Uint8Array([...c.slice(32, 64), ...c.slice(0, 32), ...c.slice(64)]),
    ],
    ['a missing end', (c: Uint8Array) => c.slice(0, 64)],
  ])('refuses %s', async (_what, damage) => {
    const size = CHUNK * 3;
    const { key, cipher } = await seal(bytes(size));
    await expect(
      decryptRange(read(damage(cipher)), key, { size, chunk: CHUNK }, 0, size - 1),
    ).rejects.toThrow();
  });

  it('refuses a claimed length that the file was not sealed with', async () => {
    const { key, cipher } = await seal(bytes(CHUNK * 3));
    await expect(
      decryptRange(read(cipher), key, { size: CHUNK * 2, chunk: CHUNK }, 0, CHUNK - 1),
    ).rejects.toThrow();
  });

  it('refuses a part outside the file', async () => {
    const { key, cipher } = await seal(bytes(10));
    await expect(
      decryptRange(read(cipher), key, { size: 10, chunk: CHUNK }, 5, 10),
    ).rejects.toThrow(RangeError);
  });

  it('makes a different key each time', () => {
    expect(newFileKey()).not.toEqual(newFileKey());
  });
});

import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { zipFiles } from './zip';

it('keeps every byte and non-English names', async () => {
  const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 251);
  const zip = await zipFiles([
    { path: 'notes.json', content: new Blob(['{"a":1}']) },
    { path: 'files/été.png', content: new Blob([bytes]) },
    { path: 'files/empty.txt', content: new Blob([]) },
  ]);
  const out = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  expect(Object.keys(out)).toEqual(['notes.json', 'files/été.png', 'files/empty.txt']);
  expect(new TextDecoder().decode(out['notes.json'])).toBe('{"a":1}');
  expect(out['files/été.png']).toEqual(bytes);
  expect(out['files/empty.txt']).toHaveLength(0);
});

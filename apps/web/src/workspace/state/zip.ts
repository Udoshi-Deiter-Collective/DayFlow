/** ZIP files for exports. Loaded only when an export contains files. */

import { Zip, ZipPassThrough } from 'fflate';

export interface ZipEntry {
  readonly path: string;
  readonly content: Blob;
}

/** The format used here cannot describe an archive of 4 GB or more. */
const MAX_TOTAL = 0xf000_0000;

/** Photos and PDFs are already compressed, so files are stored as they are, one at a time. */
export const zipFiles = async (entries: readonly ZipEntry[]): Promise<Blob> => {
  if (entries.reduce((sum, e) => sum + e.content.size, 0) > MAX_TOTAL) {
    throw new RangeError('too much to put in one ZIP file');
  }
  const parts: BlobPart[] = [];
  let failure: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failure = err;
    else parts.push(chunk as Uint8Array<ArrayBuffer>);
  });
  for (const { path, content } of entries) {
    const file = new ZipPassThrough(path);
    zip.add(file);
    file.push(new Uint8Array(await content.arrayBuffer()), true);
  }
  zip.end();
  if (failure !== null) throw failure;
  return new Blob(parts, { type: 'application/zip' });
};

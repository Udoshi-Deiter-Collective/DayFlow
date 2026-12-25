import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import type { Plugin } from 'vite';

/** Asked by every open tab. `server.mjs` sends it with `no-cache`, like every unhashed file. */
const ID_FILE = 'version.json';
/** The page of each client. Both carry the id of the build they came from. */
const PAGES = ['index.html', 'alpha/index.html'];
const PLACE = '<meta name="dayflow-build" content="dev"';

/**
 * Name a build after what it serves, for both clients together: the same content gives the same id,
 * so a rebuild without changes tells nobody about a new version. Source maps are left out, because
 * no tab runs them.
 */
function stamp(dist: string): void {
  const files = readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dist.length + 1))
    .map((path) => path.split(sep).join('/'))
    .filter((path) => path !== ID_FILE && !path.endsWith('.map'))
    .sort();
  const all = createHash('sha256');
  for (const path of files) {
    const content = createHash('sha256').update(readFileSync(join(dist, path)));
    all.update(`${path}\n${content.digest('hex')}\n`);
  }
  const id = all.digest('base64url').slice(0, 16);

  for (const path of PAGES) {
    const html = readFileSync(join(dist, path), 'utf8');
    if (!html.includes(PLACE)) throw new Error(`${path} has no place for the build id: ${PLACE}`);
    writeFileSync(join(dist, path), html.replace(PLACE, PLACE.replace('dev', id)));
  }
  writeFileSync(join(dist, ID_FILE), `{"build":"${id}"}\n`);
}

export function buildId(): Plugin {
  let dist = '';
  return {
    name: 'dayflow-build-id',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      dist = resolve(config.root, config.build.outDir);
    },
    // The public files are in place by now, and so is everything the bundler wrote.
    writeBundle: { order: 'post', sequential: true, handler: () => stamp(dist) },
  };
}

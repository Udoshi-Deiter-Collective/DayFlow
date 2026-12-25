#!/usr/bin/env node
/**
 * scripts/deploy-web-dist.mjs — puts a new build of the web app over the one that is being served.
 *
 *   node scripts/deploy-web-dist.mjs --from <new build> --to <served folder> --backup <new folder>
 *   ... --go        really copies; without it nothing is written
 *
 * People have the old version open, and it still loads its own files. So nothing is deleted, and the
 * pages come after everything they need: first all other files, then `alpha/index.html`,
 * `index.html`, and `version.json` last, because it tells open tabs that there is a new version.
 * Each file appears whole, through a temporary file beside it and a rename.
 *
 * To go back, take the backup as `--from`.
 */

import { randomBytes } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** In this order, at the end. */
const LAST = ['alpha/index.html', 'index.html', 'version.json'];
const BUILD_ID = /^[\w-]{8,64}$/;

/** Every file below, as relative paths. Anything but files and folders stops it. */
async function filesIn(folder) {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  return entries.flatMap((entry) => {
    const file = path.relative(folder, path.join(entry.parentPath, entry.name));
    if (entry.isDirectory()) return [];
    if (!entry.isFile()) throw new Error(`${file} is neither a file nor a folder`);
    return [file];
  });
}

const existing = (file) =>
  lstat(file).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });

/** Half a build must not reach anyone. Answers with its ID. */
async function checkBuild(from, files) {
  const missing = LAST.filter((file) => !files.includes(file));
  if (missing.length > 0) throw new Error(`The new build has no ${missing.join(', ')}`);
  const { build } = JSON.parse(await readFile(path.join(from, 'version.json'), 'utf8'));
  if (typeof build !== 'string' || !BUILD_ID.test(build)) throw new Error('No ID in version.json');
  for (const page of ['alpha/index.html', 'index.html']) {
    const html = await readFile(path.join(from, page), 'utf8');
    if (!html.includes(`name="dayflow-build" content="${build}"`)) {
      throw new Error(`${page} is not from the build ${build}`);
    }
    for (const [, asset] of html.matchAll(/(?:src|href)="\/(assets\/[^"]+)"/g)) {
      if (!files.includes(asset)) throw new Error(`${page} needs ${asset}, which is missing`);
    }
  }
  return build;
}

const isInside = (inner, outer) => {
  const way = path.relative(outer, inner);
  return way === '' || !(way === '..' || way.startsWith(`..${path.sep}`));
};

async function isSame(a, b) {
  const there = await existing(b);
  if (there === null) return false;
  if (!there.isFile()) throw new Error(`${b} is not a file`);
  const [one, two] = await Promise.all([readFile(a), readFile(b)]);
  return one.equals(two);
}

async function put(source, target) {
  await mkdir(path.dirname(target), { recursive: true });
  // The web server never answers with a file whose name begins with a dot.
  const name = `.${path.basename(target)}.${randomBytes(4).toString('hex')}`;
  const temporary = path.join(path.dirname(target), name);
  try {
    await copyFile(source, temporary);
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

/** Answers with what it did, or would do. `onPut` runs before each file. */
export async function deploy({ from, to, backup, isDry }, onPut = async () => {}) {
  const folders = [from, to, backup].map((folder) => path.resolve(folder));
  for (const [i, a] of folders.entries()) {
    for (const [j, b] of folders.entries()) {
      if (i !== j && isInside(a, b)) throw new Error('The three folders must be apart');
    }
  }
  const files = await filesIn(from);
  const build = await checkBuild(from, files);
  if ((await existing(path.join(to, 'index.html'))) === null) {
    throw new Error(`${to} is no build that is being served`);
  }
  if ((await existing(backup)) !== null) throw new Error(`${backup} exists already`);

  const order = [...files.filter((file) => !LAST.includes(file)).sort(), ...LAST];
  const changed = [];
  for (const file of order) {
    if (!(await isSame(path.join(from, file), path.join(to, file)))) changed.push(file);
  }
  const kept = (await filesIn(to)).filter((file) => !files.includes(file)).length;
  const report = { build, changed, same: order.length - changed.length, kept };
  if (isDry) return report;

  await cp(to, backup, { recursive: true, preserveTimestamps: true, errorOnExist: true });
  for (const file of changed) {
    await onPut(file);
    await put(path.join(from, file), path.join(to, file));
  }
  for (const file of order) {
    if (!(await isSame(path.join(from, file), path.join(to, file)))) {
      throw new Error(`${file} is not as in the new build`);
    }
  }
  return report;
}

async function main() {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      to: { type: 'string' },
      backup: { type: 'string' },
      go: { type: 'boolean', default: false },
    },
  });
  const { from, to, backup, go } = values;
  if (!from || !to || !backup) throw new Error('--from, --to and --backup are needed');
  const { build, changed, same, kept } = await deploy({ from, to, backup, isDry: !go });
  console.log(`Build ${build}: ${changed.length} files ${go ? 'copied' : 'to copy'}`);
  console.log(`${same} are the same already, ${kept} older ones stay`);
  console.log(`Last: ${changed.slice(-LAST.length).join(', ') || 'nothing'}`);
  console.log(go ? `The old build is in ${backup}` : 'Nothing was written. Add --go to do it.');
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main().catch((error) => {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  });
}

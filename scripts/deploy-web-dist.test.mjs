/** node --test scripts/deploy-web-dist.test.mjs — on temporary folders. */

import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { deploy } from './deploy-web-dist.mjs';

let root;
const at = (...parts) => path.join(root, ...parts);
const write = async (file, text) => {
  await mkdir(path.dirname(at(file)), { recursive: true });
  await writeFile(at(file), text);
};
const page = (build, asset) =>
  `<meta name="dayflow-build" content="${build}" /><script src="/assets/${asset}"></script>`;
const makeBuild = async (folder, build, asset) => {
  await write(`${folder}/assets/${asset}`, `code of ${build}`);
  await write(`${folder}/favicon.ico`, 'the same');
  await write(`${folder}/alpha/board.js`, `board of ${build}`);
  await write(`${folder}/alpha/index.html`, page(build, asset));
  await write(`${folder}/index.html`, page(build, asset));
  await write(`${folder}/version.json`, `{"build":"${build}"}\n`);
};
const contentOf = async (folder) => {
  const entries = await readdir(at(folder), { recursive: true, withFileTypes: true });
  const files = entries.filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  const pairs = files.map(async (f) => [path.relative(at(folder), f), await readFile(f, 'utf8')]);
  return Object.fromEntries((await Promise.all(pairs)).sort(([a], [b]) => (a < b ? -1 : 1)));
};
const run = (more = {}, onPut) =>
  deploy({ from: at('new'), to: at('live'), backup: at('backup'), isDry: false, ...more }, onPut);

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'dayflow-deploy-'));
  await makeBuild('live', 'old-build-1', 'main-old.js');
  await makeBuild('new', 'new-build-2', 'main-new.js');
});
afterEach(() => rm(root, { recursive: true, force: true }));

test('the pages come last, the version at the very end, and old files stay', async () => {
  const before = await contentOf('live');
  const order = [];
  const { build, same, kept } = await run({}, async (file) => {
    order.push(file);
    // Whoever loads a page now gets one whose files are all there.
    const live = await contentOf('live');
    const asset = live['index.html'].match(/assets\/[^"]+/)[0];
    assert.ok(asset in live);
  });
  assert.deepEqual([build, same, kept], ['new-build-2', 1, 1]);
  assert.deepEqual(order, [
    'alpha/board.js',
    'assets/main-new.js',
    'alpha/index.html',
    'index.html',
    'version.json',
  ]);
  const after = await contentOf('live');
  assert.deepEqual(after, {
    ...(await contentOf('new')),
    'assets/main-old.js': 'code of old-build-1',
  });
  assert.deepEqual(await contentOf('backup'), before);
});

test('a dry run writes nothing', async () => {
  const before = await contentOf('.');
  const { changed } = await run({ isDry: true });
  assert.equal(changed.length, 5);
  assert.deepEqual(await contentOf('.'), before);
});

test('the backup leads back', async () => {
  const before = await contentOf('live');
  await run();
  await run({ from: at('backup'), backup: at('backup-2') });
  assert.deepEqual(await contentOf('live'), {
    ...before,
    'assets/main-new.js': 'code of new-build-2',
  });
});

test('after a stop in the middle the old pages stay, and a second run finishes', async () => {
  const stop = async (file) => {
    if (file === 'index.html') throw new Error('stopped');
  };
  await assert.rejects(run({}, stop), /stopped/);
  const half = await contentOf('live');
  assert.match(half['index.html'], /old-build-1/);
  assert.match(half['version.json'], /old-build-1/);
  await run({ backup: at('backup-2') });
  assert.match((await contentOf('live'))['version.json'], /new-build-2/);
});

test('refuses what could harm the site, before anything is written', async () => {
  const before = await contentOf('live');
  const refuses = (pattern, more) => assert.rejects(run(more), pattern);
  await refuses(/must be apart/, { from: at('live') });
  await refuses(/must be apart/, { backup: at('live/backup') });
  await refuses(/is no build/, { to: at('elsewhere') });
  await refuses(/exists already/, { backup: at('new-and-old'), ...(await makeFolder()) });
  await write('new/version.json', '{"build":"other-build"}');
  await refuses(/is not from the build other-build/);
  await write('new/version.json', '{"build":"new-build-2"}');
  await rm(at('new/assets/main-new.js'));
  await refuses(/needs assets\/main-new.js/);
  await rm(at('new/version.json'));
  await refuses(/has no version.json/);
  await symlink(at('live/index.html'), at('new/version.json'));
  await refuses(/neither a file nor a folder/);
  assert.deepEqual(await contentOf('live'), before);
});
const makeFolder = async () => {
  await mkdir(at('new-and-old'));
  return {};
};

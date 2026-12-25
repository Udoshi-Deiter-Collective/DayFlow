import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'vite';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { buildId } from './build-id.ts';

/** A small site with the layout of the real one: a bundled page and a plain one. */
let root: string;
const put = (path: string, text: string): void => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
const page = (script: string): string =>
  `<html><head><meta name="dayflow-build" content="dev" /></head><body>${script}</body></html>`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'dayflow-build-id-'));
  put('index.html', page('<script type="module" src="/main.js"></script>'));
  put('main.js', 'console.log("workspace");');
  put('public/alpha/index.html', page('<script src="board.js"></script>'));
  put('public/alpha/board.js', 'console.log("alpha");');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const run = async (): Promise<string> => {
  await build({
    root,
    configFile: false,
    logLevel: 'silent',
    build: { sourcemap: true },
    plugins: [buildId()],
  });
  const text = readFileSync(join(root, 'dist/version.json'), 'utf8');
  const { build: id } = JSON.parse(text) as { build: string };
  expect(text).toBe(`{"build":"${id}"}\n`);
  expect(id).toMatch(/^[\w-]{16}$/);
  for (const file of ['dist/index.html', 'dist/alpha/index.html']) {
    expect(readFileSync(join(root, file), 'utf8')).toContain(
      `<meta name="dayflow-build" content="${id}"`,
    );
  }
  return id;
};

it('keeps the id when nothing changed', async () => {
  const first = await run();
  expect(await run()).toBe(first);
  put('main.js', '/* only a comment */ console.log("workspace");');
  expect(await run()).toBe(first);
});

it('changes the id when either client changed', async () => {
  const first = await run();
  put('main.js', 'console.log("workspace 2");');
  const second = await run();
  put('public/alpha/board.js', 'console.log("alpha 2");');
  const third = await run();
  expect(new Set([first, second, third]).size).toBe(3);
});

it('fails the build when a page has no place for the id', async () => {
  put('public/alpha/index.html', '<html></html>');
  await expect(run()).rejects.toThrow('alpha/index.html');
});

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { scanFileContent, scanPackageManifest, scanRepository } from './check-no-bridges.mjs';

const SCRIPT = fileURLToPath(new URL('./check-no-bridges.mjs', import.meta.url));

function makeTempRepo(t, files) {
  const root = mkdtempSync(join(tmpdir(), 'no-bridges-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

test('passes a clean repository with synthetic Mai seam', (t) => {
  const root = makeTempRepo(t, {
    'package.json': JSON.stringify({ name: 'dayflow', dependencies: { react: '19.3.1' } }),
    'apps/web/src/workspace/glance/wearable/maiAdapter.ts':
      'export const MAI_SEAM = { mode: "synthetic", aiChatOnly: true };\n',
  });
  const res = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /DF-172 bridge guard clean/);
});

test('fails when a banned bridge package is added to package.json', (t) => {
  const root = makeTempRepo(t, {
    'package.json': JSON.stringify({
      name: 'dayflow',
      dependencies: { '@whiskeysockets/baileys': '6.0.0' },
    }),
  });
  const res = scanRepository(root);
  assert.equal(res.violations.length, 1);
  assert.match(res.violations[0], /baileys/);
});

test('fails on browser session-cookie harvesting API', () => {
  const hits = scanFileContent(
    'apps/web/src/bad.ts',
    'const cookies = await chrome.cookies.getAll({ domain: "messenger.com" });',
  );
  assert.equal(hits.length, 1);
  assert.match(hits[0], /browser-cookie-harvest/);
});

test('fails on external messaging session-cookie env or literal', () => {
  const hits = scanFileContent('services/relay/src/bad.ts', 'const c = process.env.FB_COOKIE;');
  assert.equal(hits.length, 1);
  assert.match(hits[0], /messenger-session-cookie/);
});

test('fails on <all_urls> browser extension manifest', () => {
  const hits = scanFileContent(
    'apps/web/manifest.json',
    '{"manifest_version": 3, "host_permissions": ["<all_urls>"]}',
  );
  assert.equal(hits.length, 1);
  assert.match(hits[0], /all-urls-extension-manifest/);
});

test('fails on mautrix docker compose bridge configuration', () => {
  const hits = scanFileContent(
    'deploy/docker/docker-compose.yml',
    'image: dock.mau.dev/mautrix/whatsapp:latest',
  );
  assert.equal(hits.length, 1);
  assert.match(hits[0], /mautrix-docker-image/);
});

test('scanPackageManifest catches meta-glasses-api dependency', () => {
  const hits = scanPackageManifest('apps/web/package.json', {
    devDependencies: { 'meta-glasses-api': '1.0.0' },
  });
  assert.equal(hits.length, 1);
  assert.match(hits[0], /meta-glasses-api/);
});

const hitsIn = (t, files) =>
  scanRepository(makeTempRepo(t, { 'package.json': '{"name":"x"}', ...files })).violations;

for (const [what, code] of [
  ['a dynamic import', "const b = await import('baileys');"],
  ['a dynamic import with a comment', "import(/* @vite-ignore */ 'whatsapp-web.js');"],
  ['a bare import', "import 'fca-unofficial';"],
  ['a path inside the package', "import { x } from '@whiskeysockets/baileys/lib/x';"],
  ['a fork under another scope', "export * from '@someone/baileys';"],
  ['require', "const b = require ( 'facebook-chat-api' );"],
  ['require.resolve', 'require.resolve("ws3-fca")'],
  ['cookies in brackets', "chrome['cookies'].getAll({});"],
  ['cookies behind ?.', 'globalThis.browser?.cookies?.get({});'],
  ['destructured cookies', 'const { runtime, cookies: jar } = chrome;'],
  ['cookies kept in a variable', 'const jar = chrome.cookies;'],
  ['a Messenger cookie by name', "jar.get('c_user')"],
  ['a broad pattern in a script', "matches: ['*://*/*']"],
]) {
  test(`fails on ${what}`, (t) => {
    assert.equal(hitsIn(t, { 'apps/web/src/bad.ts': code }).length, 1);
  });
}

for (const [what, manifest] of [
  ['an npm alias', { dependencies: { chat: 'npm:@whiskeysockets/baileys@6.0.0' } }],
  ['a git address', { dependencies: { chat: 'github:WhiskeySockets/Baileys#main' } }],
  ['an override', { pnpm: { overrides: { ws: 'npm:baileys@6' } } }],
]) {
  test(`fails on ${what} in package.json`, (t) => {
    assert.equal(hitsIn(t, { 'apps/web/package.json': JSON.stringify(manifest) }).length, 1);
  });
}

for (const [what, part] of [
  ['host_permissions', { host_permissions: ['*://*/*'] }],
  ['optional_host_permissions', { optional_host_permissions: ['https://*/*'] }],
  ['permissions of version 2', { permissions: ['tabs', 'http://*/*'] }],
  ['matches of a content script', { content_scripts: [{ matches: ['https://*.com/*'] }] }],
  ['the cookies permission', { permissions: ['cookies'] }],
]) {
  test(`fails on an extension with ${what}`, (t) => {
    const json = JSON.stringify({ manifest_version: 3, ...part }, null, 2);
    assert.equal(hitsIn(t, { 'tools/extension/manifest.json': json }).length, 1);
  });
}

test('document.cookie is forbidden in an extension, and only there', (t) => {
  const code = 'send(document.cookie);';
  const hits = hitsIn(t, {
    'apps/ext/manifest.json': '{"manifest_version":3,"host_permissions":["https://a.example/*"]}',
    'apps/ext/src/content.js': code,
    'apps/web/src/notice.ts': code,
  });
  assert.equal(hits.length, 1);
  assert.match(hits[0], /apps\/ext\/src\/content\.js/);
});

test('fails on the lockfile and on Python requirements', (t) => {
  for (const [file, content] of [
    ['pnpm-lock.yaml', "packages:\n\n  '@whiskeysockets/baileys@6.7.0':\n    resolution: {}\n"],
    ['pnpm-lock.yaml', 'packages:\n\n  whatsapp-web.js@1.26.0:\n    resolution: {}\n'],
    ['services/ai/requirements.txt', 'fastapi==0.1\nmautrix[all]>=0.20\n'],
    ['services/ai/requirements-dev.txt', 'fbchat~=1.9\n'],
    ['services/ai/pyproject.toml', '[project]\ndependencies = ["mautrix>=0.20"]\n'],
    ['services/ai/bot.py', 'from mautrix.client import Client\n'],
  ]) {
    assert.equal(hitsIn(t, { [file]: content }).length, 1, `${file}: ${content}`);
  }
});

test('raises no false alarm', (t) => {
  const hits = hitsIn(t, {
    'package.json': JSON.stringify({
      dependencies: { 'baileys-irish-cream': '1.0.0', 'not-mautrix': '1.0.0' },
    }),
    'pnpm-lock.yaml': 'packages:\n\n  baileys-irish-cream@1.0.0:\n    resolution: {}\n',
    'services/ai/requirements.txt': 'fastapi\n# no mautrix here\n',
    'apps/web/src/a.ts':
      "import { x } from './baileys-notes';\nconst q = \"sb='x'\";\nreq.cookies.get('sid');\ndocument.cookie;",
    'apps/web/public/manifest.json': '{"name":"DayFlow","permissions":["cookies"]}',
    'apps/ext/manifest.json': '{"manifest_version":3,"host_permissions":["https://a.example/*"]}',
  });
  assert.deepEqual(hits, []);
});

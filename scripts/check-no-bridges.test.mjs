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

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { reference } from './design-output.mjs';
import { collectScanFiles, scanRawColors, scanTokenReferences } from './scan-raw-colors.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
test('canonical guide has one generated block, nine sections and working references', () => {
  const guide = readFileSync(join(root, 'DESIGN.md'), 'utf8');
  assert.equal(reference(guide), guide);
  assert.deepEqual(
    [...guide.matchAll(/^# (\d+)\. /gm)].map((m) => Number(m[1])),
    [1, 2, 3, 4, 5, 6, 7, 8, 9],
  );
  assert.equal(guide.match(/^\| UI role \|/gm)?.length, 1);
  assert.throws(() => reference(guide + guide));
  for (const [, target, anchor] of guide.matchAll(/\]\(([^#)]+)(?:#([^)]+))?\)/g)) {
    const file = resolve(root, target);
    assert.ok(existsSync(file), target);
    if (anchor) assert.ok(readFileSync(file, 'utf8').includes('id="' + anchor + '"'), anchor);
  }
});
test('alpha CSS, canvas JS and markup are included and reject literals or unknown tokens', () => {
  const files = collectScanFiles();
  const temp = mkdtempSync(join(tmpdir(), 'wh-theme-'));
  try {
    for (const [name, body] of Object.entries({
      'orbit.js': "ctx.fillStyle='#112233';",
      'orbit.css': 'body{color:#112233}',
      'index.html': '<meta name="theme-color" content="#112233">',
    })) {
      assert.ok(files.includes(join(root, 'apps/web/public/alpha', name)), name);
      const fixture = join(temp, name);
      writeFileSync(fixture, body + '\n/* var(--wh-unknown-color) */');
      assert.equal(scanRawColors([fixture]).length, 1);
      assert.equal(scanTokenReferences([fixture], []).length, 1);
    }
    const canvas = join(temp, 'canvas.js');
    writeFileSync(canvas, "ctx.strokeStyle = 'orange';");
    assert.equal(scanRawColors([canvas]).length, 1);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

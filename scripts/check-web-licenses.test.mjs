import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { avoidsAgpl, licencesOf } from './check-web-licenses.mjs';

const SCRIPT = fileURLToPath(new URL('./check-web-licenses.mjs', import.meta.url));

/**
 * Runs the gate on a tree where the web app uses a workspace package, which uses `matrix-js-sdk`,
 * then `middle`, then `deep`.
 */
function run(t, { deep = { license: 'MIT' }, sdk = 'matrix-js-sdk', webUses = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'web-licenses-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const install = (name, manifest) => {
    const dir = join(root, 'node_modules', '.pnpm', `${name}@1.0.0`, 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, ...manifest }));
  };
  install(sdk, { license: 'Apache-2.0' });
  install('middle', { license: 'MIT' });
  install('deep', deep);
  const web = webUses
    ? "    dependencies:\n      '@dayflow/messenger':\n        specifier: workspace:*\n        version: link:../../packages/messenger\n"
    : '    devDependencies: {}\n';
  writeFileSync(
    join(root, 'pnpm-lock.yaml'),
    `lockfileVersion: '9.0'

importers:

  apps/web:
${web}
  packages/messenger:
    dependencies:
      ${sdk}:
        specifier: 1.0.0
        version: 1.0.0

packages:

snapshots:

  ${sdk}@1.0.0:
    dependencies:
      middle: 1.0.0

  middle@1.0.0:
    dependencies:
      deep: 1.0.0

  deep@1.0.0: {}
`,
  );
  const { status, stderr } = spawnSync(process.execPath, [SCRIPT], { cwd: root, encoding: 'utf8' });
  return { status, stderr };
}

test('passes a clean tree', (t) => {
  assert.equal(run(t).status, 0);
});

test('finds an AGPL package three levels deep', (t) => {
  const { status, stderr } = run(t, { deep: { license: 'AGPL-3.0-only' } });
  assert.equal(status, 1);
  assert.match(stderr, /deep@1\.0\.0: AGPL-3\.0-only/);
});

test('refuses a package without a readable licence', (t) => {
  for (const deep of [{}, { license: 'UNLICENSED' }, { license: 'SEE LICENSE IN x' }]) {
    const { status, stderr } = run(t, { deep });
    assert.equal(status, 1);
    assert.match(stderr, /deep@1\.0\.0: no readable licence/);
  }
});

test('fails when it looks in the wrong place', (t) => {
  for (const tree of [{ webUses: false }, { sdk: 'other-sdk' }]) {
    const { status, stderr } = run(t, tree);
    assert.equal(status, 1);
    assert.match(stderr, /wrong place/);
  }
});

test('reads SPDX expressions', () => {
  for (const ok of ['MIT', '(MIT OR AGPL-3.0)', 'AGPL-3.0 OR (MIT AND ISC)']) {
    assert.equal(avoidsAgpl(ok), true, ok);
  }
  for (const bad of [
    'AGPL-3.0',
    'agpl-3.0-or-later',
    'GNU Affero General Public License v3',
    '(MIT AND AGPL-3.0)',
    'MIT AND (ISC AND AGPL-3.0-only)',
    'AGPL-3.0 WITH some-exception',
    '(MIT OR AGPL-3.0',
    'MIT/AGPL-3.0',
  ]) {
    assert.equal(avoidsAgpl(bad), false, bad);
  }
});

test('reads the old forms of the field', () => {
  assert.deepEqual(licencesOf({ licenses: [{ type: 'MIT' }, { type: 'AGPL-3.0' }] }), [
    'MIT',
    'AGPL-3.0',
  ]);
  assert.deepEqual(licencesOf({ license: { type: 'MIT' } }), ['MIT']);
  assert.equal(licencesOf({ licenses: [] }), null);
});

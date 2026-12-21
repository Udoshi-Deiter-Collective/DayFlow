/**
 * node --test scripts/check-orphaned-actions.test.mjs — the BOARD-07 gate against fixture trees.
 * Each case writes a tiny workspace plus its own registry module, so the test does not depend on
 * a built @dayflow/ui.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-orphaned-actions.mjs');
const roots = [];

after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const ACTIONS = [
  { id: 'widget:pin', group: 'widget' },
  { id: 'topic:mute24h', group: 'widget' },
  { id: 'view:saved', group: 'nav' },
];
const GROUPS = ['nav', 'widget'];

const HANDLERS = {
  nav: "export const useNavHandlers = () => ({ 'view:saved': () => {} });\n",
  widget:
    "export const useWidgetHandlers = () => ({ 'widget:pin': () => {}, 'topic:mute24h': () => {} });\n",
};

/** Build a fixture repo; `files` maps repo-relative paths to contents (null deletes a default). */
function fixture(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'df-orphan-'));
  roots.push(root);
  const defaults = {
    'registry.mjs': `export const ALL_ACTIONS = ${JSON.stringify(ACTIONS)};\nexport const ACTION_GROUP_FILES = ${JSON.stringify(GROUPS)};\n`,
    'apps/web/src/workspace/actions/handlers/nav.ts': HANDLERS.nav,
    'apps/web/src/workspace/actions/handlers/widget.ts': HANDLERS.widget,
    'apps/web/src/workspace/overview/Deck.tsx':
      'export const Deck = () => <button data-action="widget:pin" onClick={() => dispatch(\'widget:pin\')} />;\n',
  };
  for (const [path, content] of Object.entries({ ...defaults, ...files })) {
    if (content === null) continue;
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  }
  return root;
}

function run(root) {
  return spawnSync(
    process.execPath,
    [SCRIPT, '--root', root, '--registry', join(root, 'registry.mjs')],
    {
      encoding: 'utf8',
    },
  );
}

test('a registered data-action passes', () => {
  const result = run(fixture());
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /clean: 3 actions handled across 2 groups, 1 data-action/);
});

test('an unregistered data-action fails, naming file and line', () => {
  const root = fixture({
    'apps/web/src/workspace/overview/Deck.tsx':
      '// header\nexport const Deck = () => <button data-action="widget:explode" />;\n',
  });
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /apps\/web\/src\/workspace\/overview\/Deck\.tsx:2 data-action="widget:explode" is not a registered action/,
  );
});

test('a braced string data-action is checked too', () => {
  const root = fixture({
    'apps/web/src/workspace/overview/Deck.tsx':
      "export const Deck = () => <button data-action={'nope:nope'} />;\n",
  });
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /data-action="nope:nope"/);
});

test('a registry group without a handler file fails', () => {
  const root = fixture({ 'apps/web/src/workspace/actions/handlers/nav.ts': null });
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing handler file for group "nav"/);
  // The id it owned is now unreachable as well.
  assert.match(result.stderr, /orphaned action view:saved/);
});

test('a direct mutator call in a component fails', () => {
  const root = fixture({
    'apps/web/src/workspace/overview/X.tsx':
      'export const X = ({ id }) => <button onClick={() => togglePinWatch(id)} />;\n',
  });
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /apps\/web\/src\/workspace\/overview\/X\.tsx:1 calls togglePinWatch\(\) directly/,
  );
});

test('the same call inside workspace/state/ or workspace/actions/ is allowed', () => {
  const root = fixture({
    'apps/web/src/workspace/state/store.tsx': 'const a = () => togglePinWatch(id);\n',
    'apps/web/src/workspace/actions/handlers/widget.ts': `${HANDLERS.widget}const b = () => applyPreset('focus');\n`,
  });
  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
});

test('a registry id no handler names fails as orphaned', () => {
  const root = fixture({
    'apps/web/src/workspace/actions/handlers/widget.ts':
      "export const useWidgetHandlers = () => ({ 'widget:pin': () => {} });\n",
  });
  const result = run(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /orphaned action topic:mute24h/);
});

test('test files are not scanned for mutator calls', () => {
  const root = fixture({
    'apps/web/src/workspace/overview/X.test.ts': 'togglePrivacy();\n',
  });
  assert.equal(run(root).status, 0);
});

test('a missing registry build fails with a build hint', () => {
  const root = fixture();
  const result = spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /pnpm --filter @dayflow\/ui build/);
});

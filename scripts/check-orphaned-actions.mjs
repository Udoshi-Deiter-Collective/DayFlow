#!/usr/bin/env node
/**
 * scripts/check-orphaned-actions.mjs — the BOARD-07 orphaned-action gate behind `pnpm check:actions`.
 *
 * The typed action registry in `@dayflow/ui` is the single source of truth for every user action
 * (D-18). tsc already proves every registry id has a handler (`satisfies Record<ActionId, …>` in
 * ActionDispatchProvider). This script catches what the type system cannot see:
 *
 *   (a) reachable  — every registry id's literal appears in a handler file under
 *                    apps/web/src/workspace/actions/handlers/ (the ⌘K palette renders ALL_ACTIONS,
 *                    so a handled id is palette-reachable by construction);
 *   (b) registered — every literal `data-action="…"` in the workspace (and packages/ui/src) names
 *                    a registered id;
 *   (c) dispatched — no component calls a discrete board mutator directly; only workspace/state/
 *                    (which defines them) and workspace/actions/ (the handlers) may;
 *   (d) grouped    — every registry group file has its handler file.
 *
 * Reads the BUILT registry (packages/ui/dist/actions/registry.js), so CI builds @dayflow/ui first.
 * Options (for tests): `--root <dir>` scans another tree; `--registry <file>` loads another
 * registry module exporting ALL_ACTIONS and ACTION_GROUP_FILES. Exit 1 on any failure.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Discrete board mutators that must go through `dispatch` (D-18). Continuous dials are allowed. */
const FORBIDDEN_CALL =
  /\b(togglePinWatch|muteTopic24h|unmuteTopic|snoozeWatch|unsnoozeWatch|shelveWatch|unshelveWatch|setWatchPrivate|togglePrivacy|applyPreset|saveKeyboardPrefs|saveStageView)\(/g;

/** Literal data-action values: `data-action="x"`, `data-action='x'`, `data-action={'x'}`. */
const DATA_ACTION = /data-action=(?:"([^"]*)"|'([^']*)'|\{\s*(["'`])([^"'`]*)\3\s*\})/g;

const SOURCE_FILE = /\.(ts|tsx|mjs|js)$/;
const TEST_FILE = /\.test\.(ts|tsx|mjs|js)$/;

function parseArgs(argv) {
  const opts = { root: REPO_ROOT, registry: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--root' && argv[i + 1]) opts.root = resolve(argv[++i]);
    else if (arg === '--registry' && argv[i + 1]) opts.registry = resolve(argv[++i]);
  }
  opts.registry ??= join(opts.root, 'packages', 'ui', 'dist', 'actions', 'registry.js');
  return opts;
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (SOURCE_FILE.test(name)) out.push(path);
  }
  return out;
}

const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const posix = (path) => path.split(sep).join('/');

async function loadRegistry(file) {
  if (!existsSync(file)) {
    console.error(
      `FAIL: registry not found at ${file}. Build it first: pnpm --filter @dayflow/ui build`,
    );
    process.exit(1);
  }
  const mod = await import(pathToFileURL(file).href);
  if (!Array.isArray(mod.ALL_ACTIONS) || !Array.isArray(mod.ACTION_GROUP_FILES)) {
    console.error(`FAIL: ${file} does not export ALL_ACTIONS and ACTION_GROUP_FILES.`);
    process.exit(1);
  }
  return { actions: mod.ALL_ACTIONS, groups: mod.ACTION_GROUP_FILES };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { actions, groups } = await loadRegistry(opts.registry);
  const ids = new Set(actions.map((a) => a.id));

  const workspace = join(opts.root, 'apps', 'web', 'src', 'workspace');
  const handlersDir = join(workspace, 'actions', 'handlers');
  const scanned = [...walk(workspace), ...walk(join(opts.root, 'packages', 'ui', 'src'))].filter(
    (f) => !TEST_FILE.test(f),
  );
  const rel = (f) => posix(relative(opts.root, f));
  const errors = [];

  // (d) one handler file per registry group.
  for (const group of groups) {
    if (!existsSync(join(handlersDir, `${group}.ts`))) {
      errors.push(
        `missing handler file for group "${group}": apps/web/src/workspace/actions/handlers/${group}.ts`,
      );
    }
  }

  // (a) every registry id appears as a literal in a handler file.
  const handlerText = walk(handlersDir)
    .filter((f) => !TEST_FILE.test(f))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  for (const id of ids) {
    const literal = new RegExp(`(["'\`])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`);
    if (!literal.test(handlerText)) errors.push(`orphaned action ${id}: no handler names it`);
  }

  let dataActions = 0;
  for (const file of scanned) {
    const text = readFileSync(file, 'utf8');

    // (b) every literal data-action is registered.
    for (const match of text.matchAll(DATA_ACTION)) {
      dataActions += 1;
      const value = match[1] ?? match[2] ?? match[4] ?? '';
      if (!ids.has(value)) {
        errors.push(
          `${rel(file)}:${lineOf(text, match.index)} data-action="${value}" is not a registered action`,
        );
      }
    }

    // (c) no direct discrete mutator calls outside state/ and actions/.
    const path = rel(file);
    const allowed =
      path.startsWith('apps/web/src/workspace/state/') ||
      path.startsWith('apps/web/src/workspace/actions/');
    if (allowed) continue;
    for (const match of text.matchAll(FORBIDDEN_CALL)) {
      errors.push(
        `${path}:${lineOf(text, match.index)} calls ${match[1]}() directly; dispatch its registry action instead`,
      );
    }
  }

  if (errors.length > 0) {
    console.error(`Orphaned-action gate (BOARD-07): ${errors.length} failure(s)`);
    for (const error of errors) console.error(`  FAIL: ${error}`);
    process.exit(1);
  }
  console.log(
    `Orphaned-action gate (BOARD-07) clean: ${ids.size} actions handled across ${groups.length} groups, ` +
      `${dataActions} data-action attribute(s) registered, ${scanned.length} file(s) scanned, ` +
      'no direct mutator calls.',
  );
}

await main();

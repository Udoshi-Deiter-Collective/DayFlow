#!/usr/bin/env node
/**
 * scripts/check-no-postinstall.mjs — PRD 17.1 T-3: "no postinstall scripts in runtime deps".
 *
 * `.npmrc` (`enable-pre-post-scripts=false`) and `pnpm-workspace.yaml` (empty `onlyBuiltDependencies`)
 * already prevent such a script from EXECUTING. This checker makes the PRESENCE of one a named,
 * reviewable FAILURE rather than a silent skip — so a maintainer can never add an `onlyBuiltDependencies`
 * allowlist entry without first seeing, in a failing check, exactly what script it would unlock.
 *
 * It reports two distinct problems, both as failures:
 *   1. A runtime-reachable dependency that declares a non-empty preinstall/install/postinstall/prepare
 *      script and is NOT in `onlyBuiltDependencies` — prints the package, version, and script body.
 *   2. A STALE `onlyBuiltDependencies` entry — a package named in the allowlist that no longer declares
 *      any such script. A standing permission that unlocks nothing is latent risk; it is removed, not
 *      kept "just in case".
 *
 * Scope is RUNTIME dependencies only (the `dependencies` of each workspace package and their transitive
 * runtime closure). devDependencies are excluded: a build-tool postinstall never ships. The closure is
 * resolved from pnpm-lock.yaml (lockfileVersion 9) so the checker sees exactly what an install stages.
 *
 * Node builtins are used freely here — this is a build script, not `packages/core`.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const LIFECYCLE_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];
const REPO_ROOT = process.cwd();
export const LOCKFILE = join(REPO_ROOT, 'pnpm-lock.yaml');
export const STORE = join(REPO_ROOT, 'node_modules', '.pnpm');

// scripts/check-web-licenses.mjs imports the lockfile functions below without running this gate.
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

function main() {
  if (!existsSync(LOCKFILE)) {
    fail(`pnpm-lock.yaml not found at ${LOCKFILE}. Run pnpm install --frozen-lockfile first.`);
  }
  if (!existsSync(STORE)) {
    fail(
      `node_modules/.pnpm not found. Run pnpm install --frozen-lockfile before the supply-chain gate.`,
    );
  }

  const lock = readFileSync(LOCKFILE, 'utf8');
  const allowlist = readOnlyBuiltDependencies();

  // 1. Runtime roots: every `dependencies` entry across all workspace importers, resolved to a
  //    package@version key (skipping `link:` workspace members, which are scanned as source, not deps).
  const roots = collectRuntimeRoots(lock);

  // 2. Transitive runtime closure via the lockfile `snapshots` graph.
  const snapshots = parseSnapshots(lock);
  const closure = resolveClosure(roots, snapshots);

  // 3. For each closure member, inspect its installed package.json for a lifecycle script.
  /** @type {{ name: string; version: string; scripts: Record<string,string> }[]} */
  const flagged = [];
  for (const key of closure) {
    const { name, version } = splitKey(key);
    const pkgJsonPath = locatePackageJson(key, name);
    if (!pkgJsonPath) {
      // A closure member with no on-disk package.json means the install is incomplete, not clean.
      fail(
        `Could not locate installed package.json for "${key}" in node_modules/.pnpm. ` +
          `The lockfile and node_modules disagree — run pnpm install --frozen-lockfile.`,
      );
    }
    let scripts = {};
    try {
      scripts = JSON.parse(readFileSync(pkgJsonPath, 'utf8')).scripts ?? {};
    } catch {
      fail(`Could not read ${pkgJsonPath} as JSON.`);
    }
    const present = {};
    for (const hook of LIFECYCLE_SCRIPTS) {
      if (typeof scripts[hook] === 'string' && scripts[hook].trim() !== '') {
        present[hook] = scripts[hook];
      }
    }
    if (Object.keys(present).length > 0) {
      flagged.push({ name, version, scripts: present });
    }
  }

  // 4a. Any flagged package NOT in the allowlist is a failure.
  const flaggedNames = new Set(flagged.map((f) => f.name));
  const unallowed = flagged.filter((f) => !allowlist.includes(f.name));

  // 4b. Any allowlist entry that is no longer flagged is a stale standing permission.
  const stale = allowlist.filter((name) => !flaggedNames.has(name));

  if (unallowed.length === 0 && stale.length === 0) {
    console.log('OK: no install lifecycle scripts in runtime dependencies');
    console.log(
      `(${closure.size} runtime package(s) scanned; ${allowlist.length} allowlisted; ` +
        `${flagged.length} declare an install script, all accounted for.)`,
    );
    process.exit(0);
  }

  console.error('FAIL: install-lifecycle-script policy violated (PRD 17.1 T-3).\n');

  if (unallowed.length > 0) {
    console.error('Runtime dependencies that declare an install lifecycle script and are NOT');
    console.error('allowlisted in pnpm-workspace.yaml onlyBuiltDependencies:\n');
    for (const f of unallowed) {
      console.error(`  ${f.name}@${f.version}`);
      for (const [hook, body] of Object.entries(f.scripts)) {
        // Print the script body so the reviewer sees exactly what WOULD have run before deciding.
        console.error(`      ${hook}: ${body}`);
      }
    }
    console.error('');
    console.error('If this script is genuinely required, add the package name to');
    console.error('onlyBuiltDependencies as a reviewed security decision — never silently.\n');
  }

  if (stale.length > 0) {
    console.error('Stale onlyBuiltDependencies entries — allowlisted but no longer declaring any');
    console.error('install script (a standing permission that unlocks nothing; remove it):\n');
    for (const name of stale) {
      console.error(`  ${name}`);
    }
    console.error('');
  }

  process.exit(1);
}

/**
 * Read pnpm-workspace.yaml's onlyBuiltDependencies array. A tiny targeted parse — the value is either
 * `[]` on one line or a block list of `- name` lines. No YAML dependency for one field.
 * @returns {string[]}
 */
function readOnlyBuiltDependencies() {
  const wsPath = join(REPO_ROOT, 'pnpm-workspace.yaml');
  if (!existsSync(wsPath)) {
    return [];
  }
  const text = readFileSync(wsPath, 'utf8');
  const lines = text.split(/\r?\n/);
  const idx = lines.findIndex((l) => /^onlyBuiltDependencies\s*:/.test(l));
  if (idx === -1) {
    return [];
  }
  const header = lines[idx];
  const inline = header.slice(header.indexOf(':') + 1).trim();
  if (inline === '[]') {
    return [];
  }
  if (inline.startsWith('[') && inline.endsWith(']')) {
    return inline
      .slice(1, -1)
      .split(',')
      .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean);
  }
  // Block list form: subsequent `  - name` lines until dedent.
  const out = [];
  for (let i = idx + 1; i < lines.length; i++) {
    const m = lines[i].match(/^\s*-\s*['"]?([^'"#\s]+)['"]?/);
    if (m) {
      out.push(m[1]);
    } else if (lines[i].trim() === '' || lines[i].startsWith('#')) {
      // skip blanks/comments
    } else if (/^\S/.test(lines[i])) {
      break; // next top-level key
    } else {
      break;
    }
  }
  return out;
}

/**
 * Collect runtime dependency roots from every workspace importer's `dependencies:` block.
 * Returns a Set of `name@version` keys (lockfile resolved versions), excluding workspace links.
 * @param {string} lock
 * @returns {Set<string>}
 */
function collectRuntimeRoots(lock) {
  const all = [...readImporters(lock).values()].flat();
  return new Set(
    all.filter((d) => !d.version.startsWith('link:')).map((d) => `${d.name}@${d.version}`),
  );
}

/**
 * The `dependencies:` of every workspace importer, by its path. A workspace member has the version
 * `link:<relative path>`; every other version comes without its peer suffix.
 * @param {string} lock
 * @returns {Map<string, { name: string; version: string }[]>}
 */
export function readImporters(lock) {
  /** @type {Map<string, { name: string; version: string }[]>} */
  const importers = new Map();
  const lines = lock.split(/\r?\n/);
  const importersStart = lines.findIndex((l) => l === 'importers:');
  const packagesStart = lines.findIndex((l) => l === 'packages:');
  if (importersStart === -1 || packagesStart === -1) {
    fail('pnpm-lock.yaml is missing the `importers:` or `packages:` section.');
  }

  // Walk importer blocks. Each importer is `  <path>:` at 2-space indent; within it, a
  // `    dependencies:` block at 4-space indent whose members are `      <name>:` at 6-space indent
  // followed by `        version: <ver>` at 8-space indent. We ignore `devDependencies`.
  let current = [];
  let inDeps = false;
  let pendingName = null;
  for (let i = importersStart + 1; i < packagesStart; i++) {
    const line = lines[i];
    if (/^ {4}dependencies:\s*$/.test(line)) {
      inDeps = true;
      pendingName = null;
      continue;
    }
    if (/^ {4}(devDependencies|optionalDependencies):\s*$/.test(line)) {
      inDeps = false;
      pendingName = null;
      continue;
    }
    const importerMatch = line.match(/^ {2}(\S.*?):/);
    if (importerMatch) {
      current = [];
      importers.set(importerMatch[1].replace(/^['"]|['"]$/g, ''), current);
      inDeps = false;
      pendingName = null;
      continue;
    }
    if (!inDeps) {
      continue;
    }
    const nameMatch = line.match(/^ {6}'?([^':]+)'?:\s*$/);
    if (nameMatch) {
      pendingName = nameMatch[1];
      continue;
    }
    const verMatch = line.match(/^ {8}version:\s*(.+)\s*$/);
    if (verMatch && pendingName) {
      // Strip peer-dep suffix "(react@19.3.1)" to get the base version for the store key.
      const version = verMatch[1].trim().replace(/\(.*\)$/, '');
      current.push({ name: pendingName, version: version.trim() });
      pendingName = null;
    }
  }
  return importers;
}

/**
 * Parse the `snapshots:` section into a map of `name@version` → array of child `name@version` keys.
 * The snapshot key may carry a peer suffix, e.g. `react-dom@19.3.1(react@19.3.1)`; we index by both
 * the full key and the peer-stripped base so a root lookup resolves regardless of suffix.
 * @param {string} lock
 * @returns {Map<string,string[]>}
 */
export function parseSnapshots(lock) {
  /** @type {Map<string,string[]>} */
  const map = new Map();
  const lines = lock.split(/\r?\n/);
  const start = lines.findIndex((l) => l === 'snapshots:');
  if (start === -1) {
    return map; // No snapshots (nothing resolved) — closure will be just the roots.
  }
  let currentKey = null;
  let inChildDeps = false;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    const keyMatch = line.match(/^ {2}(\S.*):\s*$/);
    if (keyMatch) {
      const full = keyMatch[1].replace(/^['"]|['"]$/g, '');
      currentKey = full;
      inChildDeps = false;
      if (!map.has(full)) {
        map.set(full, []);
      }
      const base = full.replace(/\(.*\)$/, '');
      if (!map.has(base)) {
        map.set(base, map.get(full));
      }
      continue;
    }
    if (currentKey === null) {
      continue;
    }
    if (/^ {4}(dependencies|optionalDependencies):\s*$/.test(line)) {
      inChildDeps = true;
      continue;
    }
    if (/^ {4}\S/.test(line) && !/^ {4}(dependencies|optionalDependencies):/.test(line)) {
      // Another 4-space key inside the snapshot (e.g. transitivePeerDependencies) — not deps.
      inChildDeps = false;
      continue;
    }
    if (!inChildDeps) {
      continue;
    }
    // Child dep line: `      <name>: <version-or-spec>` at 6-space indent.
    const child = line.match(/^ {6}'?([^':]+)'?:\s*(.+)\s*$/);
    if (child) {
      const childName = child[1];
      const childVer = child[2].trim().replace(/\(.*\)$/, '');
      pushChild(map, currentKey, `${childName}@${childVer}`);
    }
  }
  return map;
}

/** @param {Map<string,string[]>} map @param {string} key @param {string} child */
function pushChild(map, key, child) {
  const arr = map.get(key);
  if (arr && !arr.includes(child)) {
    arr.push(child);
  }
}

/**
 * Breadth-first transitive closure over the snapshot graph from the runtime roots.
 * @param {Set<string>} roots
 * @param {Map<string,string[]>} snapshots
 * @returns {Set<string>}
 */
export function resolveClosure(roots, snapshots) {
  const closure = new Set();
  const queue = [...roots];
  while (queue.length > 0) {
    const key = queue.shift();
    if (closure.has(key)) {
      continue;
    }
    closure.add(key);
    const children = snapshots.get(key) ?? snapshots.get(key.replace(/\(.*\)$/, '')) ?? [];
    for (const child of children) {
      if (!closure.has(child)) {
        queue.push(child);
      }
    }
  }
  return closure;
}

/** Split a `name@version` key (name may be scoped `@scope/pkg@version`). */
export function splitKey(key) {
  const at = key.lastIndexOf('@');
  return { name: key.slice(0, at), version: key.slice(at + 1) };
}

/**
 * Locate an installed package's package.json inside node_modules/.pnpm. pnpm mangles the store dir
 * name (scopes become `@scope+pkg`, peer suffixes are appended). We match on the leading
 * `<mangled-name>@<version>` prefix, then read `<dir>/node_modules/<name>/package.json`.
 * @param {string} key full `name@version` (possibly with peer suffix)
 * @param {string} name package name
 * @returns {string|null}
 */
export function locatePackageJson(key, name) {
  const { version } = splitKey(key.replace(/\(.*\)$/, ''));
  const mangledName = name.replace('/', '+');
  const prefix = `${mangledName}@${version}`;
  let entries;
  try {
    entries = readdirSync(STORE, { withFileTypes: true });
  } catch {
    return null;
  }
  // The store dir is `<mangledName>@<version>` optionally followed by a peer-dependency suffix.
  // pnpm renders that suffix as `_<peer>@<ver>` (not the lockfile's `(<peer>@<ver>)`), e.g.
  // `react-dom@19.3.1_react@19.3.1`. Match the exact dir OR the prefix followed by `_` or `(`.
  const candidates = entries
    .filter(
      (e) =>
        e.isDirectory() &&
        (e.name === prefix || e.name.startsWith(`${prefix}_`) || e.name.startsWith(`${prefix}(`)),
    )
    .map((e) => join(STORE, e.name, 'node_modules', name, 'package.json'));
  for (const c of candidates) {
    if (existsSync(c)) {
      return c;
    }
  }
  return null;
}

/** @param {string} message */
function fail(message) {
  console.error(`FAIL: ${message}`);
  process.exit(1);
}

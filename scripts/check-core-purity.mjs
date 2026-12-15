#!/usr/bin/env node
/**
 * Manifest-level core purity assertion.
 *
 * dependency-cruiser's `core-no-runtime-deps` rule only fires when a dependency is actually
 * IMPORTED and resolves to a true runtime dependency (verified: a dep listed only in root
 * devDependencies resolves as `npm-dev` and the rule stays silent). This script closes that gap by
 * asserting directly on `packages/core/package.json`: core must declare ZERO runtime dependencies
 * across every dependency manifest field, whether or not anything imports them yet.
 *
 * ADR-0001 consequence: a runtime dependency in core breaks mobile and the worker sandbox
 * simultaneously.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, '..');
const manifestPath = join(repoRoot, 'packages', 'core', 'package.json');

/** Every manifest field that can introduce a runtime (non-dev) dependency. */
const RUNTIME_DEP_FIELDS = [
  'dependencies',
  'peerDependencies',
  'optionalDependencies',
  'bundledDependencies',
  'bundleDependencies',
];

/** @param {string} path */
const readManifest = (path) => {
  let raw;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot read ${path}: ${reason}`);
  }
  /** @type {Record<string, unknown>} */
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`Cannot parse ${path} as JSON: ${reason}`);
  }
  return parsed;
};

/**
 * Collects the declared dependency names in a single manifest field.
 * `bundledDependencies`/`bundleDependencies` may be an array of names; the rest are objects.
 * @param {unknown} value
 * @returns {string[]}
 */
const depNames = (value) => {
  if (Array.isArray(value)) {
    return value.filter((v) => typeof v === 'string');
  }
  if (value !== null && typeof value === 'object') {
    return Object.keys(value);
  }
  return [];
};

const manifest = readManifest(manifestPath);

/** @type {{ field: string; names: string[] }[]} */
const offenders = [];
for (const field of RUNTIME_DEP_FIELDS) {
  const names = depNames(manifest[field]);
  if (names.length > 0) {
    offenders.push({ field, names });
  }
}

if (offenders.length > 0) {
  console.error('core-no-runtime-deps (manifest): packages/core declares a runtime dependency.');
  console.error('ADR-0001: doing so breaks mobile and the worker sandbox simultaneously.');
  for (const { field, names } of offenders) {
    console.error(`  ${field}: ${names.join(', ')}`);
  }
  process.exit(1);
}

console.log('core purity OK: packages/core declares zero runtime dependencies.');

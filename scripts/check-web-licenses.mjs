#!/usr/bin/env node
/**
 * scripts/check-web-licenses.mjs — no AGPL code in the web app (ADR-0015, D-05).
 *
 * Checks every production dependency of `apps/web`, also through its workspace packages, down to the
 * last transitive one. A package whose licence cannot be read fails too, unless it is in REVIEWED.
 */

import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  LOCKFILE,
  locatePackageJson,
  parseSnapshots,
  readImporters,
  resolveClosure,
  STORE,
  splitKey,
} from './check-no-postinstall.mjs';

const WEB_APP = 'apps/web';
/** Always part of the web app. If it is missing, this gate looks in the wrong place. */
const MUST_BE_FOUND = 'matrix-js-sdk';
/**
 * Packages without a readable licence that someone looked at: name to reason.
 * @type {Readonly<Record<string, string>>}
 */
const REVIEWED = {};

const isAgpl = (text) => /agpl|affero/i.test(text);

/**
 * Whether an SPDX expression can be met without the AGPL: one side of an OR is enough, an AND needs
 * both. Text that is no such expression is refused as soon as it mentions the AGPL.
 * @param {string} expression
 */
export function avoidsAgpl(expression) {
  if (!isAgpl(expression)) return true;
  const tokens = expression.match(/[()]|[^\s()]+/g) ?? [];
  let at = 0;
  const isWord = (word) => tokens[at]?.toUpperCase() === word;
  const either = () => {
    let ok = both();
    while (isWord('OR')) {
      at += 1;
      ok = both() || ok;
    }
    return ok;
  };
  const both = () => {
    let ok = one();
    while (isWord('AND')) {
      at += 1;
      ok = one() && ok;
    }
    return ok;
  };
  const one = () => {
    if (tokens[at] === '(') {
      at += 1;
      const ok = either();
      if (tokens[at] !== ')') throw new SyntaxError('no closing bracket');
      at += 1;
      return ok;
    }
    const name = tokens[at];
    if (name === undefined || !/^[A-Za-z0-9.+:-]+$/.test(name) || /^(AND|OR|WITH)$/i.test(name)) {
      throw new SyntaxError('no licence name');
    }
    at += 1;
    if (isWord('WITH')) at += 2;
    return !isAgpl(name);
  };
  try {
    const ok = either();
    return at === tokens.length && ok;
  } catch {
    return false;
  }
}

/**
 * The licences a manifest names, or null if it names none that can be read.
 * @param {{ license?: unknown; licenses?: unknown }} manifest
 * @returns {string[] | null}
 */
export function licencesOf(manifest) {
  const entries = [manifest.license, manifest.licenses].flat().filter((e) => e !== undefined);
  const names = entries.map((e) => (typeof e === 'string' ? e : e?.type));
  const readable = names.every(
    (n) => typeof n === 'string' && n.trim() !== '' && !/^(unlicensed$|see licen[cs]e)/i.test(n),
  );
  return names.length > 0 && readable ? names : null;
}

/** Production dependencies of the web app and of every workspace package it uses. */
function webRoots(lock) {
  const importers = readImporters(lock);
  const roots = new Set();
  const seen = new Set();
  const queue = [WEB_APP];
  while (queue.length > 0) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    for (const { name, version } of importers.get(path) ?? []) {
      if (version.startsWith('link:')) queue.push(posix.join(path, version.slice('link:'.length)));
      else roots.add(`${name}@${version}`);
    }
  }
  return roots;
}

function main() {
  if (!existsSync(LOCKFILE) || !existsSync(STORE)) {
    console.error('FAIL: no pnpm-lock.yaml or no installed packages. Run pnpm install first.');
    process.exit(1);
  }
  const lock = readFileSync(LOCKFILE, 'utf8');
  const packages = [...resolveClosure(webRoots(lock), parseSnapshots(lock))];
  const errors = [];

  if (!packages.some((key) => splitKey(key).name === MUST_BE_FOUND)) {
    errors.push(
      `${MUST_BE_FOUND} is not among the ${packages.length} package(s) found: this gate looks in the wrong place.`,
    );
  }
  for (const key of packages) {
    const { name } = splitKey(key);
    const path = locatePackageJson(key, name);
    if (path === null) {
      errors.push(`${key}: not installed. Run pnpm install --frozen-lockfile.`);
      continue;
    }
    const licences = licencesOf(JSON.parse(readFileSync(path, 'utf8')));
    if (licences === null) {
      if (!Object.hasOwn(REVIEWED, name)) errors.push(`${key}: no readable licence.`);
    } else if (!licences.every(avoidsAgpl)) {
      errors.push(`${key}: ${licences.join(', ')}.`);
    }
  }

  if (errors.length > 0) {
    console.error('FAIL: the web app may not contain AGPL code (ADR-0015):');
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log(`OK: no AGPL package among the ${packages.length} that the web app depends on.`);
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

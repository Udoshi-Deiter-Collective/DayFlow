#!/usr/bin/env node
/**
 * scripts/check-no-bridges.mjs — mechanical CI gate for DF-172, ADR-0015 D-8, and ADR-0016.
 *
 * Ensures no third-party messaging bridge packages, session-cookie scrapers, external messaging
 * credentials, or broad-permission (`<all_urls>`) browser-extension manifests enter the repository.
 * Experimental browser extensions for the ADR-0016 pilot must live outside this repository; only
 * the synthetic/fixture seam and pairing capability contract may exist in-repo.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

export const BANNED_BRIDGE_PACKAGES = [
  'mautrix',
  'whatsapp-web.js',
  '@whiskeysockets/baileys',
  'baileys',
  'facebook-chat-api',
  'fca-unofficial',
  'ws3-fca',
  'instagram-private-api',
  'imessage-bridge',
  'beeper-bridge',
  'meta-glasses-api',
];

const SCAN_DIRS = ['apps', 'packages', 'services', 'deploy'];
const SCAN_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.py',
]);
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.tsbuild', 'coverage', '.git']);

/**
 * Patterns forbidden anywhere in production source trees under DF-172 / ADR-0016.
 * @type {readonly { readonly id: string; readonly re: RegExp; readonly message: string }[]}
 */
export const FORBIDDEN_SOURCE_PATTERNS = [
  {
    id: 'bridge-package-import',
    re: /(?:from\s+['"]|require\(\s*['"])(?:mautrix|whatsapp-web\.js|@whiskeysockets\/baileys|baileys|facebook-chat-api|fca-unofficial|ws3-fca|instagram-private-api|meta-glasses-api)/,
    message: 'banned external messaging bridge package import (DF-172 / ADR-0015 D-8)',
  },
  {
    id: 'browser-cookie-harvest',
    re: /\b(?:chrome|browser)\.cookies\.(?:get|getAll)\b/,
    message: 'browser session-cookie harvesting API is forbidden in DayFlow (PRD §18.1 / ADR-0016)',
  },
  {
    id: 'messenger-session-cookie',
    re: /['"](?:c_user|xs|datr|sb)=[^'"]+['"]|\bMESSENGER_SESSION_COOKIE\b|\bFB_COOKIE\b|\bWHATSAPP_SESSION_COOKIE\b/,
    message:
      'external messaging session cookie or credential token is forbidden (DF-172 / ADR-0016)',
  },
  {
    id: 'all-urls-extension-manifest',
    re: /"host_permissions"\s*:\s*\[[^\]]*"<all_urls>"/,
    message: 'broad <all_urls> browser-extension manifest is forbidden in this repo (ADR-0016)',
  },
  {
    id: 'mautrix-docker-image',
    re: /dock\.mau\.dev\/mautrix\/|mautrix-(?:whatsapp|meta|instagram|imessage|messenger)/i,
    message: 'mautrix bridge image/service configuration is forbidden (ADR-0015 D-8)',
  },
];

/**
 * Checks a single file's text against FORBIDDEN_SOURCE_PATTERNS.
 * @param {string} relPath
 * @param {string} content
 * @returns {string[]}
 */
export function scanFileContent(relPath, content) {
  /** @type {string[]} */
  const hits = [];
  for (const rule of FORBIDDEN_SOURCE_PATTERNS) {
    if (rule.re.test(content)) {
      hits.push(`${relPath}: [${rule.id}] ${rule.message}`);
    }
  }
  return hits;
}

/**
 * Checks package.json manifests for banned bridge dependencies.
 * @param {string} relPath
 * @param {Record<string, unknown>} manifest
 * @returns {string[]}
 */
export function scanPackageManifest(relPath, manifest) {
  /** @type {string[]} */
  const hits = [];
  const sections = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'];
  for (const section of sections) {
    const deps = manifest[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const name of Object.keys(deps)) {
      const lower = name.toLowerCase();
      if (BANNED_BRIDGE_PACKAGES.some((banned) => lower === banned || lower.includes(banned))) {
        hits.push(
          `${relPath}: banned bridge dependency "${name}" in ${section} (DF-172 / ADR-0015 D-8)`,
        );
      }
    }
  }
  return hits;
}

/**
 * Recursively collects scannable files under `dir`.
 * @param {string} dir
 * @param {string[]} out
 */
function walk(dir, out) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (stat.isFile() && SCAN_EXTENSIONS.has(extname(entry))) {
      out.push(full);
    }
  }
}

/**
 * Scans a repository root and returns a list of violation messages.
 * @param {string} rootDir
 * @returns {{ readonly scannedFiles: number; readonly violations: string[] }}
 */
export function scanRepository(rootDir) {
  /** @type {string[]} */
  const violations = [];
  /** @type {string[]} */
  const files = [];

  const rootPkg = join(rootDir, 'package.json');
  if (existsSync(rootPkg)) {
    files.push(rootPkg);
  }
  for (const sub of SCAN_DIRS) {
    walk(join(rootDir, sub), files);
  }

  for (const file of files) {
    const rel = relative(rootDir, file).replaceAll('\\', '/');
    const content = readFileSync(file, 'utf8');
    if (rel.endsWith('package.json')) {
      try {
        const parsed = JSON.parse(content);
        if (parsed && typeof parsed === 'object') {
          violations.push(...scanPackageManifest(rel, parsed));
        }
      } catch {
        // Invalid JSON is caught by other build gates.
      }
      continue;
    }
    // Skip unit tests that intentionally construct synthetic violation strings for guard tests.
    if (rel.endsWith('.test.ts') || rel.endsWith('.test.mjs')) {
      continue;
    }
    violations.push(...scanFileContent(rel, content));
  }

  return { scannedFiles: files.length, violations };
}

function main() {
  const rootDir = process.cwd();
  const { scannedFiles, violations } = scanRepository(rootDir);
  if (violations.length > 0) {
    console.error('FAIL: DF-172 / ADR-0015 / ADR-0016 bridge guard violations:');
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }
  console.log(
    `OK: DF-172 bridge guard clean (${scannedFiles} file(s) scanned; no bridge packages, session-cookie scrapers, or external messaging credentials).`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

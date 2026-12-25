#!/usr/bin/env node
/**
 * scripts/check-no-bridges.mjs — mechanical CI gate for DF-172, ADR-0015 D-8, and ADR-0016.
 *
 * Looks for messaging-bridge packages (imports, manifests, lockfiles, Python requirements), code
 * that reads browser cookies, Messenger session cookies, and browser extensions that ask for every
 * site. It finds the known ways, not a determined attempt to hide one: a name put together at run
 * time or a renamed copy of the code passes. Experimental extensions for the ADR-0016 pilot live
 * outside this repository.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Without scope: a fork under another scope is the same bridge. */
export const BANNED_BRIDGE_PACKAGES = [
  'mautrix',
  'whatsapp-web.js',
  'baileys',
  'facebook-chat-api',
  'fca-unofficial',
  'ws3-fca',
  'instagram-private-api',
  'imessage-bridge',
  'beeper-bridge',
  'meta-glasses-api',
  // Python
  'fbchat',
  'yowsup',
  'instagrapi',
];
const BANNED = new Set(BANNED_BRIDGE_PACKAGES);

const SCAN_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yml',
  '.yaml',
  '.py',
  '.html',
]);
const DEPENDENCY_LIST =
  /^(?:pnpm-lock\.yaml|package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|requirements[\w.-]*\.(?:txt|in)|pyproject\.toml|Pipfile(?:\.lock)?|poetry\.lock|uv\.lock|setup\.(?:py|cfg))$/;
/** Prose, build output, and other checkouts. Folders that begin with a dot are left out as well. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'docs',
  'work_folder',
  'test-results',
  'playwright-report',
  'graphify-out',
]);
/** These hold the forbidden names on purpose. */
const OWN_FILES = new Set(['scripts/check-no-bridges.mjs', 'scripts/check-no-bridges.test.mjs']);

/**
 * Patterns forbidden anywhere in source under DF-172 / ADR-0016.
 * @type {readonly { readonly id: string; readonly re: RegExp; readonly message: string }[]}
 */
export const FORBIDDEN_SOURCE_PATTERNS = [
  {
    id: 'browser-cookie-harvest',
    re: /\b(?:chrome|browser)\s*(?:(?:\?\.|\.)\s*cookies\b|(?:\?\.)?\[\s*['"`]cookies['"`]\s*\])|\{[^{}]*\bcookies\b[^{}]*\}\s*=\s*(?:(?:globalThis|window|self)\.)?(?:chrome|browser)\b/,
    message: 'browser session-cookie harvesting API is forbidden in DayFlow (PRD §18.1 / ADR-0016)',
  },
  {
    id: 'messenger-session-cookie',
    re: /['"`]c_user(?:=[^'"`]*)?['"`]|['"`](?:xs|datr|sb)=[\w%:.-]{12,}|\bMESSENGER_SESSION_COOKIE\b|\bFB_COOKIE\b|\bWHATSAPP_SESSION_COOKIE\b/,
    message:
      'external messaging session cookie or credential token is forbidden (DF-172 / ADR-0016)',
  },
  {
    id: 'mautrix-docker-image',
    re: /dock\.mau\.dev\/mautrix\/|mautrix-(?:whatsapp|meta|instagram|imessage|messenger)/i,
    message: 'mautrix bridge image/service configuration is forbidden (ADR-0015 D-8)',
  },
];
const IMPORT =
  /(?:\bfrom|\bimport|\b(?:import|require(?:\.resolve)?)\s*\()\s*(?:\/\*[^*]*\*\/\s*)*['"`]([^'"`\s]+)['"`]/g;
const PYTHON_IMPORT = /^\s*(?:import|from)\s+(\w+)/gm;
const ALL_SITES_LITERAL = /['"`](?:<all_urls>|(?:\*|https?):\/\/\*\/\*?)['"`]/;
const ALL_SITES = /^(?:<all_urls>|(?:\*|https?|wss?|file|ftp):\/\/(?:\*(?:\.[a-z]+)?)?\/)/i;
const ALL_SITES_HIT =
  '[all-urls-extension-manifest] a browser extension for every site is forbidden in this repo (ADR-0016)';

/** @param {string} name A package name, with or without scope. */
const isBanned = (name) => {
  const base = name.toLowerCase().replaceAll('_', '-').split('/').at(-1) ?? '';
  return BANNED.has(base) || base.startsWith('mautrix-');
};

/** @param {string} specifier What stands in an import: a path inside a package counts as well. */
const packageOf = (specifier) =>
  specifier.startsWith('.')
    ? ''
    : specifier
        .split('/')
        .slice(0, specifier.startsWith('@') ? 2 : 1)
        .join('/');

/**
 * @param {string} content
 * @returns {Record<string, unknown> | null}
 */
const parseObject = (content) => {
  try {
    const parsed = JSON.parse(content);
    return parsed !== null && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null; // Broken JSON is caught by other gates.
  }
};

/** @param {unknown} value @returns {string[]} */
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === 'string') : []);

/** @param {Record<string, unknown>} manifest Of a browser extension. */
const scanExtensionManifest = (manifest) => {
  const permissions = [...strings(manifest.permissions), ...strings(manifest.optional_permissions)];
  const scripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  const hosts = [
    ...permissions,
    ...strings(manifest.host_permissions),
    ...strings(manifest.optional_host_permissions),
    ...strings(manifest.externally_connectable?.matches),
    ...scripts.flatMap((s) => strings(s?.matches)),
  ];
  return [
    ...(hosts.some((h) => ALL_SITES.test(h)) ? [ALL_SITES_HIT] : []),
    ...(permissions.includes('cookies')
      ? ['[browser-cookie-harvest] an extension must not ask for cookies (ADR-0016)']
      : []),
  ];
};

/**
 * Checks a single file's text.
 * @param {string} relPath
 * @param {string} content
 * @param {{ readonly inExtension?: boolean }} [where]
 * @returns {string[]}
 */
export function scanFileContent(relPath, content, { inExtension = false } = {}) {
  const hits = FORBIDDEN_SOURCE_PATTERNS.filter((rule) => rule.re.test(content)).map(
    (rule) => `[${rule.id}] ${rule.message}`,
  );
  const imported = relPath.endsWith('.py')
    ? [...content.matchAll(PYTHON_IMPORT)].map((m) => m[1] ?? '')
    : [...content.matchAll(IMPORT)].map((m) => packageOf(m[1] ?? ''));
  for (const name of new Set(imported.filter(isBanned))) {
    hits.push(`[bridge-package-import] import of "${name}" (DF-172 / ADR-0015 D-8)`);
  }
  const manifest = relPath.endsWith('.json') ? parseObject(content) : null;
  if (manifest !== null && 'manifest_version' in manifest) {
    hits.push(...scanExtensionManifest(manifest));
  } else if (ALL_SITES_LITERAL.test(content)) {
    hits.push(ALL_SITES_HIT);
  }
  if (inExtension && /\bdocument\s*(?:\.\s*cookie\b|\[\s*['"`]cookie['"`]\s*\])/.test(content)) {
    hits.push('[browser-cookie-harvest] an extension must not read document.cookie (ADR-0016)');
  }
  return hits.map((hit) => `${relPath}: ${hit}`);
}

/** The package an alias (`npm:name@1`) or an address (`github:owner/name#ref`) stands for. */
const aliased = (spec) =>
  spec
    .replace(/^npm:/, '')
    .replace(/[#?].*$/, '')
    .replace(/(?!^)@[^@/]*$/, '')
    .replace(/\.git$/, '');

/**
 * Checks package.json manifests, with their overrides, for banned bridge dependencies.
 * @param {string} relPath
 * @param {Record<string, unknown>} manifest
 * @returns {string[]}
 */
export function scanPackageManifest(relPath, manifest) {
  const sections = {
    dependencies: manifest.dependencies,
    devDependencies: manifest.devDependencies,
    optionalDependencies: manifest.optionalDependencies,
    peerDependencies: manifest.peerDependencies,
    overrides: manifest.overrides,
    resolutions: manifest.resolutions,
    'pnpm.overrides': manifest.pnpm?.overrides,
  };
  return Object.entries(sections).flatMap(([section, deps]) =>
    Object.entries(deps ?? {})
      .filter(
        ([name, spec]) =>
          isBanned(aliased(name)) || (typeof spec === 'string' && isBanned(aliased(spec))),
      )
      .map(
        ([name]) =>
          `${relPath}: banned bridge dependency "${name}" in ${section} (DF-172 / ADR-0015 D-8)`,
      ),
  );
}

/**
 * Checks a lockfile or a list of Python requirements.
 * @param {string} relPath
 * @param {string} content
 * @returns {string[]}
 */
export function scanDependencyList(relPath, content) {
  const words = content.replace(/(^|\s)#.*$/gm, '').split(/[\s'",:;(){}[\]<>=!~]+/);
  const names = new Set(words.map((w) => w.replace(/(?!^)@.*$/, '')).filter(isBanned));
  return [...names].map(
    (name) => `${relPath}: banned bridge dependency "${name}" (DF-172 / ADR-0015 D-8)`,
  );
}

/**
 * @param {string} dir
 * @returns {string[]}
 */
const filesUnder = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIP_DIRS.has(entry.name) || entry.name.startsWith('.') ? [] : filesUnder(full);
    }
    const wanted = SCAN_EXTENSIONS.has(extname(entry.name)) || DEPENDENCY_LIST.test(entry.name);
    return entry.isFile() && wanted ? [full] : [];
  });

/**
 * Scans a repository root and returns a list of violation messages.
 * @param {string} rootDir
 * @returns {{ readonly scannedFiles: number; readonly violations: string[] }}
 */
export function scanRepository(rootDir) {
  const files = existsSync(rootDir)
    ? filesUnder(rootDir).map((full) => ({
        rel: relative(rootDir, full).replaceAll('\\', '/'),
        content: readFileSync(full, 'utf8'),
      }))
    : [];
  const extensions = files
    .filter(
      ({ rel, content }) =>
        basename(rel) === 'manifest.json' && 'manifest_version' in (parseObject(content) ?? {}),
    )
    .map(({ rel }) => dirname(rel));

  const violations = files.flatMap(({ rel, content }) => {
    if (OWN_FILES.has(rel)) return [];
    const name = basename(rel);
    if (name === 'package.json') return scanPackageManifest(rel, parseObject(content) ?? {});
    if (DEPENDENCY_LIST.test(name)) return scanDependencyList(rel, content);
    const inExtension = extensions.some((dir) => dir === '.' || rel.startsWith(`${dir}/`));
    return scanFileContent(rel, content, { inExtension });
  });
  return { scannedFiles: files.length, violations };
}

function main() {
  const { scannedFiles, violations } = scanRepository(process.cwd());
  if (violations.length > 0) {
    console.error('FAIL: DF-172 / ADR-0015 / ADR-0016 bridge guard violations:');
    for (const v of violations) {
      console.error(`  - ${v}`);
    }
    process.exit(1);
  }
  console.log(
    `OK: DF-172 bridge guard clean (${scannedFiles} file(s) scanned; no known bridge package, cookie reader, or extension for every site).`,
  );
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

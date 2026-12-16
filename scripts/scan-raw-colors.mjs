// The "no raw color value, no non-token reference" half of FOUND-02's success criterion.
//
// Two independent, error-severity scans over the TS/TSX/CSS source of packages and apps:
//   Scan A - raw color literals: hex, rgb(a), hsl(a), oklch, oklab, color(), and CSS named colors.
//   Scan B - token reference integrity: every var(--wh-*) must resolve to a name in TOKEN_NAMES.
//
// Exported for scripts/validate-palette.mjs to invoke; also runnable directly for debugging.
//
// Output style matches scripts/check-core-purity.mjs: a one-line rule statement, then indented
// `path:line:col` hits, so CI logs read consistently across the gate suite.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');

/** Directories whose source trees are scanned. */
const SCAN_ROOTS = ['packages', 'apps'];

/** Only these extensions carry color literals or token references. */
const SCANNED_EXT = new Set(['.ts', '.tsx', '.css']);

/** Directory names never descended into. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'coverage', '.turbo', 'generated']);

/**
 * Paths exempt from Scan A by role: the palette and theme SOURCE files are the one place raw color
 * values are allowed to live (they are the source of truth the rest of the gate validates). Stored
 * as repo-relative POSIX prefixes.
 */
const RAW_COLOR_EXEMPT_PREFIXES = ['packages/tokens/src/palette/', 'packages/tokens/src/themes/'];

/**
 * Paths excluded from the scan ENTIRELY (both Scan A raw-colors and Scan B var(--wh-*) references).
 * Stored as repo-relative POSIX prefixes, honored by collectFiles/collectScanFiles.
 *
 * The alpha orbit demo (apps/web/public/alpha/**) is a SEPARATE surface governed by DESIGN.md's own
 * flat dark palette (ink / oat / slate / grid / line / crimson-orange accent), NOT the Lumen --wh-*
 * token system (user ruling 2026-12-16). It is intentionally excluded from the Lumen palette gate:
 * its colors are the demo's own governed palette, documented in docs/alpha-demo-design.md, and must
 * never be expressed as --wh-* tokens (that would be a bypass of the ruling). The nine forms and
 * EVERY src surface (apps/web/src/**, packages/**) remain fully gated — this exclusion is narrow by
 * design and must never be widened to cover a Lumen surface.
 */
const SCAN_EXCLUDED_PREFIXES = ['apps/web/public/alpha/'];

/**
 * Test files are exempt from Scan A. A `*.test.ts(x)` file is a fixture, not a shipped rendering
 * surface - the palette validator's own negative fixtures necessarily carry raw hex inputs
 * (`#cccccc`, `#fcfcfb`, ...). The gate exists to keep raw colors out of code that renders, not out
 * of the tests that prove the gate works. A raw color in a NON-test source file still fails.
 */
const isTestFile = (relPosix) => /\.test\.(ts|tsx)$/.test(relPosix);

/** The CSS keywords that are NOT colors and must never be flagged. */
const COLOR_KEYWORD_ALLOWLIST = new Set([
  'transparent',
  'currentcolor',
  'inherit',
  'none',
  'unset',
  'initial',
  'revert',
]);

/**
 * The CSS named colors. A deliberately exhaustive list: a named color is a raw color value exactly
 * as much as a hex literal is, and the gate exists to keep both out of non-token source.
 */
const CSS_NAMED_COLORS = new Set([
  'aliceblue',
  'antiquewhite',
  'aqua',
  'aquamarine',
  'azure',
  'beige',
  'bisque',
  'black',
  'blanchedalmond',
  'blue',
  'blueviolet',
  'brown',
  'burlywood',
  'cadetblue',
  'chartreuse',
  'chocolate',
  'coral',
  'cornflowerblue',
  'cornsilk',
  'crimson',
  'cyan',
  'darkblue',
  'darkcyan',
  'darkgoldenrod',
  'darkgray',
  'darkgreen',
  'darkgrey',
  'darkkhaki',
  'darkmagenta',
  'darkolivegreen',
  'darkorange',
  'darkorchid',
  'darkred',
  'darksalmon',
  'darkseagreen',
  'darkslateblue',
  'darkslategray',
  'darkslategrey',
  'darkturquoise',
  'darkviolet',
  'deeppink',
  'deepskyblue',
  'dimgray',
  'dimgrey',
  'dodgerblue',
  'firebrick',
  'floralwhite',
  'forestgreen',
  'fuchsia',
  'gainsboro',
  'ghostwhite',
  'gold',
  'goldenrod',
  'gray',
  'green',
  'greenyellow',
  'grey',
  'honeydew',
  'hotpink',
  'indianred',
  'indigo',
  'ivory',
  'khaki',
  'lavender',
  'lavenderblush',
  'lawngreen',
  'lemonchiffon',
  'lightblue',
  'lightcoral',
  'lightcyan',
  'lightgoldenrodyellow',
  'lightgray',
  'lightgreen',
  'lightgrey',
  'lightpink',
  'lightsalmon',
  'lightseagreen',
  'lightskyblue',
  'lightslategray',
  'lightslategrey',
  'lightsteelblue',
  'lightyellow',
  'lime',
  'limegreen',
  'linen',
  'magenta',
  'maroon',
  'mediumaquamarine',
  'mediumblue',
  'mediumorchid',
  'mediumpurple',
  'mediumseagreen',
  'mediumslateblue',
  'mediumspringgreen',
  'mediumturquoise',
  'mediumvioletred',
  'midnightblue',
  'mintcream',
  'mistyrose',
  'moccasin',
  'navajowhite',
  'navy',
  'oldlace',
  'olive',
  'olivedrab',
  'orange',
  'orangered',
  'orchid',
  'palegoldenrod',
  'palegreen',
  'paleturquoise',
  'palevioletred',
  'papayawhip',
  'peachpuff',
  'peru',
  'pink',
  'plum',
  'powderblue',
  'purple',
  'rebeccapurple',
  'red',
  'rosybrown',
  'royalblue',
  'saddlebrown',
  'salmon',
  'sandybrown',
  'seagreen',
  'seashell',
  'sienna',
  'silver',
  'skyblue',
  'slateblue',
  'slategray',
  'slategrey',
  'snow',
  'springgreen',
  'steelblue',
  'tan',
  'teal',
  'thistle',
  'tomato',
  'turquoise',
  'violet',
  'wheat',
  'white',
  'whitesmoke',
  'yellow',
  'yellowgreen',
]);

const toPosix = (p) => p.split('\\').join('/');

/** Recursively collect scannable files under a directory. */
const collectFiles = (dir, acc) => {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(entry)) {
        collectFiles(full, acc);
      }
      continue;
    }
    const dot = entry.lastIndexOf('.');
    if (dot >= 0 && SCANNED_EXT.has(entry.slice(dot))) {
      acc.push(full);
    }
  }
  return acc;
};

/** True if the file is a committed GENERATED artifact (exempt from Scan A). */
const isGeneratedFile = (content) => {
  const head = content.slice(0, 200);
  return head.includes('GENERATED') && head.includes('DO NOT EDIT');
};

/** True if a repo-relative POSIX path is a palette/theme source file (exempt from Scan A). */
const isRoleExempt = (relPosix) =>
  RAW_COLOR_EXEMPT_PREFIXES.some((pre) => relPosix.startsWith(pre));

/**
 * True if a repo-relative POSIX path sits under a surface excluded from BOTH scans entirely (the
 * alpha demo — a separate DESIGN.md-governed surface, not Lumen). Narrow by design; see
 * SCAN_EXCLUDED_PREFIXES and docs/alpha-demo-design.md.
 */
const isScanExcluded = (relPosix) =>
  SCAN_EXCLUDED_PREFIXES.some((pre) => relPosix.startsWith(pre));

/**
 * A line carrying a trailing `/* palette-allow: <reason> *\/` opts that line out of Scan A, provided
 * the reason is at least 10 characters. Returns true when the line is exempt.
 */
const PALETTE_ALLOW_RE = /\/\*\s*palette-allow:\s*(.+?)\s*\*\//;
const hasPaletteAllow = (line) => {
  const m = PALETTE_ALLOW_RE.exec(line);
  return m !== null && m[1].trim().length >= 10;
};

// Scan A patterns. Each is run per line; column is the match index.
const RAW_COLOR_PATTERNS = [
  { name: 'hex', re: /#[0-9a-fA-F]{3,8}\b/g },
  { name: 'rgb', re: /\brgba?\(/g },
  { name: 'hsl', re: /\bhsla?\(/g },
  { name: 'oklch', re: /\boklch\(/g },
  { name: 'oklab', re: /\boklab\(/g },
  { name: 'color', re: /\bcolor\(/g },
];

/**
 * A CSS named color used as a property VALUE: a colon, whitespace, the color word, then a value
 * terminator (`;`, `}`, `!important`, or end-of-line). This never matches a selector, a property
 * name, or prose. Used only on .css files.
 */
const NAMED_COLOR_VALUE_RE = /:\s*([a-zA-Z]{3,20})\s*(?:!important)?\s*(?:[;}]|$)/g;

/**
 * Scan A: raw color literals. Returns an array of { path, line, col, literal }.
 * @param {string[]} files absolute paths
 */
export const scanRawColors = (files) => {
  const hits = [];
  for (const file of files) {
    const relPosix = toPosix(relative(REPO_ROOT, file));
    if (isRoleExempt(relPosix) || isTestFile(relPosix)) {
      continue;
    }
    const content = readFileSync(file, 'utf8');
    if (isGeneratedFile(content)) {
      continue;
    }
    const isCss = relPosix.endsWith('.css');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (hasPaletteAllow(line)) {
        continue;
      }
      for (const { re } of RAW_COLOR_PATTERNS) {
        for (const m of line.matchAll(re)) {
          hits.push({ path: relPosix, line: i + 1, col: m.index + 1, literal: m[0] });
        }
      }
      // Named colors are only meaningful as a CSS value, so this pass runs on .css files ONLY.
      // In .ts/.tsx the color literals that matter are hex / rgb / hsl / oklch / oklab / color()
      // (caught above); an English word like "white" or "gray" in a comment or a rationale string
      // is prose, not a color literal, and must never fail the build. The value context is tight:
      // the named color must be the CSS property value, i.e. `<prop>: <color>` terminated by `;`,
      // `}`, `!`, or end-of-line (modern/legacy CSS both covered).
      if (!isCss) {
        continue;
      }
      for (const w of line.matchAll(NAMED_COLOR_VALUE_RE)) {
        const word = w[1].toLowerCase();
        if (COLOR_KEYWORD_ALLOWLIST.has(word) || !CSS_NAMED_COLORS.has(word)) {
          continue;
        }
        // Column of the color word itself (w.index points at the leading colon).
        const wordCol = w.index + w[0].indexOf(w[1]);
        hits.push({ path: relPosix, line: i + 1, col: wordCol + 1, literal: w[1] });
      }
    }
  }
  return hits;
};

/** Levenshtein edit distance, for the "did you mean" suggestions in Scan B. */
const editDistance = (a, b) => {
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
};

/** The three closest known token names to an unknown one. */
const nearestNames = (unknown, known) =>
  [...known]
    .map((name) => ({ name, d: editDistance(unknown, name) }))
    .sort((x, y) => x.d - y.d || (x.name < y.name ? -1 : 1))
    .slice(0, 3)
    .map((x) => x.name);

const VAR_REF_RE = /var\(\s*(--wh-[a-zA-Z0-9-]*)/g;

/**
 * Scan B: token reference integrity. Every var(--wh-*) must be a member of `tokenNames`.
 * Returns an array of { path, line, col, name, suggestions }.
 * @param {string[]} files absolute paths
 * @param {readonly string[]} tokenNames the generated TOKEN_NAMES manifest
 */
export const scanTokenReferences = (files, tokenNames) => {
  const known = new Set(tokenNames);
  const hits = [];
  for (const file of files) {
    const relPosix = toPosix(relative(REPO_ROOT, file));
    const content = readFileSync(file, 'utf8');
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const m of line.matchAll(VAR_REF_RE)) {
        const name = m[1];
        if (known.has(name)) {
          continue;
        }
        hits.push({
          path: relPosix,
          line: i + 1,
          col: m.index + 1,
          name,
          suggestions: nearestNames(name, known),
        });
      }
    }
  }
  return hits;
};

/** Collect every scannable file under the configured roots, minus the scan-excluded surfaces. */
export const collectScanFiles = () => {
  const files = [];
  for (const root of SCAN_ROOTS) {
    collectFiles(join(REPO_ROOT, root), files);
  }
  // Drop files under a SCAN_EXCLUDED_PREFIXES surface (the alpha demo — see the constant's comment).
  const scannable = files.filter((full) => !isScanExcluded(toPosix(relative(REPO_ROOT, full))));
  scannable.sort();
  return scannable;
};

/**
 * Read TOKEN_NAMES from the committed generated manifest without importing TypeScript. The manifest
 * is a plain `export const TOKEN_NAMES = [ '--wh-...', ... ] as const;` so a regex over the file is
 * robust and dependency-free (validate-palette.mjs reuses this).
 */
export const readTokenNames = () => {
  const manifest = readFileSync(
    join(REPO_ROOT, 'packages/tokens/generated/token-names.ts'),
    'utf8',
  );
  const names = [...manifest.matchAll(/'(--wh-[a-zA-Z0-9-]+)'/g)].map((m) => m[1]);
  if (names.length === 0) {
    throw new Error('readTokenNames: no --wh-* names found in generated/token-names.ts');
  }
  return names;
};

// Direct execution: run both scans and print a report. Exit 1 on any hit.
if (import.meta.url === `file://${process.argv[1]}`) {
  const TOKEN_NAMES = readTokenNames();
  const files = collectScanFiles();
  const rawHits = scanRawColors(files);
  const refHits = scanTokenReferences(files, TOKEN_NAMES);
  if (rawHits.length > 0) {
    console.error('raw-color-scan: a raw color value was found outside the token source files.');
    for (const h of rawHits) {
      console.error(`  ${h.path}:${h.line}:${h.col}  ${h.literal}`);
    }
  }
  if (refHits.length > 0) {
    console.error('token-reference-scan: a var(--wh-*) reference resolves to no defined token.');
    for (const h of refHits) {
      console.error(
        `  ${h.path}:${h.line}:${h.col}  ${h.name}  (did you mean: ${h.suggestions.join(', ')})`,
      );
    }
  }
  process.exit(rawHits.length + refHits.length > 0 ? 1 : 0);
}

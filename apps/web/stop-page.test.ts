import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

/** The stop page stands outside the app, so it copies its colours. They must stay the tokens'. */

const here = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8');
const page = here('./public/stop-start-again.css');
const themes = here('../../packages/tokens/generated/themes.css');
const html = here('./public/stop-start-again.html');
const script = here('./public/stop-start-again.js');

const values = (block: string): ReadonlyMap<string, string> =>
  new Map(
    [...block.matchAll(/(--df-[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [
      name ?? '',
      (value ?? '').trim(),
    ]),
  );
/** The block that begins at `start`, up to the brace that closes it. */
const blockAt = (css: string, start: string): string => {
  const from = css.indexOf(start);
  expect(from, start).toBeGreaterThanOrEqual(0);
  const open = css.indexOf('{', from + start.length - 1);
  let depth = 0;
  for (let at = open; at < css.length; at += 1) {
    if (css[at] === '{') depth += 1;
    if (css[at] === '}') depth -= 1;
    if (depth === 0) return css.slice(open, at);
  }
  throw new Error(`No end of ${start}`);
};

const DARK = '@media (prefers-color-scheme: dark) {';

it.each([
  [
    'light',
    blockAt(page, ':root {'),
    blockAt(themes, ":root,\n[data-df-theme='emberline-light'] {"),
  ],
  ['dark', blockAt(page, DARK), blockAt(themes, DARK)],
])('uses the colours of the tokens: %s', (_name, mine, theirs) => {
  const copied = values(mine);
  const tokens = values(theirs);
  expect(copied.size).toBeGreaterThanOrEqual(10);
  for (const [name, value] of copied) {
    expect([name, value]).toEqual([name, tokens.get(name)]);
  }
});

it('names the same tokens in both themes', () => {
  expect([...values(blockAt(page, DARK)).keys()]).toEqual([
    ...values(blockAt(page, ':root {')).keys(),
  ]);
});

it('loads nothing from another server, and nothing of the app', () => {
  const sources = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(([, source]) => source);
  expect(sources).toEqual(['/stop-start-again.css', '/stop-start-again.js']);
  for (const text of [html, script, page]) {
    expect(text).not.toMatch(/https?:\/\//);
    expect(text).not.toMatch(/@import|url\(/);
  }
});

it('says without scripts that it cannot stop anything, and shows no button then', () => {
  expect(html).toContain('<h1 id="heading" tabindex="-1">This page can’t stop it</h1>');
  expect(html).toContain('Scripts are switched off in this browser.');
  expect(html).toContain('<p id="actions" hidden>');
  expect(html).toContain('<meta name="referrer" content="no-referrer" />');
});

it('asks the relay in one place, and never names an account', () => {
  expect(script.match(/fetch\(/g)).toHaveLength(1);
  expect(script).toContain("fetch('/v1/messenger/reset-waits/stop'");
  expect(script).toContain("credentials: 'omit'");
  expect(script).not.toMatch(/localStorage|sessionStorage|document\.cookie|indexedDB/);
  expect(`${html}${script}`).not.toMatch(/your account|@/);
});

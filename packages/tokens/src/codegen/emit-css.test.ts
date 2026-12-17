import { describe, expect, it } from 'vitest';
import { THEME_IDS, THEMES } from '../themes/index.js';
import { emitCss, emitTokenNames } from './emit-css.js';

describe('emitCss', () => {
  const css = emitCss(THEMES);

  it('contains exactly six theme selector blocks, one per theme id', () => {
    for (const id of THEME_IDS) {
      expect(css).toContain(`[data-df-theme='${id}']`);
    }
    // Six distinct `[data-df-theme='…']` selectors (emberline-light appears once, next to :root).
    const selectorCount = (css.match(/\[data-df-theme='[^']+']/g) ?? []).length;
    expect(selectorCount).toBe(THEME_IDS.length);
  });

  it('every emitted custom property name starts with --df-', () => {
    const propNames = css.match(/--[a-z0-9-]+(?=:)/g) ?? [];
    expect(propNames.length).toBeGreaterThan(0);
    for (const name of propNames) {
      expect(name.startsWith('--df-')).toBe(true);
    }
  });

  it('each theme block carries --df-cat-1 through --df-cat-8 with that theme in slot order', () => {
    for (const id of THEME_IDS) {
      const theme = THEMES[id];
      theme.categorical.forEach((hex, i) => {
        expect(css).toContain(`--df-cat-${i + 1}: ${hex};`);
      });
    }
  });

  it('the four status properties appear in every block with identical values', () => {
    // Seven blocks: six theme selectors plus the prefers-color-scheme default.
    for (const [token, value] of Object.entries({
      good: '#0ca30c',
      warning: '#fab219',
      serious: '#ec835a',
      critical: '#d03b3b',
    })) {
      const occurrences = css.split(`--df-status-${token}: ${value};`).length - 1;
      expect(occurrences).toBe(THEME_IDS.length + 1);
    }
  });

  it('is byte-stable: two successive calls return identical strings', () => {
    expect(emitCss(THEMES)).toBe(emitCss(THEMES));
  });

  it('carries the mandatory GENERATED / DO NOT EDIT header on the first line', () => {
    const firstLine = css.split('\n')[0] ?? '';
    expect(firstLine).toContain('GENERATED');
    expect(firstLine).toContain('DO NOT EDIT');
  });
});

describe('emitTokenNames', () => {
  const names = emitTokenNames(THEMES);
  const css = emitCss(THEMES);

  it('returns a sorted, de-duplicated list whose length equals the distinct CSS property count', () => {
    // Sorted
    expect([...names]).toEqual([...names].sort());
    // De-duplicated
    expect(new Set(names).size).toBe(names.length);
    // Equals the number of distinct property names in the CSS
    const distinctInCss = new Set(css.match(/--[a-z0-9-]+(?=:)/g) ?? []);
    expect(names.length).toBe(distinctInCss.size);
    expect(new Set(names)).toEqual(distinctInCss);
  });

  it('every name begins with --df-', () => {
    for (const name of names) {
      expect(name.startsWith('--df-')).toBe(true);
    }
  });
});

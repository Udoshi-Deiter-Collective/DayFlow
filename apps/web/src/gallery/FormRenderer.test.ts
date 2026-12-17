/**
 * FormRenderer render-level invariants (WR-01): the renderer must honor a TextNode's explicit
 * `fontSize` override — the hero figure's 48/64 px two-size scale (DESIGN.md §Type, node.ts) — in
 * the EMITTED SVG markup, not only on the tree. The tree-level invariant in forms.test.ts ("hero
 * renders a figure ≥ 48 px") passed while the rendered hero was 18 px because the renderer dropped
 * the attribute; this suite pins the renderer side. Rendered via react-dom/server (no DOM needed).
 */

import type { DisplayState, HeroInput } from '@widgethub/forms';
import { hero } from '@widgethub/forms';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FormRenderer } from './FormRenderer.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};

const input: HeroInput = {
  comparator: { kind: 'target', value: 100, label: 'Goal' },
  label: 'Net worth',
  value: 42000,
};

describe('FormRenderer — hero fontSize emission (WR-01)', () => {
  it('emits font-size="64" for the hero-tier figure (≥ 48 px in the markup, not just on the tree)', () => {
    const tree = hero(input, 'hero', 'lumen-light', CURRENT);
    const markup = renderToStaticMarkup(createElement(FormRenderer, { tree }));
    expect(markup).toContain('font-size="64"');
  });

  it('emits font-size="48" at the base-figure tiers', () => {
    const tree = hero(input, 'standard', 'lumen-light', CURRENT);
    const markup = renderToStaticMarkup(createElement(FormRenderer, { tree }));
    expect(markup).toContain('font-size="48"');
  });

  it('emits NO inline font-size for text nodes without an explicit override', () => {
    // The hero's label + comparator line carry no fontSize — only the figure's override appears,
    // so the CSS type scale keeps owning every other text node's size.
    const tree = hero(input, 'hero', 'lumen-light', CURRENT);
    const markup = renderToStaticMarkup(createElement(FormRenderer, { tree }));
    const occurrences = markup.match(/font-size=/g) ?? [];
    expect(occurrences.length).toBe(1);
  });

  it('emits opacity="0.6" on the root <g> when the display state is stale', () => {
    const stale: DisplayState = { ...CURRENT, staleness: 'stale', ageLabel: '3 hours ago' };
    const tree = hero(input, 'hero', 'lumen-light', stale);
    const markup = renderToStaticMarkup(createElement(FormRenderer, { tree }));
    expect(markup).toContain('opacity="0.6"');
  });
});

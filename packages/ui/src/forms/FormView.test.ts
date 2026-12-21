/**
 * FormView render-level invariants (WR-01): the renderer must honor a TextNode's explicit
 * `fontSize` override — the hero figure's 48/64 px two-size scale (DESIGN.md §Type, node.ts) — in
 * the EMITTED SVG markup, not only on the tree. The tree-level invariant in forms.test.ts ("hero
 * renders a figure ≥ 48 px") passed while the rendered hero was 18 px because the renderer dropped
 * the attribute; this suite pins the renderer side. Rendered via react-dom/server (no DOM needed).
 */

import type { AnyFormInput, DisplayState, FormId, FormTree, HeroInput } from '@dayflow/forms';
import { FORM_IDS, hero } from '@dayflow/forms';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MASK, redactAnyFormInput } from '../privacy/redact.js';
import { FormView } from './FormView.js';
import {
  FORM_BUILDERS,
  type FormBuilder,
  type GalleryTwinModel,
  TWIN_PROJECTORS,
  type TwinProjector,
} from './formRegistry.js';
import { TableTwinView } from './TableTwinView.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};

const input: HeroInput & { readonly form: 'hero' } = {
  form: 'hero',
  comparator: { kind: 'target', value: 100, label: 'Goal' },
  label: 'Net worth',
  value: 42000,
};

describe('FormView — hero fontSize emission (WR-01)', () => {
  it('emits font-size="64" for the hero-tier figure (≥ 48 px in the markup, not just on the tree)', () => {
    const tree = hero(input, 'hero', 'lumen-light', CURRENT);
    const markup = renderToStaticMarkup(createElement(FormView, { tree }));
    expect(markup).toContain('font-size="64"');
  });

  it('emits font-size="48" at the base-figure tiers', () => {
    const tree = hero(input, 'standard', 'lumen-light', CURRENT);
    const markup = renderToStaticMarkup(createElement(FormView, { tree }));
    expect(markup).toContain('font-size="48"');
  });

  it('emits NO inline font-size for text nodes without an explicit override', () => {
    // The hero's label + comparator line carry no fontSize — only the figure's override appears,
    // so the CSS type scale keeps owning every other text node's size.
    const tree = hero(input, 'hero', 'lumen-light', CURRENT);
    const markup = renderToStaticMarkup(createElement(FormView, { tree }));
    const occurrences = markup.match(/font-size=/g) ?? [];
    expect(occurrences.length).toBe(1);
  });

  it('emits opacity="0.6" on the root <g> when the display state is stale', () => {
    const stale: DisplayState = { ...CURRENT, staleness: 'stale', ageLabel: '3 hours ago' };
    const tree = hero(input, 'hero', 'lumen-light', stale);
    const markup = renderToStaticMarkup(createElement(FormView, { tree }));
    expect(markup).toContain('opacity="0.6"');
  });
});

/**
 * Privacy Curtain masking (TUNE-04, 05-25): with `masked`, every `<text>` glyph becomes MASK, the
 * svg's accessible name becomes "Hidden by Privacy Curtain", and the geometry is unchanged, so a
 * curtained card keeps its exact shape. The tree is built from the ORIGINAL input: some layouts
 * depend on label length (the horizon strip's leader lines), so building from a redacted input would
 * move marks. The twin is projected from the redacted input, because its caption is the label.
 */

const SPECIMENS: Readonly<Record<FormId, AnyFormInput>> = {
  'stat-tile': {
    form: 'stat-tile',
    label: 'Checking balance',
    unit: 'USD',
    value: 3248.6,
    delta: 12.4,
    sparkline: [1, 2, 3],
    comparator: { kind: 'priorPeriod', value: 3100, period: 'last week' },
  },
  hero: input,
  bullet: {
    form: 'bullet',
    label: 'Steps today',
    actual: 6400,
    max: 12000,
    bands: [
      { upTo: 4000, tone: 'serious' },
      { upTo: 8000, tone: 'warning' },
      { upTo: 12000, tone: 'good' },
    ],
    comparator: { kind: 'target', value: 10000, label: 'Daily goal' },
  },
  'arc-meter': {
    form: 'arc-meter',
    label: 'Disk used',
    unit: '%',
    value: 71,
    min: 0,
    max: 100,
    comparator: { kind: 'normative', band: [0, 80], label: 'Healthy range' },
  },
  sparkline: {
    form: 'sparkline',
    label: 'Resting heart rate',
    series: [61, 63, 60, 59],
    band: [55, 65],
    comparator: { kind: 'baseline', envelope: [58, 64], label: 'Your usual' },
  },
  'baseline-band': {
    form: 'baseline-band',
    label: 'Inbox volume',
    series: [12, 40, 18],
    envelope: [
      { lo: 10, hi: 20 },
      { lo: 10, hi: 22 },
      { lo: 11, hi: 21 },
    ],
    comparator: { kind: 'baseline', envelope: [10, 22], label: 'Typical Tuesday' },
  },
  flow: {
    form: 'flow',
    label: 'Spending this month',
    classes: [
      { name: 'Groceries', amount: 420, slot: 0 },
      { name: 'Pharmacy', amount: 85, slot: 1 },
    ],
    comparator: { kind: 'priorPeriod', value: 480, period: 'November' },
  },
  'heat-grid': {
    form: 'heat-grid',
    label: 'Meetings by hour',
    rows: 2,
    cols: 2,
    cells: [
      { row: 0, col: 0, intensity: 0.2 },
      { row: 1, col: 1, intensity: 0.9 },
    ],
    comparator: { kind: 'normative', band: [0, 0.5], label: 'Sustainable load' },
  },
  'status-list': {
    form: 'status-list',
    rows: [
      { status: 'critical', label: 'Card payment due', value: '$212.00', action: 'Pay now' },
      { status: 'good', label: 'Prescription refilled' },
    ],
  },
  'horizon-strip': {
    form: 'horizon-strip',
    nowMs: 1_781_524_800_000,
    events: [
      { startsAt: 1_781_528_400_000, endsAt: 1_781_532_000_000, label: 'Oncology follow-up' },
      { startsAt: 1_781_535_600_000, endsAt: 1_781_539_200_000, label: 'School pickup' },
    ],
  },
};

/** Build the tree and twin for any form through the shared registries (as the board does). */
const build = (f: AnyFormInput): { tree: FormTree; twin: GalleryTwinModel } => {
  const b = FORM_BUILDERS;
  const p = TWIN_PROJECTORS;
  const pair = <T>(
    builder: FormBuilder<T> | undefined,
    projector: TwinProjector<T> | undefined,
    i: T,
  ): { tree: FormTree; twin: GalleryTwinModel } => {
    if (builder === undefined || projector === undefined) throw new Error('unwired form');
    return { tree: builder(i, 'standard', CURRENT), twin: projector(i, CURRENT) };
  };
  switch (f.form) {
    case 'stat-tile':
      return pair(b.statTile, p.statTile, f);
    case 'hero':
      return pair(b.hero, p.hero, f);
    case 'bullet':
      return pair(b.bullet, p.bullet, f);
    case 'arc-meter':
      return pair(b.arcMeter, p.arcMeter, f);
    case 'sparkline':
      return pair(b.sparkline, p.sparkline, f);
    case 'baseline-band':
      return pair(b.baselineBand, p.baselineBand, f);
    case 'flow':
      return pair(b.flow, p.flow, f);
    case 'heat-grid':
      return pair(b.heatGrid, p.heatGrid, f);
    case 'status-list':
      return pair(b.statusList, p.statusList, f);
    case 'horizon-strip':
      return pair(b.horizonStrip, p.horizonStrip, f);
  }
};

const TEXT_NODE = /<text\b[^>]*>([\s\S]*?)<\/text>/g;
const textContents = (markup: string): readonly string[] =>
  [...markup.matchAll(TEXT_NODE)].map((m) => m[1] ?? '');

/** Every non-text element with its attributes, in document order: the card's geometry. */
const geometry = (markup: string): string =>
  markup
    .replace(TEXT_NODE, '')
    .replace(/aria-label="[^"]*"/, '')
    .replace(' data-masked="true"', '');

describe('FormView — Privacy Curtain masking (TUNE-04)', () => {
  it('has a specimen for every one of the FORM_IDS', () => {
    expect(Object.keys(SPECIMENS).sort()).toEqual([...FORM_IDS].sort());
  });

  for (const formId of FORM_IDS) {
    it(`${formId}: every <text> reads MASK, no digit or label survives, geometry is unchanged`, () => {
      const original = SPECIMENS[formId];
      const plain = renderToStaticMarkup(createElement(FormView, { tree: build(original).tree }));
      const masked = renderToStaticMarkup(
        createElement(FormView, { tree: build(original).tree, masked: true }),
      );
      const texts = textContents(masked);
      expect(texts.length).toBeGreaterThan(0);
      for (const t of texts) expect(t).toBe(MASK);
      expect(texts.join('')).not.toMatch(/\d/);
      expect(masked).toContain('aria-label="Hidden by Privacy Curtain"');
      expect(masked).not.toContain(build(original).tree.ariaLabel);
      expect(masked.match(/<text\b[^>]*aria-hidden="true"/g)?.length).toBe(texts.length);
      expect(geometry(masked)).toBe(geometry(plain));
    });
  }

  it('renders unmasked text and the tree label by default', () => {
    const { tree } = build(SPECIMENS['stat-tile']);
    const markup = renderToStaticMarkup(createElement(FormView, { tree }));
    expect(markup).not.toContain(MASK);
    expect(markup).not.toContain('Hidden by Privacy Curtain');
    expect(markup).toContain('Checking balance');
  });
});

describe('TableTwinView — Privacy Curtain masking (TUNE-04)', () => {
  it('masks every cell, keeps the caption and labels the table', () => {
    const { twin } = build(SPECIMENS['status-list']);
    const markup = renderToStaticMarkup(
      createElement(TableTwinView, { model: twin, masked: true }),
    );
    const body = markup.slice(markup.indexOf('<tbody>'), markup.indexOf('</tbody>'));
    const cells = [...body.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => m[1]);
    expect(cells.length).toBeGreaterThan(0);
    // Empty cells carry no content and stay empty; every other cell is MASK.
    for (const c of cells) expect([MASK, '']).toContain(c);
    expect(cells).toContain(MASK);
    expect(markup).toContain(`<caption>${twin.caption}</caption>`);
    expect(markup).toContain('aria-label="Hidden by Privacy Curtain"');
    expect(markup).not.toContain('Card payment due');
    expect(markup).not.toContain('212');
  });

  it('a twin projected from the redacted input masks its caption as well', () => {
    const { twin } = build(redactAnyFormInput(SPECIMENS['stat-tile']));
    const markup = renderToStaticMarkup(
      createElement(TableTwinView, { model: twin, masked: true }),
    );
    expect(markup).toContain(`<caption>${MASK}</caption>`);
    expect(markup).not.toContain('Checking balance');
    expect(markup).not.toMatch(/3248|3,248/);
  });

  it('renders every cell when not masked', () => {
    const { twin } = build(SPECIMENS['status-list']);
    const markup = renderToStaticMarkup(createElement(TableTwinView, { model: twin }));
    expect(markup).toContain('Card payment due');
    expect(markup).not.toContain('Hidden by Privacy Curtain');
  });
});

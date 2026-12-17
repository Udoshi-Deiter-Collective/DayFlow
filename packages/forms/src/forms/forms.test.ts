/**
 * Cross-form mark-spec invariants shared by all ten builders (DESIGN.md §Marks, §Color,
 * §Confidence & staleness). Per-form detail lives in the form's own *.test.ts; this file proves the
 * UNIFORM rules: forecast is visually distinct from a measurement, the hero figure is ≥ 48 px, every
 * tree is serializable pure data, no text wears a data color, and no builder reads the ambient clock.
 */

import { describe, expect, it } from 'vitest';
import type { DisplayState } from '../staleness/display-state.js';
import type { FormTree } from '../tree/node.js';
import { arcMeter } from './arc-meter.js';
import { bullet } from './bullet.js';
import { flow } from './flow.js';
import { heatGrid } from './heat-grid.js';
import { hero } from './hero.js';
import { horizonStrip } from './horizon-strip.js';
import { sparkline } from './sparkline.js';
import { statTile } from './stat-tile.js';
import { statusList } from './status-list.js';
import { allColorTokens, nodesOfKind } from './tree-walk.js';
import type { FlowInput } from './types.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};
const FORECAST: DisplayState = { ...CURRENT, forecast: true, confidence: 0.6 };

const comparator = { kind: 'target', value: 100, label: 'target' } as const;

describe('shared mark-spec invariants (Task 1 forms)', () => {
  // NAMED INVARIANT (CONTEXT.md): a forecast is visually distinct from a measurement.
  it('forecast dashes the sparkline data line AND adds a forecast label; a measurement does not', () => {
    const base = { comparator, label: 'Temp', series: [1, 3, 2, 5, 4] };
    const measurement = sparkline(base, 'standard', 'lumen-light', CURRENT);
    const forecast = sparkline(base, 'standard', 'lumen-light', FORECAST);

    const measLine = nodesOfKind(measurement.root, 'path')[0];
    const fcLine = nodesOfKind(forecast.root, 'path')[0];
    expect(measLine?.dashed).toBeFalsy(); // measurement: solid data line
    expect(fcLine?.dashed).toBe(true); //    forecast: dashed data line

    const measText = nodesOfKind(measurement.root, 'text').map((t) => t.content);
    const fcText = nodesOfKind(forecast.root, 'text').map((t) => t.content);
    expect(measText).not.toContain('forecast');
    expect(fcText).toContain('forecast');
  });

  it('hero renders a figure ≥ 48 px at every tier (48 base / 64 large)', () => {
    const base = { comparator, label: 'Net worth', value: 42000 };
    for (const tier of ['hero', 'primary', 'standard', 'compact', 'shelved'] as const) {
      const tree = hero(base, tier, 'lumen-light', CURRENT);
      // The hero figure size is the `value` text node's explicit fontSize (the two-size 48/64 scale).
      const figure = nodesOfKind(tree.root, 'text').find((t) => t.variant === 'value');
      expect(figure?.fontSize).toBeGreaterThanOrEqual(48);
      expect([48, 64]).toContain(figure?.fontSize);
    }
  });

  it('no text node wears a data color — text uses ink tokens only (§Color rule 2)', () => {
    const trees: FormTree[] = [
      statTile({ comparator, label: 'A', value: 10, delta: 1 }, 'compact', 'lumen-light', CURRENT),
      hero({ comparator, label: 'B', value: 100 }, 'hero', 'lumen-light', CURRENT),
      bullet(
        { comparator, label: 'C', actual: 40, max: 100, bands: [{ upTo: 100, tone: 'good' }] },
        'standard',
        'lumen-light',
        CURRENT,
      ),
      arcMeter(
        { comparator, label: 'D', value: 60, min: 0, max: 100 },
        'standard',
        'lumen-light',
        CURRENT,
      ),
    ];
    for (const tree of trees) {
      for (const t of nodesOfKind(tree.root, 'text')) {
        // every text fill (when set) is an ink token, never a cat/seq/status data color.
        if (t.fill !== undefined) {
          expect(t.fill).toMatch(/^--wh-ink-/);
        }
      }
    }
  });

  it('every color on every tree is a --wh-* token name, never a raw hex', () => {
    const tree = arcMeter(
      { comparator, label: 'D', value: 60, min: 0, max: 100 },
      'standard',
      'lumen-light',
      CURRENT,
    );
    for (const token of allColorTokens(tree.root)) {
      expect(token).toMatch(/^--wh-/);
      expect(token).not.toMatch(/#[0-9a-f]/i);
    }
  });

  it('builders are pure data — JSON round-trip deep-equals the tree', () => {
    const tree = statTile(
      { comparator, label: 'A', value: 1284, delta: 12 },
      'compact',
      'lumen-light',
      CURRENT,
    );
    expect(JSON.parse(JSON.stringify(tree))).toEqual(tree);
  });

  it('builders are deterministic — identical input → byte-identical output', () => {
    const mk = (): FormTree =>
      bullet(
        {
          comparator,
          label: 'C',
          actual: 40,
          max: 100,
          bands: [
            { upTo: 50, tone: 'good' },
            { upTo: 100, tone: 'warning' },
          ],
        },
        'standard',
        'lumen-light',
        CURRENT,
      );
    expect(JSON.stringify(mk())).toBe(JSON.stringify(mk()));
  });
});

describe('categorical / status / sequential invariants (Task 2 forms)', () => {
  const flowInput = (classes: FlowInput['classes']): FlowInput => ({
    comparator,
    label: 'Spend',
    classes,
  });

  it('flow caps at 7 meaningful classes, then collapses the tail into one "Other" bucket', () => {
    const classes = Array.from({ length: 10 }, (_v, i) => ({
      name: `C${i}`,
      amount: 10,
      slot: i,
    }));
    const tree = flow(flowInput(classes), 'hero', 'lumen-light', CURRENT);
    const legends = nodesOfKind(tree.root, 'text').map((t) => t.content);
    // 7 named classes + an "Other" bucket; never an 8th real class and never a 9th color.
    expect(legends.some((l) => l.startsWith('Other'))).toBe(true);
    const rects = nodesOfKind(tree.root, 'rect');
    expect(rects.length).toBe(8); // 7 head + Other
  });

  // NAMED INVARIANT (§Color "Categorical"): removing a series must NOT repaint the survivors.
  it("flow — removing a middle series keeps every survivor's slot→color assignment identical", () => {
    const full: FlowInput['classes'] = [
      { name: 'Rent', amount: 50, slot: 0 },
      { name: 'Food', amount: 30, slot: 1 },
      { name: 'Transit', amount: 20, slot: 2 },
    ];
    // Remove the MIDDLE entity (Food, slot 1); Rent (slot 0) and Transit (slot 2) must keep color.
    const removed: FlowInput['classes'] = [
      full[0] as FlowInput['classes'][number],
      full[2] as FlowInput['classes'][number],
    ];

    // The rects are emitted in stable slot order; the legend texts share that order. Correlate each
    // surviving entity's color across the two renders by matching the legend name to the rect index.
    const colorByName = (tree: FormTree): Map<string, string> => {
      const rects = nodesOfKind(tree.root, 'rect');
      const legends = nodesOfKind(tree.root, 'text').filter((t) => t.variant === 'legend');
      const map = new Map<string, string>();
      legends.forEach((legend, i) => {
        const name = legend.content.split(' ')[0] as string;
        const rect = rects[i];
        if (rect !== undefined) map.set(name, rect.fill);
      });
      return map;
    };

    const colorsFull = colorByName(flow(flowInput(full), 'hero', 'lumen-light', CURRENT));
    const colorsRemoved = colorByName(flow(flowInput(removed), 'hero', 'lumen-light', CURRENT));

    expect(colorsRemoved.get('Rent')).toBe(colorsFull.get('Rent'));
    expect(colorsRemoved.get('Transit')).toBe(colorsFull.get('Transit'));
  });

  it('status list never rides on hue alone — every row pairs a status dot with an icon + label', () => {
    const tree = statusList(
      {
        rows: [
          { status: 'critical', label: 'Rent due', value: '$1,200', action: 'Pay' },
          { status: 'warning', label: 'Low battery' },
          { status: 'good', label: 'Backup complete' },
        ],
      },
      'standard',
      'lumen-light',
      CURRENT,
    );
    // Each status dot is a circle on a status token; each row also has an icon glyph + a text label.
    const dots = nodesOfKind(tree.root, 'circle');
    expect(dots.every((d) => /^--wh-status-/.test(d.fill))).toBe(true);
    const texts = nodesOfKind(tree.root, 'text').map((t) => t.content);
    // the three mandatory glyphs (one per row) are present alongside the labels.
    const glyphCount = texts.filter((c) => ['●', '▲', '◆', '✕'].includes(c)).length;
    expect(glyphCount).toBe(3);
    expect(texts).toContain('Rent due');
    expect(texts).toContain('Low battery');
    expect(texts).toContain('Backup complete');
  });

  it('status list caps at 5 rows, then a count-and-expand row', () => {
    const rows = Array.from({ length: 8 }, (_v, i) => ({
      status: 'good' as const,
      label: `Item ${i}`,
    }));
    const tree = statusList({ rows }, 'standard', 'lumen-light', CURRENT);
    const dots = nodesOfKind(tree.root, 'circle');
    expect(dots.length).toBe(5); // never more than 5 rows
    expect(nodesOfKind(tree.root, 'text').map((t) => t.content)).toContain('+3 more');
  });

  it('heat grid uses ONE sequential hue (no value-ramp on nominal categories)', () => {
    const cells = [
      { row: 0, col: 0, intensity: 1 },
      { row: 0, col: 1, intensity: 5 },
      { row: 1, col: 0, intensity: 9 },
    ];
    const tree = heatGrid(
      { comparator, label: 'Activity', cells, rows: 2, cols: 2 },
      'standard',
      'lumen-light',
      CURRENT,
    );
    const cellRects = nodesOfKind(tree.root, 'rect');
    // Every cell fill is a step of the SAME sequential blue ramp — one hue, light→dark.
    expect(cellRects.every((r) => /^--wh-seq-blue-\d00$/.test(r.fill))).toBe(true);
    // Cells are ≥ 10 px with a surface gap (pitch > cell).
    expect(cellRects.every((r) => r.width >= 10 && r.height >= 10)).toBe(true);
  });

  it('horizon strip reads nowMs from the input (no ambient clock) — deterministic', () => {
    const now = 1_700_000_000_000;
    const events = [
      { startsAt: now + 3_600_000, endsAt: now + 7_200_000, label: 'Standup' },
      { startsAt: now + 10_800_000, endsAt: now + 14_400_000, label: 'Review' },
    ];
    const a = horizonStrip({ events, nowMs: now }, 'standard', 'lumen-light', CURRENT);
    const b = horizonStrip({ events, nowMs: now }, 'standard', 'lumen-light', CURRENT);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(nodesOfKind(a.root, 'rect').length).toBe(2); // one proportional block per event
  });

  // CR-01: right-edge text must be end-anchored so it is not clipped by the viewBox, and the flow
  // box height must grow with the legend stack so no legend row falls outside the box.
  it('bullet end-anchors its value text so right-edge digits are not clipped (CR-01)', () => {
    const tree = bullet(
      { comparator, label: 'Steps', actual: 420, max: 500, bands: [{ upTo: 500, tone: 'good' }] },
      'standard',
      'lumen-light',
      CURRENT,
    );
    const value = nodesOfKind(tree.root, 'text').find((t) => t.variant === 'value');
    expect(value?.content).toBe('420');
    expect(value?.anchor).toBe('end');
  });

  // WR-04: an actual that exceeds EVERY band (e.g. savings better than the best band on a
  // good-at-top scale) wears the LAST band's tone — the old 'serious' default painted the best
  // possible outcome red, encoding a lower-is-better assumption BulletInput doesn't express.
  it('bullet paints an above-all-bands actual with the LAST band tone, never serious-by-default (WR-04)', () => {
    const tree = bullet(
      {
        comparator,
        label: 'Savings',
        actual: 120,
        max: 100,
        bands: [
          { upTo: 50, tone: 'serious' },
          { upTo: 100, tone: 'good' },
        ],
      },
      'standard',
      'lumen-light',
      CURRENT,
    );
    // The actual bar is the one rect on a reserved STATUS token (band washes ride the seq ramp).
    const bar = nodesOfKind(tree.root, 'rect').find((r) => r.fill.startsWith('--wh-status-'));
    expect(bar?.fill).toBe('--wh-status-good');
  });

  it('status list end-anchors its value and action text (CR-01)', () => {
    const tree = statusList(
      { rows: [{ status: 'critical', label: 'Rent due', value: '$1,200', action: 'Renew' }] },
      'standard',
      'lumen-light',
      CURRENT,
    );
    const texts = nodesOfKind(tree.root, 'text');
    const value = texts.find((t) => t.variant === 'value');
    const action = texts.find((t) => t.variant === 'chip' && t.content === 'Renew');
    expect(value?.anchor).toBe('end');
    expect(action?.anchor).toBe('end');
  });

  it('flow height grows with segment count so the 5th legend row stays inside the box (CR-01)', () => {
    const classes = Array.from({ length: 5 }, (_v, i) => ({
      name: `C${i}`,
      amount: 20,
      slot: i,
    }));
    const tree = flow(flowInput(classes), 'hero', 'lumen-light', CURRENT);
    // The 5th legend baseline sits at y = BAR.y + BAR.height + 16 + 4*10 = 20 + 28 + 16 + 40 = 104.
    // The returned height must strictly exceed that so the row is inside the viewBox.
    expect(tree.height).toBeGreaterThan(104);
  });

  it('all Task-2 trees carry only --wh-* token colors, never raw hex', () => {
    const trees: FormTree[] = [
      flow(flowInput([{ name: 'A', amount: 1, slot: 0 }]), 'hero', 'lumen-light', CURRENT),
      heatGrid(
        { comparator, label: 'H', cells: [{ row: 0, col: 0, intensity: 1 }], rows: 1, cols: 1 },
        'standard',
        'lumen-light',
        CURRENT,
      ),
      statusList({ rows: [{ status: 'good', label: 'ok' }] }, 'standard', 'lumen-light', CURRENT),
      horizonStrip(
        { events: [{ startsAt: 1, endsAt: 2, label: 'E' }], nowMs: 0 },
        'standard',
        'lumen-light',
        CURRENT,
      ),
    ];
    for (const tree of trees) {
      for (const token of allColorTokens(tree.root)) {
        expect(token).toMatch(/^--wh-/);
        expect(token).not.toMatch(/#[0-9a-f]/i);
      }
    }
  });

  it('no text node overflows the viewBox or collides vertically/horizontally on representative specimens', () => {
    const STALE: DisplayState = { ...CURRENT, staleness: 'stale', ageLabel: '3 hours ago' };
    const ERR: DisplayState = {
      ...CURRENT,
      staleness: 'stale',
      error: true,
      ageLabel: '2 days ago',
    };
    const PROV: DisplayState = { ...CURRENT, provisional: true };
    const now = 1_781_524_800_000;
    const hour = 3_600_000;

    const states: readonly DisplayState[] = [CURRENT, FORECAST, STALE, ERR, PROV];
    for (const st of states) {
      const trees: FormTree[] = [
        statTile(
          {
            comparator: { kind: 'priorPeriod', value: 7208, period: 'yesterday' },
            label: 'Steps today',
            value: 8412,
            delta: 1204,
            sparkline: [6200, 6900, 7100, 6800, 7400, 8100, 8412],
          },
          'standard',
          'emberline-light',
          st,
        ),
        bullet(
          {
            comparator: { kind: 'target', value: 500, label: 'Goal' },
            label: 'Monthly savings',
            unit: 'USD',
            actual: 420,
            max: 600,
            bands: [
              { upTo: 300, tone: 'serious' },
              { upTo: 500, tone: 'warning' },
              { upTo: 600, tone: 'good' },
            ],
          },
          'standard',
          'emberline-light',
          st,
        ),
        arcMeter(
          {
            comparator: { kind: 'normative', band: [80, 100], label: 'Healthy' },
            label: 'Battery health',
            unit: '%',
            value: 72,
            min: 0,
            max: 100,
          },
          'standard',
          'emberline-light',
          st,
        ),
        horizonStrip(
          {
            nowMs: now,
            events: [
              { startsAt: now + 2 * hour, endsAt: now + 3 * hour, label: 'Standup' },
              { startsAt: now + 6 * hour, endsAt: now + 7 * hour, label: 'Design review' },
              { startsAt: now + 26 * hour, endsAt: now + 27 * hour, label: 'Dentist' },
            ],
          },
          'standard',
          'emberline-light',
          st,
        ),
        statusList(
          {
            rows: [
              {
                status: 'critical',
                label: 'Passport expires in 11 days',
                value: '11 d',
                action: 'Renew',
              },
              { status: 'serious', label: 'Credit card payment due', value: '$340', action: 'Pay' },
            ],
          },
          'standard',
          'emberline-light',
          st,
        ),
        hero(
          {
            comparator: { kind: 'priorPeriod', value: 171900, period: 'last quarter' },
            label: 'Net worth',
            value: 184250,
          },
          'hero',
          'emberline-light',
          st,
        ),
      ];

      for (const tree of trees) {
        const texts = nodesOfKind(tree.root, 'text');
        for (const t of texts) {
          expect(t.x, `${tree.formId} x >= 0`).toBeGreaterThanOrEqual(0);
          expect(t.x, `${tree.formId} x <= width`).toBeLessThanOrEqual(tree.width);
          expect(t.y, `${tree.formId} y > 0`).toBeGreaterThan(0);
          expect(t.y, `${tree.formId} y <= height`).toBeLessThanOrEqual(tree.height);
        }
        // Check pairwise bounding-box collisions among text nodes on the same baseline band.
        const boxes = texts.map((t) => {
          const fs = t.fontSize ?? (t.variant === 'value' ? 16 : 11);
          const w = t.content.length * fs * 0.52;
          const x0 = t.anchor === 'end' ? t.x - w : t.anchor === 'middle' ? t.x - w / 2 : t.x;
          return { content: t.content, x0, x1: x0 + w, y0: t.y - fs * 0.85, y1: t.y + fs * 0.15 };
        });
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i]!;
            const b = boxes[j]!;
            const overlapX = a.x0 < b.x1 && b.x0 < a.x1;
            const overlapY = a.y0 < b.y1 && b.y0 < a.y1;
            expect(
              overlapX && overlapY,
              `${tree.formId}: "${a.content}" overlaps "${b.content}"`,
            ).toBe(false);
          }
        }
      }
    }
  });
});

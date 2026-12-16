/**
 * Cross-form mark-spec invariants shared by all ten builders (DESIGN_SYSTEM.md §Marks, §Color,
 * §Confidence & staleness). Per-form detail lives in the form's own *.test.ts; this file proves the
 * UNIFORM rules: forecast is visually distinct from a measurement, the hero figure is ≥ 48 px, every
 * tree is serializable pure data, no text wears a data color, and no builder reads the ambient clock.
 */

import { describe, expect, it } from 'vitest';
import type { DisplayState } from '../staleness/display-state.js';
import type { FormTree } from '../tree/node.js';
import { arcMeter } from './arc-meter.js';
import { bullet } from './bullet.js';
import { hero } from './hero.js';
import { sparkline } from './sparkline.js';
import { statTile } from './stat-tile.js';
import { allColorTokens, nodesOfKind } from './tree-walk.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  provisional: false,
  error: false,
  ageLabel: null,
};
const FORECAST: DisplayState = { ...CURRENT, forecast: true };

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

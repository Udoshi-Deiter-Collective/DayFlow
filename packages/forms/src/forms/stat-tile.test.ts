/**
 * Stat-tile invariants (DESIGN_SYSTEM.md §"The nine forms" row 1). The terminal degradation form:
 * label + value + signed delta vs a named period + optional sparkline. Text wears ink only; a stale
 * display renders at 60% opacity with an age chip (FORM-05).
 */

import { describe, expect, it } from 'vitest';
import type { DisplayState } from '../staleness/display-state.js';
import { STALE_OPACITY } from './display.js';
import { statTile } from './stat-tile.js';
import { nodesOfKind, rootOpacity, textBlob } from './tree-walk.js';
import type { StatTileInput } from './types.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};

const input = (over: Partial<StatTileInput> = {}): StatTileInput => ({
  comparator: { kind: 'priorPeriod', value: 1000, period: 'last week' },
  label: 'Steps today',
  value: 1284,
  delta: 184,
  ...over,
});

describe('statTile', () => {
  it('renders the label, the auto-compacted value, and the signed delta vs a named period', () => {
    const tree = statTile(input(), 'compact', 'lumen-light', CURRENT);
    const blob = textBlob(tree.root);
    expect(blob).toContain('Steps today');
    expect(blob).toContain('1,284'); // auto-compact grouping
    expect(blob).toContain('+184');
    expect(blob).toContain('vs last week'); // named period from the comparator
  });

  it('value and label text wear ink tokens only — never a data color', () => {
    const tree = statTile(input(), 'compact', 'lumen-light', CURRENT);
    for (const t of nodesOfKind(tree.root, 'text')) {
      expect(t.fill).toMatch(/^--wh-ink-/);
    }
  });

  it('is legible at the terminal 2×1 box (≈148×72)', () => {
    const tree = statTile(input(), 'shelved', 'lumen-light', CURRENT);
    expect(tree.width).toBeLessThanOrEqual(148);
    expect(tree.height).toBeLessThanOrEqual(72);
  });

  it('includes the optional 12-pt sparkline sub-node when a series is given', () => {
    const series = Array.from({ length: 12 }, (_v, i) => i);
    const tree = statTile(input({ sparkline: series }), 'standard', 'lumen-light', CURRENT);
    expect(nodesOfKind(tree.root, 'path').length).toBe(1);
  });

  // FORM-05: a stale number must never render as if current.
  it('stale → the root group is 60% opacity AND carries an age chip', () => {
    const stale: DisplayState = { ...CURRENT, staleness: 'stale', ageLabel: '2 hours ago' };
    const tree = statTile(input(), 'compact', 'lumen-light', stale);
    expect(rootOpacity(tree.root)).toBe(STALE_OPACITY);
    expect(textBlob(tree.root)).toContain('as of 2 hours ago');
  });

  it('current → the root group is NOT dimmed and has no age chip', () => {
    const tree = statTile(input(), 'compact', 'lumen-light', CURRENT);
    expect(rootOpacity(tree.root)).toBeUndefined();
    expect(textBlob(tree.root)).not.toContain('as of');
  });
});

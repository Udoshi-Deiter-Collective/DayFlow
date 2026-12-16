/**
 * Arc-meter mark-spec invariants (DESIGN_SYSTEM.md §"The nine forms" row 3, CONTEXT.md §Specific
 * Ideas). The headline is the NAMED invariant: the unfilled TRACK is a lighter step of the SAME
 * sequential ramp and is NEVER a gray / chrome / ink / muted token.
 */

import { describe, expect, it } from 'vitest';
import type { DisplayState } from '../staleness/display-state.js';
import { arcMeter } from './arc-meter.js';
import { nodesOfKind } from './tree-walk.js';
import type { ArcMeterInput } from './types.js';

const CURRENT: DisplayState = {
  staleness: 'current',
  forecast: false,
  confidence: 1,
  provisional: false,
  error: false,
  ageLabel: null,
};

const input = (over: Partial<ArcMeterInput> = {}): ArcMeterInput => ({
  comparator: { kind: 'target', value: 80, label: 'target' },
  label: 'Battery',
  value: 60,
  min: 0,
  max: 100,
  ...over,
});

describe('arcMeter', () => {
  it('emits a track arc and a fill arc, both on the sequential ramp', () => {
    const tree = arcMeter(input(), 'standard', 'lumen-light', CURRENT);
    const arcs = nodesOfKind(tree.root, 'arc');
    expect(arcs.length).toBe(2);
    for (const arc of arcs) {
      expect(arc.stroke).toMatch(/^--wh-seq-/);
    }
  });

  // NAMED INVARIANT: the unfilled track is a lighter ramp step, NOT a gray/chrome/ink/muted token.
  it('unfilled track is a lighter step of the same ramp — NOT gray/chrome/ink/muted', () => {
    const tree = arcMeter(input({ value: 60 }), 'standard', 'lumen-light', CURRENT);
    const arcs = nodesOfKind(tree.root, 'arc');
    // Track is the first arc (full sweep), fill is the second.
    const [track, fill] = arcs;
    expect(track).toBeDefined();
    expect(fill).toBeDefined();
    const trackToken = track?.stroke ?? '';
    // It is a sequential-ramp token.
    expect(trackToken).toMatch(/^--wh-seq-blue-\d00$/);
    // It is explicitly NOT any gray / chrome / ink / muted token.
    expect(trackToken).not.toMatch(/gray|grey|muted|chrome|ink/i);
    // And it is a LIGHTER step than the fill (smaller ramp index).
    const stepOf = (t: string): number => Number(t.replace('--wh-seq-blue-', ''));
    expect(stepOf(trackToken)).toBeLessThan(stepOf(fill?.stroke ?? '--wh-seq-blue-700'));
  });

  // WR-04: at low fractions seqStep returns ramp index 0 or 1, and seqTrackFor floors the track at
  // index 0 → track === fill (the collision). The arc-meter fill is floored at index 1 so the track
  // (fill-2, floored at 0) is always a strictly-lighter step, even at value 5/100 (fraction 0.05).
  it('track and fill never collide at low fractions (value 5/100) — WR-04', () => {
    const tree = arcMeter(input({ value: 5 }), 'standard', 'lumen-light', CURRENT);
    const [track, fill] = nodesOfKind(tree.root, 'arc');
    const stepOf = (t: string): number => Number(t.replace('--wh-seq-blue-', ''));
    expect(track?.stroke).not.toBe(fill?.stroke);
    expect(stepOf(track?.stroke ?? '')).toBeLessThan(stepOf(fill?.stroke ?? '--wh-seq-blue-700'));
  });

  it('is a 180–270° arc (240° sweep)', () => {
    const tree = arcMeter(input(), 'standard', 'lumen-light', CURRENT);
    const [track] = nodesOfKind(tree.root, 'arc');
    const sweep = (track?.endAngle ?? 0) - (track?.startAngle ?? 0);
    expect(sweep).toBeGreaterThanOrEqual(180);
    expect(sweep).toBeLessThanOrEqual(270);
  });

  it('reads no ambient clock (deterministic across calls)', () => {
    const a = arcMeter(input(), 'standard', 'lumen-light', CURRENT);
    const b = arcMeter(input(), 'standard', 'lumen-light', CURRENT);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScoreDecomposition, SizeTier, WidgetScore } from '../salience/types.js';
import { BREAKPOINTS, type PinnedCoord, solveLayout } from './solve.js';

/** Build a minimal WidgetScore (decomposition is irrelevant to packing; empty is fine here). */
const ws = (widgetId: string, score: number, tier: SizeTier): WidgetScore => ({
  widgetId,
  score,
  decomposition: [] as readonly ScoreDecomposition[],
  tier,
});

/** A scored array already in salience order (score DESC, widgetId tiebreak) for a given length. */
const scoredArb = fc
  .array(
    fc.record({
      id: fc.string({ minLength: 1, maxLength: 6 }),
      score: fc.float({ min: 0, max: 1, noNaN: true }),
    }),
    { minLength: 1, maxLength: 40 },
  )
  .map((rows) => {
    // Dedup ids, then sort score DESC with widgetId tiebreak (mirrors scoreBoard's total order).
    const byId = new Map<string, (typeof rows)[number]>();
    for (const r of rows) {
      if (!byId.has(r.id)) {
        byId.set(r.id, r);
      }
    }
    return [...byId.values()]
      .map((r) => ws(r.id, r.score, 'shelved'))
      .sort((a, b) => b.score - a.score || a.widgetId.localeCompare(b.widgetId));
  });

describe('solveLayout — C1 exactly one hero at every breakpoint (ENG-05 property)', () => {
  it('for ANY non-empty scored array, every breakpoint has exactly one hero', () => {
    fc.assert(
      fc.property(scoredArb, (scored) => {
        const layout = solveLayout(scored);
        // The top-ranked widget is always the hero, regardless of its band.
        expect(layout.heroId).toBe(scored[0]?.widgetId);
        for (const bp of layout.byBreakpoint) {
          const heroes = bp.placements.filter((p) => p.tier === 'hero');
          expect(heroes).toHaveLength(1);
          expect(heroes[0]?.widgetId).toBe(scored[0]?.widgetId);
        }
      }),
    );
  });

  it('promotes the top widget to hero even when the max score is only 0.4', () => {
    const scored = [ws('w1', 0.4, 'standard'), ws('w2', 0.3, 'standard'), ws('w3', 0.2, 'compact')];
    const layout = solveLayout(scored);
    expect(layout.heroId).toBe('w1');
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements.filter((p) => p.tier === 'hero')).toHaveLength(1);
      expect(bp.placements.find((p) => p.widgetId === 'w1')?.tier).toBe('hero');
    }
  });

  it('the single-widget board has exactly one hero at every breakpoint', () => {
    const layout = solveLayout([ws('only', 0.05, 'shelved')]);
    expect(layout.heroId).toBe('only');
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements).toHaveLength(1);
      expect(bp.placements[0]?.tier).toBe('hero');
    }
  });

  it('the degenerate empty board returns empty order and heroId ""', () => {
    const layout = solveLayout([]);
    expect(layout.order).toEqual([]);
    expect(layout.heroId).toBe('');
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements).toEqual([]);
    }
  });
});

describe('solveLayout — C2 DOM/a11y order equals salience order', () => {
  it('Layout.order equals the input salience order exactly', () => {
    const scored = [ws('a', 0.9, 'hero'), ws('b', 0.7, 'primary'), ws('c', 0.5, 'standard')];
    expect(solveLayout(scored).order).toEqual(['a', 'b', 'c']);
  });

  it('each breakpoint, read in (row, col) raster order, preserves salience ranking', () => {
    const scored = [
      ws('a', 0.9, 'hero'),
      ws('b', 0.7, 'primary'),
      ws('c', 0.6, 'primary'),
      ws('d', 0.4, 'standard'),
    ];
    const layout = solveLayout(scored);
    const rank = new Map(layout.order.map((id, i) => [id, i]));
    for (const bp of layout.byBreakpoint) {
      const raster = [...bp.placements].sort((p, q) => p.row - q.row || p.col - q.col);
      for (let i = 1; i < raster.length; i += 1) {
        const prev = raster[i - 1];
        const cur = raster[i];
        if (prev === undefined || cur === undefined) continue;
        expect(rank.get(prev.widgetId)).toBeLessThanOrEqual(rank.get(cur.widgetId) ?? Infinity);
      }
    }
  });
});

describe('solveLayout — tier caps cascade down (C3 downsize, never upsize)', () => {
  it('a high-score flood lands at most one hero, caps primary at 4 / standard at 8 / compact at 12', () => {
    // 40 widgets all with hero-band scores: only index 0 is hero; the rest cascade down through the
    // tier caps, overflowing all the way to the unbounded shelf.
    const scored = Array.from({ length: 40 }, (_, i) =>
      ws(`w${String(i).padStart(2, '0')}`, 0.95 - i * 0.001, 'hero'),
    );
    const layout = solveLayout(scored);
    const tierCounts = new Map<string, number>();
    for (const p of layout.byBreakpoint[0]?.placements ?? []) {
      tierCounts.set(p.tier, (tierCounts.get(p.tier) ?? 0) + 1);
    }
    expect(tierCounts.get('hero')).toBe(1);
    expect(tierCounts.get('primary') ?? 0).toBeLessThanOrEqual(4);
    expect(tierCounts.get('standard') ?? 0).toBeLessThanOrEqual(8);
    expect(tierCounts.get('compact') ?? 0).toBeLessThanOrEqual(12);
    // The remainder overflows to the unbounded shelf.
    expect(tierCounts.get('shelved') ?? 0).toBeGreaterThan(0);
  });
});

describe('solveLayout — C4 pin column clamp', () => {
  it('a pin column past the grid edge is clamped so the tile stays on the row', () => {
    const scored = [ws('a', 0.9, 'hero'), ws('wide', 0.6, 'primary')];
    // Pin 'wide' at col 11 on a 12-col grid; its scaled span (4) would overflow, so the col clamps.
    const layout = solveLayout(scored, [{ widgetId: 'wide', col: 11, row: 0 }]);
    const twelve = layout.byBreakpoint.find((b) => b.cols === 12);
    const pin = twelve?.placements.find((p) => p.widgetId === 'wide');
    expect(pin).toBeDefined();
    expect((pin?.col ?? 0) + (pin?.colSpan ?? 0)).toBeLessThanOrEqual(12);
  });
});

describe('solveLayout — C3 no orphan rows', () => {
  it('never leaves a placement whose column origin exceeds the grid width', () => {
    const scored = Array.from({ length: 20 }, (_, i) =>
      ws(`w${String(i).padStart(2, '0')}`, 0.5 - i * 0.02, 'standard'),
    );
    const layout = solveLayout(scored);
    for (const bp of layout.byBreakpoint) {
      for (const p of bp.placements) {
        expect(p.col).toBeGreaterThanOrEqual(0);
        expect(p.col + p.colSpan).toBeLessThanOrEqual(bp.cols);
      }
    }
  });
});

describe('solveLayout — C4 pinned widgets hold exact coordinates', () => {
  it('a pinned widget keeps its (col,row) and others pack around it without overlap', () => {
    const scored = [
      ws('a', 0.9, 'hero'),
      ws('pinned', 0.6, 'primary'),
      ws('c', 0.5, 'standard'),
      ws('d', 0.4, 'standard'),
    ];
    const pins: readonly PinnedCoord[] = [{ widgetId: 'pinned', col: 0, row: 4 }];
    const layout = solveLayout(scored, pins);
    for (const bp of layout.byBreakpoint) {
      const pin = bp.placements.find((p) => p.widgetId === 'pinned');
      expect(pin).toBeDefined();
      expect(pin?.col).toBe(0);
      expect(pin?.row).toBe(4);
      // No other placement overlaps the pinned cell footprint.
      const cells = new Set<string>();
      for (const p of bp.placements) {
        for (let r = p.row; r < p.row + p.rowSpan; r += 1) {
          for (let cc = p.col; cc < p.col + p.colSpan; cc += 1) {
            const key = `${r}:${cc}`;
            expect(cells.has(key)).toBe(false);
            cells.add(key);
          }
        }
      }
    }
  });
});

describe('solveLayout — CR-01 assignTiers honors the committed tier (ENG-03 reaches output)', () => {
  it('a dead-band widget keeps its committed primary tier even though its score classifies as standard', () => {
    // 'dead' carries the COMMITTED tier 'primary' (installed upstream by withCommittedTiers) but a
    // score of 0.34 that classifyTier would place in 'standard' — one band below. Before the CR-01
    // fix the solver re-classified from score and returned 'standard', silently discarding Stage-4
    // damping. assignTiers must now SEED from w.tier, so 'dead' stays primary at every breakpoint.
    const scored = [
      ws('top', 0.9, 'hero'),
      ws('dead', 0.34, 'primary'),
      ws('low', 0.2, 'compact'),
    ];
    const layout = solveLayout(scored);
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements.find((p) => p.widgetId === 'dead')?.tier).toBe('primary');
    }
  });

  it('the index-0 widget is forced to hero even when its committed tier is shelved (C1 preserved)', () => {
    // C1: index 0 is ALWAYS hero, regardless of its committed tier or score.
    const scored = [ws('top', 0.1, 'shelved'), ws('b', 0.5, 'standard')];
    const layout = solveLayout(scored);
    expect(layout.heroId).toBe('top');
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements.find((p) => p.widgetId === 'top')?.tier).toBe('hero');
    }
  });

  it('a non-top widget committed to hero is demoted to primary — only index 0 may be hero', () => {
    const scored = [ws('top', 0.9, 'hero'), ws('wanna', 0.9, 'hero'), ws('c', 0.5, 'standard')];
    const layout = solveLayout(scored);
    for (const bp of layout.byBreakpoint) {
      expect(bp.placements.filter((p) => p.tier === 'hero')).toHaveLength(1);
      expect(bp.placements.find((p) => p.widgetId === 'wanna')?.tier).toBe('primary');
    }
  });

  it('the C3 cap-cascade still fires from the committed tier: a 5th committed-primary cascades to standard', () => {
    // index 0 is hero; indices 1..5 are all committed 'primary' (cap 4). The 5th primary overflows
    // the cap and must cascade down to 'standard' — proving the cap-cascade still runs, now seeded
    // from the committed tier rather than the band tier.
    const scored = [
      ws('h', 0.9, 'hero'),
      ws('p1', 0.6, 'primary'),
      ws('p2', 0.6, 'primary'),
      ws('p3', 0.6, 'primary'),
      ws('p4', 0.6, 'primary'),
      ws('p5', 0.6, 'primary'),
    ];
    const layout = solveLayout(scored);
    for (const bp of layout.byBreakpoint) {
      const primaries = bp.placements.filter((p) => p.tier === 'primary');
      expect(primaries).toHaveLength(4);
      // The 5th primary cascaded one tier down to standard.
      expect(bp.placements.find((p) => p.widgetId === 'p5')?.tier).toBe('standard');
    }
  });
});

describe('solveLayout — determinism and single-ordering', () => {
  it('solving the same scored array twice is deep-equal across all breakpoints (no rng)', () => {
    const scored = Array.from({ length: 15 }, (_, i) =>
      ws(`w${String(i).padStart(2, '0')}`, 0.9 - i * 0.05, 'standard'),
    );
    expect(solveLayout(scored)).toEqual(solveLayout(scored));
  });

  it('ties break on widgetId so packing is reproducible', () => {
    // Three widgets, equal score; input id order scrambled — order must be id-ascending.
    const scored = [
      ws('wC', 0.5, 'standard'),
      ws('wA', 0.5, 'standard'),
      ws('wB', 0.5, 'standard'),
    ].sort((a, b) => b.score - a.score || a.widgetId.localeCompare(b.widgetId));
    expect(solveLayout(scored).order).toEqual(['wA', 'wB', 'wC']);
  });

  it('the 12-col and 2-col layouts share the SAME order and heroId; only placements differ', () => {
    const scored = Array.from({ length: 12 }, (_, i) =>
      ws(`w${String(i).padStart(2, '0')}`, 0.9 - i * 0.06, 'standard'),
    );
    const layout = solveLayout(scored);
    const twelve = layout.byBreakpoint.find((b) => b.cols === 12);
    const two = layout.byBreakpoint.find((b) => b.cols === 2);
    expect(twelve).toBeDefined();
    expect(two).toBeDefined();
    // Same order and hero across breakpoints (priority identical across devices, C2).
    expect(layout.byBreakpoint.every((b) => b.placements.some((p) => p.tier === 'hero'))).toBe(
      true,
    );
    const heroAt = (cols: number) =>
      layout.byBreakpoint.find((b) => b.cols === cols)?.placements.find((p) => p.tier === 'hero')
        ?.widgetId;
    expect(heroAt(12)).toBe(layout.heroId);
    expect(heroAt(2)).toBe(layout.heroId);
    // The 5 breakpoints are present.
    expect(layout.byBreakpoint.map((b) => b.cols)).toEqual(BREAKPOINTS.map((b) => b.cols));
  });
});

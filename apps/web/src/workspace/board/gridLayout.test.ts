import type { SizeTier } from '@dayflow/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { RankedBoardItem, RankedBoardSnapshot } from '../state/boardEnginePort';
import { GRID_COLS, gridItemsFor, pickBreakpoint } from './gridLayout';

const item = (id: string, tier: SizeTier, rank: number): RankedBoardItem => ({
  id,
  rank,
  tier,
  salienceScore: 0.5,
  isHero: tier === 'hero',
  whySummary: '',
  pinned: false,
  snoozedUntil: null,
  shelved: tier === 'shelved',
});

/** A live-engine-shaped snapshot: hero 6x2, primary 4x2, compact 2x1 on 12 cols; a shelved tail. */
const liveSnapshot = (): RankedBoardSnapshot => ({
  source: 'salience-engine',
  computedAt: 0,
  heroId: 'a',
  items: [
    item('a', 'hero', 0),
    item('b', 'primary', 1),
    item('c', 'compact', 2),
    item('z', 'shelved', 3),
  ],
  order: ['a', 'b', 'c', 'z'],
  shelvedIds: ['z'],
  byBreakpoint: [
    {
      cols: 12,
      placements: [
        { widgetId: 'a', tier: 'hero', col: 0, row: 0, colSpan: 6, rowSpan: 2 },
        { widgetId: 'b', tier: 'primary', col: 6, row: 0, colSpan: 4, rowSpan: 2 },
        { widgetId: 'c', tier: 'compact', col: 10, row: 0, colSpan: 2, rowSpan: 1 },
        { widgetId: 'z', tier: 'shelved', col: 10, row: 1, colSpan: 2, rowSpan: 1 },
      ],
    },
    {
      cols: 4,
      placements: [
        { widgetId: 'a', tier: 'hero', col: 0, row: 0, colSpan: 2, rowSpan: 2 },
        { widgetId: 'b', tier: 'primary', col: 2, row: 0, colSpan: 2, rowSpan: 2 },
        { widgetId: 'c', tier: 'compact', col: 0, row: 2, colSpan: 1, rowSpan: 1 },
      ],
    },
  ],
});

describe('pickBreakpoint (BOARD-01, container width → engine breakpoint)', () => {
  it('maps widths onto the five engine breakpoints', () => {
    expect(pickBreakpoint(1300)).toBe(12);
    expect(pickBreakpoint(1280)).toBe(12);
    expect(pickBreakpoint(900)).toBe(8);
    expect(pickBreakpoint(768)).toBe(8);
    expect(pickBreakpoint(500)).toBe(4);
    expect(pickBreakpoint(300)).toBe(2);
  });

  it('collapses a narrow card to one column only when asked', () => {
    expect(pickBreakpoint(300, { narrowSingle: true })).toBe(1);
    expect(pickBreakpoint(300, { narrowSingle: false })).toBe(2);
    // narrowSingle never shrinks a grid that is wide enough for more than two columns.
    expect(pickBreakpoint(900, { narrowSingle: true })).toBe(8);
  });

  it('reads an unmeasured or hostile width as the narrowest width-selected grid', () => {
    expect(pickBreakpoint(0)).toBe(2);
    expect(pickBreakpoint(Number.NaN)).toBe(2);
    expect(pickBreakpoint(-40)).toBe(2);
  });
});

describe('gridItemsFor (BOARD-01 placement, BOARD-02 DOM order)', () => {
  it('emits CSS grid lines from the engine placement for the active breakpoint', () => {
    const items = gridItemsFor(liveSnapshot(), 12);
    expect(items).toEqual([
      { id: 'a', tier: 'hero', gridColumn: '1 / span 6', gridRow: '1 / span 2' },
      { id: 'b', tier: 'primary', gridColumn: '7 / span 4', gridRow: '1 / span 2' },
      { id: 'c', tier: 'compact', gridColumn: '11 / span 2', gridRow: '1 / span 1' },
    ]);
  });

  it('uses the placement of the breakpoint it is asked for', () => {
    const items = gridItemsFor(liveSnapshot(), 4);
    expect(items.map((i) => i.gridColumn)).toEqual(['1 / span 2', '3 / span 2', '1 / span 1']);
    expect(items[2]?.gridRow).toBe('3 / span 1');
  });

  it('never renders shelved ids (the calm shelf owns them)', () => {
    expect(gridItemsFor(liveSnapshot(), 12).map((i) => i.id)).not.toContain('z');
  });

  it('keeps salience order even though the solver lists placements in raster order', () => {
    const snap = liveSnapshot();
    const raster: RankedBoardSnapshot = {
      ...snap,
      byBreakpoint: [
        {
          cols: 12,
          placements: [...(snap.byBreakpoint?.[0]?.placements ?? [])].reverse(),
        },
      ],
    };
    expect(gridItemsFor(raster, 12).map((i) => i.id)).toEqual(['a', 'b', 'c']);
  });

  it('places a new candidate the engine has not solved yet as a compact 1x1 tile at the end', () => {
    const snap = liveSnapshot();
    const withNew: RankedBoardSnapshot = {
      ...snap,
      items: [...snap.items, item('new', 'compact', 4)],
      order: [...(snap.order ?? []), 'new'],
    };
    const items = gridItemsFor(withNew, 12);
    expect(items.map((i) => i.id)).toEqual(['a', 'b', 'c', 'new']);
    expect(items[3]).toEqual({
      id: 'new',
      tier: 'compact',
      gridColumn: 'auto / span 1',
      gridRow: 'auto / span 1',
    });
  });

  it('sizes tiles by tier when there is no engine layout at all (stub ranking)', () => {
    const stub: RankedBoardSnapshot = {
      source: 'alpha-stub',
      computedAt: 0,
      heroId: 'a',
      items: [item('a', 'hero', 0), item('b', 'standard', 1), item('c', 'compact', 2)],
    };
    expect(gridItemsFor(stub, 12)).toEqual([
      { id: 'a', tier: 'hero', gridColumn: 'auto / span 6', gridRow: 'auto / span 2' },
      { id: 'b', tier: 'standard', gridColumn: 'auto / span 3', gridRow: 'auto / span 2' },
      { id: 'c', tier: 'compact', gridColumn: 'auto / span 2', gridRow: 'auto / span 1' },
    ]);
    expect(gridItemsFor(stub, 2).map((i) => i.gridColumn)).toEqual([
      'auto / span 1',
      'auto / span 1',
      'auto / span 1',
    ]);
  });

  it('DOM order equals the salience order filtered to visible tiles (property)', () => {
    const tierArb = fc.constantFrom<SizeTier>('hero', 'primary', 'standard', 'compact', 'shelved');
    const arb = fc
      .uniqueArray(fc.string({ minLength: 1, maxLength: 6 }), { minLength: 0, maxLength: 20 })
      .chain((ids) =>
        fc.record({
          ids: fc.shuffledSubarray(ids, { minLength: ids.length, maxLength: ids.length }),
          tiers: fc.array(tierArb, { minLength: ids.length, maxLength: ids.length }),
          placed: fc.array(fc.boolean(), { minLength: ids.length, maxLength: ids.length }),
          cols: fc.constantFrom(...GRID_COLS),
          rasterShuffle: fc.boolean(),
        }),
      );
    fc.assert(
      fc.property(arb, ({ ids, tiers, placed, cols, rasterShuffle }) => {
        const items = ids.map((id, i) => item(id, tiers[i] ?? 'compact', i));
        const placements = ids
          .map((id, i) => ({
            widgetId: id,
            tier: tiers[i] ?? 'compact',
            col: i % cols,
            row: i,
            colSpan: 1,
            rowSpan: 1,
          }))
          .filter((_, i) => placed[i]);
        const snapshot: RankedBoardSnapshot = {
          source: 'salience-engine',
          computedAt: 0,
          heroId: ids[0] ?? null,
          items,
          order: ids,
          shelvedIds: ids.filter((_, i) => tiers[i] === 'shelved'),
          byBreakpoint: [
            { cols, placements: rasterShuffle ? [...placements].reverse() : placements },
          ],
        };
        const visible = ids.filter((_, i) => tiers[i] !== 'shelved');
        expect(gridItemsFor(snapshot, cols).map((g) => g.id)).toEqual(visible);
      }),
      { numRuns: 300 },
    );
  });
});

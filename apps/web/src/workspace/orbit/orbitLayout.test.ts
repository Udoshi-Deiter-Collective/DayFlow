import type { SizeTier } from '@dayflow/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ShelfReason } from '../state/boardCandidates';
import type { RankedWatchEntry } from '../state/boardStore';
import {
  clearEllipse,
  isShelvedEntry,
  MIDDLE_RING,
  ORBIT_DOCK,
  type OrbitBox,
  type OrbitNodeSize,
  type PlacedOrbitNode,
  placeOrbitNodes,
  SATELLITE_DRIFT,
  SATELLITE_NODE_MARGIN_PX,
  SATELLITE_PERIOD_MS,
  SATELLITE_RING_AIR_PX,
  type SatelliteRings,
  SHELF_RING,
  satellitePoint,
  satelliteRings,
  satelliteSlotPeriodMs,
  splitOrbitEntries,
} from './orbitLayout';

interface EntrySpec {
  readonly id: string;
  readonly tier: SizeTier;
  readonly isHero?: boolean;
  readonly shelfReason?: ShelfReason;
}

const entry = ({ id, tier, isHero = false, shelfReason }: EntrySpec, rank = 0): RankedWatchEntry =>
  ({
    watch: { id, name: `Watch ${id}` },
    rankItem: {
      id,
      rank,
      tier,
      salienceScore: 0,
      isHero,
      whySummary: '',
      pinned: false,
      snoozedUntil: null,
      shelved: tier === 'shelved',
    },
    stories: [],
    leadStory: null,
    filteredCount: 0,
    ...(shelfReason !== undefined ? { shelfReason } : {}),
  }) as unknown as RankedWatchEntry;

const board = (specs: readonly EntrySpec[]): RankedWatchEntry[] => specs.map((s, i) => entry(s, i));

const BOARD = board([
  { id: 'a', tier: 'hero', isHero: true },
  { id: 'b', tier: 'primary' },
  { id: 'c', tier: 'primary' },
  { id: 'd', tier: 'standard' },
  { id: 'e', tier: 'standard' },
  { id: 'f', tier: 'compact' },
  { id: 'g', tier: 'compact' },
  { id: 'h', tier: 'shelved', shelfReason: 'engine' },
  { id: 'i', tier: 'shelved', shelfReason: 'muted' },
  { id: 'j', tier: 'shelved', shelfReason: 'snoozed' },
  { id: 'k', tier: 'shelved', shelfReason: 'paused' },
  { id: 'l', tier: 'shelved', shelfReason: 'essential-only' },
  { id: 'm', tier: 'shelved' },
]);

const byId = (nodes: readonly PlacedOrbitNode[], id: string): PlacedOrbitNode => {
  const node = nodes.find((n) => n.id === id);
  if (!node) throw new Error(`no node ${id}`);
  return node;
};

/** Normalised elliptical radius of a node around the stage centre, against a reference ring. */
const ellipseRadius = (n: PlacedOrbitNode, rx: number, ry: number): number =>
  Math.hypot((n.leftPct - 50) / rx, (n.topPct - 50) / ry);

describe('placeOrbitNodes', () => {
  it('returns nothing for an empty board', () => {
    expect(placeOrbitNodes([], { focusedId: null })).toEqual([]);
  });

  it('keeps input (salience) order one-to-one', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: null });
    expect(nodes.map((n) => n.id)).toEqual(BOARD.map((e) => e.watch.id));
  });

  it('docks exactly one node, the engine hero, front-center below the midline', () => {
    const shuffled = board([
      { id: 'x', tier: 'primary' },
      { id: 'hero', tier: 'hero', isHero: true },
      { id: 'y', tier: 'standard' },
    ]);
    const nodes = placeOrbitNodes(shuffled, { focusedId: null });
    const docked = nodes.filter((n) => n.docked);
    expect(docked).toHaveLength(1);
    expect(docked[0]?.id).toBe('hero');
    expect(docked[0]).toMatchObject({ leftPct: 50, topPct: 58, size: 'xl', dimmed: false });
    expect(ORBIT_DOCK.topPct).toBeGreaterThan(50);
  });

  it('docks index 0 when the board has no hero yet (one tick after a scenario switch)', () => {
    const noHero = board([
      { id: 'p', tier: 'primary' },
      { id: 'q', tier: 'standard' },
    ]);
    const nodes = placeOrbitNodes(noHero, { focusedId: null });
    expect(nodes.filter((n) => n.docked).map((n) => n.id)).toEqual(['p']);
  });

  it('without a hero, docks the first entry still on the board rather than a shelved one', () => {
    const nodes = placeOrbitNodes(
      board([
        { id: 's', tier: 'shelved', shelfReason: 'engine' },
        { id: 't', tier: 'compact' },
      ]),
      { focusedId: null },
    );
    expect(nodes.filter((n) => n.docked).map((n) => n.id)).toEqual(['t']);
  });

  it('docks index 0 when every entry is shelved and there is no hero', () => {
    const nodes = placeOrbitNodes(board([{ id: 's', tier: 'shelved', shelfReason: 'muted' }]), {
      focusedId: null,
    });
    expect(nodes[0]).toMatchObject({ docked: true, dimmed: false, size: 'xl' });
  });

  it('marks a focused non-hero node focused without moving it to the dock', () => {
    const unfocused = placeOrbitNodes(BOARD, { focusedId: null });
    const focused = placeOrbitNodes(BOARD, { focusedId: 'd' });
    const d = byId(focused, 'd');
    expect(d.focused).toBe(true);
    expect(d.docked).toBe(false);
    expect({ left: d.leftPct, top: d.topPct }).toEqual({
      left: byId(unfocused, 'd').leftPct,
      top: byId(unfocused, 'd').topPct,
    });
    expect(byId(focused, 'a')).toMatchObject({ docked: true, ...ORBIT_DOCK, focused: false });
    expect(focused.filter((n) => n.focused)).toHaveLength(1);
  });

  it('marks the hero focused when the hero is focused', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: 'a' });
    expect(byId(nodes, 'a')).toMatchObject({ docked: true, focused: true });
  });

  it('sizes nodes by engine tier', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: null });
    expect(byId(nodes, 'a').size).toBe('xl');
    expect(byId(nodes, 'b').size).toBe('lg');
    expect(byId(nodes, 'd').size).toBe('md');
    expect(byId(nodes, 'f').size).toBe('sm');
    expect(byId(nodes, 'h').size).toBe('sm');
  });

  it('puts ranks 1-4 on the inner ring and the rest of the board on the middle ring', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: null });
    const inner = ['b', 'c', 'd', 'e'].map((id) => byId(nodes, id));
    const middle = ['f', 'g'].map((id) => byId(nodes, id));
    const innerMax = Math.max(
      ...inner.map((n) => ellipseRadius(n, MIDDLE_RING.rxPct, MIDDLE_RING.ryPct)),
    );
    const middleMin = Math.min(
      ...middle.map((n) => ellipseRadius(n, MIDDLE_RING.rxPct, MIDDLE_RING.ryPct)),
    );
    expect(innerMax).toBeLessThan(middleMin);
    for (const n of middle) {
      expect(ellipseRadius(n, MIDDLE_RING.rxPct, MIDDLE_RING.ryPct)).toBeCloseTo(1, 2);
    }
  });

  it('rings shelved Watches outermost, dimmed and labelled with their shelf reason', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: null });
    const labels = Object.fromEntries(
      nodes.filter((n) => n.dimmed).map((n) => [n.id, n.shelfLabel]),
    );
    expect(labels).toEqual({
      h: 'Shelved',
      i: 'Muted',
      j: 'Snoozed',
      k: 'Paused',
      l: 'Essential only',
      m: 'Shelved',
    });
    expect(SHELF_RING.rxPct).toBeGreaterThanOrEqual(MIDDLE_RING.rxPct * 1.4);
    expect(SHELF_RING.ryPct).toBeGreaterThanOrEqual(MIDDLE_RING.ryPct * 1.4);
    for (const id of ['h', 'i', 'j', 'k', 'l', 'm']) {
      const n = byId(nodes, id);
      expect(ellipseRadius(n, SHELF_RING.rxPct, SHELF_RING.ryPct)).toBeCloseTo(1, 2);
    }
    for (const n of nodes.filter((x) => !x.dimmed)) {
      expect(n.shelfLabel).toBeUndefined();
      expect(ellipseRadius(n, SHELF_RING.rxPct, SHELF_RING.ryPct)).toBeLessThan(1);
    }
  });

  it('keeps the bottom of the inner ring clear of the docked hero', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: null });
    for (const id of ['b', 'c', 'd', 'e']) {
      const n = byId(nodes, id);
      const distance = Math.hypot(n.leftPct - ORBIT_DOCK.leftPct, n.topPct - ORBIT_DOCK.topPct);
      expect(distance).toBeGreaterThan(10);
    }
  });

  it('keeps every node inside the stage', () => {
    const many = board(
      Array.from({ length: 24 }, (_, i) => ({
        id: `w${i}`,
        tier: (i === 0 ? 'hero' : i < 12 ? 'compact' : 'shelved') as SizeTier,
        isHero: i === 0,
      })),
    );
    for (const n of placeOrbitNodes(many, { focusedId: null })) {
      expect(n.leftPct).toBeGreaterThanOrEqual(0);
      expect(n.leftPct).toBeLessThanOrEqual(100);
      expect(n.topPct).toBeGreaterThanOrEqual(0);
      expect(n.topPct).toBeLessThanOrEqual(100);
    }
  });

  it('is deterministic', () => {
    const a = placeOrbitNodes(BOARD, { focusedId: 'c' });
    const b = placeOrbitNodes(board(BOARD.map((e) => specOf(e))), { focusedId: 'c' });
    expect(b).toEqual(a);
  });

  it('gives distinct coordinates to every node', () => {
    const nodes = placeOrbitNodes(BOARD, { focusedId: null });
    const keys = new Set(nodes.map((n) => `${n.leftPct}:${n.topPct}`));
    expect(keys.size).toBe(nodes.length);
  });
});

const specOf = (e: RankedWatchEntry): EntrySpec => ({
  id: e.watch.id,
  tier: e.rankItem.tier,
  isHero: e.rankItem.isHero,
  ...(e.shelfReason !== undefined ? { shelfReason: e.shelfReason } : {}),
});

describe('splitOrbitEntries', () => {
  it('puts on-board entries first in engine order, then the shelf', () => {
    const entries = board([
      { id: 'a', tier: 'hero', isHero: true },
      { id: 'sh1', tier: 'shelved', shelfReason: 'engine' },
      { id: 'b', tier: 'compact' },
    ]);
    const user = [entry({ id: 'mu', tier: 'shelved', shelfReason: 'muted' })];
    const { board: onBoard, shelf } = splitOrbitEntries(entries, user);
    expect(onBoard.map((e) => e.watch.id)).toEqual(['a', 'b']);
    expect(shelf.map((e) => e.watch.id)).toEqual(['sh1', 'mu']);
  });

  it('never shelves the hero and never lists an id twice', () => {
    const hero = entry({ id: 'a', tier: 'shelved', isHero: true });
    const { board: onBoard, shelf } = splitOrbitEntries([hero], [hero]);
    expect(onBoard.map((e) => e.watch.id)).toEqual(['a']);
    expect(shelf).toEqual([]);
  });

  it('defaults to no user shelf', () => {
    const { shelf } = splitOrbitEntries(board([{ id: 'a', tier: 'hero', isHero: true }]));
    expect(shelf).toEqual([]);
  });
});

describe('isShelvedEntry', () => {
  it('is true for the engine calm shelf and for any user shelf reason', () => {
    expect(isShelvedEntry(entry({ id: 'a', tier: 'shelved' }))).toBe(true);
    expect(isShelvedEntry(entry({ id: 'b', tier: 'compact', shelfReason: 'paused' }))).toBe(true);
    expect(isShelvedEntry(entry({ id: 'c', tier: 'compact' }))).toBe(false);
  });
});

/** Disc diameters from orbit-stage.css (xl 3xl, lg 2xl + sm, md 2xl, sm xl + 2xs). */
const DISC_PX: Readonly<Record<OrbitNodeSize, number>> = { xl: 48, lg: 40, md: 32, sm: 28 };
/** A pill is 26 px tall and 44-96 px wide (orbit-stage.css min/max-width). */
const PILL_HEIGHT = 26;

interface Stage {
  readonly width: number;
  readonly height: number;
}

const nodeBoxes = (nodes: readonly PlacedOrbitNode[], stage: Stage): OrbitBox[] =>
  nodes.map((n) => ({
    cx: (n.leftPct / 100) * stage.width - stage.width / 2,
    cy: (n.topPct / 100) * stage.height - stage.height / 2,
    halfWidth: DISC_PX[n.size] / 2,
    halfHeight: DISC_PX[n.size] / 2,
  }));

/** The e2e's own test: open axis-aligned boxes intersect. */
const overlaps = (a: OrbitBox, b: OrbitBox): boolean =>
  Math.abs(a.cx - b.cx) < a.halfWidth + b.halfWidth &&
  Math.abs(a.cy - b.cy) < a.halfHeight + b.halfHeight;

const TIERS: readonly SizeTier[] = ['primary', 'standard', 'compact', 'shelved'];

/** A hero plus `rest` entries drawn from every tier, user-shelved ones included. */
const boardOf = (tiers: readonly SizeTier[], muted: readonly boolean[]): RankedWatchEntry[] =>
  board([
    { id: 'hero', tier: 'hero', isHero: true },
    ...tiers.map((tier, i) => ({
      id: `w${i}`,
      tier,
      ...(muted[i] ? { shelfReason: 'muted' as const } : {}),
    })),
  ]);

/** Pills that overlap a node at this phase, as `node×pill` indices. */
const collisions = (
  boxes: readonly OrbitBox[],
  pillWidths: readonly number[],
  rings: SatelliteRings,
  elapsedSec: number,
  moving = true,
): string[] =>
  pillWidths.flatMap((width, i) => {
    const p = satellitePoint(i, pillWidths.length, elapsedSec, rings, moving);
    const pill = { cx: p.x, cy: p.y, halfWidth: width / 2, halfHeight: PILL_HEIGHT / 2 };
    return boxes.flatMap((box, n) => (overlaps(box, pill) ? [`${n}×${i}`] : []));
  });

const ringsFor = (
  boxes: readonly OrbitBox[],
  stage: Stage,
  pillWidths: readonly number[],
  fullscreen: boolean,
  arranged = false,
): SatelliteRings =>
  satelliteRings({
    stage,
    nodes: boxes,
    pill: { halfWidth: Math.max(...pillWidths) / 2, halfHeight: PILL_HEIGHT / 2 },
    count: pillWidths.length,
    fullscreen,
    arranged,
  });

describe('clearEllipse', () => {
  const pill = { halfWidth: 48, halfHeight: 13 };

  it('keeps the preferred radii when nothing is in the way', () => {
    expect(clearEllipse({ rx: 300, ry: 200 }, [], pill)).toEqual({ rx: 300, ry: 200 });
    const far = [{ cx: 0, cy: 0, halfWidth: 14, halfHeight: 14 }];
    expect(clearEllipse({ rx: 300, ry: 200 }, far, pill)).toEqual({ rx: 300, ry: 200 });
  });

  it('grows uniformly until the worst grown corner sits on the curve', () => {
    const node = { cx: 0, cy: -186, halfWidth: 14, halfHeight: 14 };
    const { rx, ry } = clearEllipse({ rx: 237, ry: 191 }, [node], pill);
    expect(rx / ry).toBeCloseTo(237 / 191, 9);
    const x = 14 + 48 + SATELLITE_NODE_MARGIN_PX;
    const y = 186 + 14 + 13 + SATELLITE_NODE_MARGIN_PX;
    expect(Math.hypot(x / rx, y / ry)).toBeCloseTo(1, 9);
  });

  it('leaves a zero-size stage alone instead of dividing by zero', () => {
    const node = { cx: 0, cy: 0, halfWidth: 0, halfHeight: 0 };
    expect(clearEllipse({ rx: 0, ry: 0 }, [node], pill)).toEqual({ rx: 0, ry: 0 });
    const rings = satelliteRings({
      stage: { width: 0, height: 0 },
      nodes: [node, node],
      pill: { halfWidth: 0, halfHeight: 0 },
      count: 23,
      fullscreen: false,
      arranged: false,
    });
    for (const r of [rings.outer.rx, rings.outer.ry, rings.inner.rx, rings.inner.ry]) {
      expect(Number.isFinite(r)).toBe(true);
    }
  });

  it('never shrinks', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 20, max: 600, noNaN: true }),
        fc.double({ min: 20, max: 600, noNaN: true }),
        fc.array(
          fc.record({
            cx: fc.double({ min: -400, max: 400, noNaN: true }),
            cy: fc.double({ min: -400, max: 400, noNaN: true }),
            halfWidth: fc.double({ min: 0, max: 30, noNaN: true }),
            halfHeight: fc.double({ min: 0, max: 30, noNaN: true }),
          }),
          { maxLength: 8 },
        ),
        (rx, ry, nodes) => {
          const out = clearEllipse({ rx, ry }, nodes, pill);
          expect(out.rx).toBeGreaterThanOrEqual(rx);
          expect(out.ry).toBeGreaterThanOrEqual(ry);
        },
      ),
    );
  });
});

describe('satellite drift clearance (WCAG 2.5.8 / 2.4.11)', () => {
  it('reproduces the 05-15 defect: the shelf-ring + constant bound let pills cover discs', () => {
    // The pre-fix rule at the e2e /orbit stage (700 x 690, 23 satellites): both ellipses only
    // kept SHELF_RING + 64 px / + 30 px, which clears a disc dead on an axis but not just off it.
    const stage = { width: 700, height: 690 };
    const nodes = placeOrbitNodes(boardOf(['shelved', 'shelved', 'shelved'], []), {
      focusedId: null,
    });
    const boxes = nodeBoxes(nodes, stage);
    const minRx = (stage.width * SHELF_RING.rxPct) / 100 + 64;
    const minRy = (stage.height * SHELF_RING.ryPct) / 100 + 30;
    const outer = { rx: Math.max(minRx, 700 * 0.44), ry: Math.max(minRy, 255) };
    const legacy: SatelliteRings = {
      outer,
      inner: { rx: Math.max(minRx, outer.rx * 0.77), ry: Math.max(minRy, outer.ry * 0.75) },
    };
    const widths = Array.from({ length: 23 }, () => 80);
    const hit = Array.from({ length: 200 }, (_, k) => k).some(
      (k) => collisions(boxes, widths, legacy, (k * SATELLITE_PERIOD_MS) / 200_000).length > 0,
    );
    expect(hit).toBe(true);
  });

  it('a full sweep of the slower ring visits every phase', () => {
    expect(SATELLITE_PERIOD_MS / 1000).toBeGreaterThanOrEqual(
      (Math.PI * 2) / SATELLITE_DRIFT.outer,
    );
    expect(SATELLITE_DRIFT.inner).toBeGreaterThan(SATELLITE_DRIFT.outer);
  });

  it('no pill covers any node disc, for every phase, board, pill mix and stage', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...TIERS), { maxLength: 24 }),
        fc.array(fc.boolean(), { maxLength: 24 }),
        fc.array(fc.integer({ min: 44, max: 96 }), { minLength: 1, maxLength: 30 }),
        fc.record({
          width: fc.integer({ min: 320, max: 1600 }),
          height: fc.integer({ min: 410, max: 1000 }),
        }),
        fc.double({ min: 0, max: SATELLITE_PERIOD_MS / 1000, noNaN: true }),
        fc.boolean(),
        fc.boolean(),
        (tiers, muted, pillWidths, stage, elapsedSec, fullscreen, arranged) => {
          const nodes = placeOrbitNodes(boardOf(tiers, muted), { focusedId: null });
          const boxes = nodeBoxes(nodes, stage);
          const rings = ringsFor(boxes, stage, pillWidths, fullscreen, arranged);
          expect(collisions(boxes, pillWidths, rings, elapsedSec, !arranged)).toEqual([]);
        },
      ),
      { numRuns: 400 },
    );
  });

  it('holds through a dense sweep of the e2e stages', () => {
    const stages: ReadonlyArray<readonly [Stage, boolean]> = [
      [{ width: 700, height: 690 }, true],
      [{ width: 672, height: 450 }, false],
      [{ width: 560, height: 410 }, false],
      [{ width: 1100, height: 900 }, true],
    ];
    const widths = [44, 81, 80, 75, 66, 61, 63, 78, 64, 64, 76, 75, 59, 76, 56, 75, 51, 66, 67, 96];
    for (const shelved of [0, 3, 7, 12]) {
      const tiers: SizeTier[] = [
        'primary',
        'primary',
        'standard',
        'compact',
        'compact',
        ...Array.from({ length: shelved }, (): SizeTier => 'shelved'),
      ];
      const nodes = placeOrbitNodes(boardOf(tiers, []), { focusedId: null });
      for (const [stage, fullscreen] of stages) {
        const boxes = nodeBoxes(nodes, stage);
        for (const count of [5, 12, 13, 23, 30]) {
          const pills = Array.from({ length: count }, (_, i) => widths[i % widths.length] ?? 96);
          const rings = ringsFor(boxes, stage, pills, fullscreen);
          for (let ms = 0; ms <= SATELLITE_PERIOD_MS; ms += 100) {
            expect(collisions(boxes, pills, rings, ms / 1000)).toEqual([]);
          }
        }
      }
    }
  });

  it('keeps the preferred ellipses when no node is in the way', () => {
    const stage = { width: 700, height: 690 };
    const rings = ringsFor([], stage, [96, 80], true, false);
    expect(rings.outer).toEqual({ rx: 308, ry: 255 });
    const two = ringsFor(
      [],
      stage,
      Array.from({ length: 23 }, () => 80),
      true,
      false,
    );
    expect(two.outer).toEqual({ rx: 308, ry: 255 });
    expect(two.inner.rx).toBeCloseTo(308 * 0.77, 9);
    expect(two.inner.ry).toBeCloseTo(255 * 0.75, 9);
  });

  it('keeps the designed distance between the two rings, so pills never crowd each other', () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...TIERS), { maxLength: 24 }),
        fc.record({
          width: fc.integer({ min: 320, max: 1600 }),
          height: fc.integer({ min: 410, max: 1000 }),
        }),
        fc.integer({ min: 13, max: 30 }),
        fc.boolean(),
        fc.boolean(),
        (tiers, stage, count, fullscreen, arranged) => {
          const boxes = nodeBoxes(placeOrbitNodes(boardOf(tiers, []), { focusedId: null }), stage);
          const pills = Array.from({ length: count }, () => 96);
          const free = ringsFor([], stage, pills, fullscreen, arranged);
          const rings = ringsFor(boxes, stage, pills, fullscreen, arranged);
          expect(rings.outer.rx - rings.inner.rx).toBeGreaterThanOrEqual(
            free.outer.rx - free.inner.rx - 1e-9,
          );
          // Vertically: the designed stagger, capped at a pill height plus clear air.
          expect(rings.outer.ry - rings.inner.ry).toBeGreaterThanOrEqual(
            Math.min(free.outer.ry - free.inner.ry, PILL_HEIGHT + SATELLITE_RING_AIR_PX) - 1e-9,
          );
          expect(rings.outer.ry - rings.inner.ry).toBeGreaterThan(PILL_HEIGHT);
          expect(rings.outer.rx).toBeGreaterThanOrEqual(free.outer.rx);
          expect(rings.inner.ry).toBeGreaterThanOrEqual(free.inner.ry);
        },
      ),
    );
  });

  it('grows along the axis the stage has room for (the e2e /orbit geometry)', () => {
    // A tall node shelf under a wide satellite ellipse. Scaling the inner ring uniformly would push
    // the outer ring off the stage sideways; the fit grows mostly in height, where there is room.
    const stage = { width: 700, height: 690 };
    const tiers: SizeTier[] = [
      ...Array.from({ length: 5 }, (): SizeTier => 'compact'),
      ...Array.from({ length: 7 }, (): SizeTier => 'shelved'),
    ];
    const boxes = nodeBoxes(placeOrbitNodes(boardOf(tiers, []), { focusedId: null }), stage);
    const pill = { halfWidth: 48, halfHeight: PILL_HEIGHT / 2 };
    const rings = ringsFor(
      boxes,
      stage,
      Array.from({ length: 23 }, () => 96),
      true,
    );
    const uniform = clearEllipse({ rx: 308 * 0.77, ry: 255 * 0.75 }, boxes, pill);
    expect(rings.inner.rx).toBeLessThan(uniform.rx);
    // The outer ring keeps its preferred width (already at the stage's side edges) and every pill
    // stays within the stage's height.
    expect(rings.outer.rx).toBe(308);
    expect(rings.outer.ry + pill.halfHeight).toBeLessThanOrEqual(stage.height / 2 + 0.5);
    expect(rings.inner.ry).toBeGreaterThan(uniform.ry);
  });

  it('parked pills on the two rings leave each other a 24px target (default 23 satellites)', () => {
    // The Overview stage at 1280 and 640 wide, where the rings run closest at the sides.
    const rings = { outer: { rx: 263, ry: 134 }, inner: { rx: 203, ry: 102 } };
    const width = 88;
    for (let i = 0; i < 23; i += 1) {
      for (let j = 0; j < i; j += 1) {
        const a = satellitePoint(i, 23, 0, rings, false);
        const b = satellitePoint(j, 23, 0, rings, false);
        const across = width - Math.abs(a.x - b.x);
        const down = PILL_HEIGHT - Math.abs(a.y - b.y);
        if (across <= 0 || down <= 0) continue;
        // Whichever strip is covered, the rest of the pill still offers 24px both ways.
        expect(Math.max(width - across, 0)).toBeGreaterThanOrEqual(24);
      }
    }
  });

  it("after one slot period every pill sits on its neighbour's starting slot", () => {
    const rings = { outer: { rx: 300, ry: 200 }, inner: { rx: 230, ry: 150 } };
    for (const count of [1, 5, 12, 13, 23, 30]) {
      const ms = satelliteSlotPeriodMs(count);
      const twoRings = count > 12;
      const ringOf = (i: number): number[] =>
        Array.from({ length: count }, (_, k) => k).filter((k) => !twoRings || k % 2 === i % 2);
      // For each ring, the pills that have swept a full slot cover the whole ring between them.
      for (const i of [0, 1]) {
        const members = ringOf(i);
        if (members.length === 0) continue;
        const speed = i === 0 || !twoRings ? SATELLITE_DRIFT.outer : SATELLITE_DRIFT.inner;
        const slotSec = (Math.PI * 2) / members.length / speed;
        expect(ms / 1000).toBeGreaterThanOrEqual(slotSec - 1e-9);
        members.forEach((k, slot) => {
          const next = members[(slot + 1) % members.length] ?? k;
          const moved = satellitePoint(k, count, slotSec, rings, true);
          const start = satellitePoint(next, count, 0, rings, true);
          expect(moved.x).toBeCloseTo(start.x, 6);
          expect(moved.y).toBeCloseTo(start.y, 6);
        });
      }
    }
    expect(satelliteSlotPeriodMs(1)).toBe(SATELLITE_PERIOD_MS);
  });

  it('parks every pill in place when not moving', () => {
    const rings = { outer: { rx: 300, ry: 200 }, inner: { rx: 230, ry: 150 } };
    expect(satellitePoint(3, 23, 42, rings, false)).toEqual(satellitePoint(3, 23, 0, rings, false));
    // An even count parks on the starting slots the drift leaves from.
    const parked = satellitePoint(3, 24, 42, rings, false);
    const start = satellitePoint(3, 24, 0, rings, true);
    expect(parked.x).toBeCloseTo(start.x, 9);
    expect(parked.y).toBeCloseTo(start.y, 9);
    expect(satellitePoint(0, 5, 0, rings, true)).toEqual({ x: expect.closeTo(0, 9), y: -200 });
    // Above 12 satellites odd indices ride the inner ring.
    expect(satellitePoint(1, 13, 0, rings, true).y).toBeGreaterThan(-200);
  });
});

/**
 * Pure Orbit placement (D-01..D-04, D-16). The orbit is a view of the engine's decision, not a
 * second ranking: input order is salience order and is preserved one-to-one, so the node DOM order
 * equals the In-orbit list order (BOARD-02). Geometry only encodes what the engine already decided:
 *
 * - the hero docks front-center, below the globe's midline, and stays there whatever is focused
 *   (D-03: focusing a node marks it, it never takes the dock);
 * - tier → node size (hero > primary > standard > compact);
 * - rank → proximity: ranks 1-4 on the inner ring, the rest of the board on the middle ring;
 * - shelved Watches (engine calm shelf or user-shelved) on a dimmed outermost ring, still present
 *   and labelled with why (D-16: nothing is silently removed).
 *
 * No clock, no randomness, no DOM: the same entries always land on the same coordinates.
 */

import type { ShelfReason } from '../state/boardCandidates';
import type { RankedWatchEntry } from '../state/boardStore';

export type OrbitNodeSize = 'xl' | 'lg' | 'md' | 'sm';

export interface PlacedOrbitNode {
  readonly id: string;
  /** Percent of the stage width, 0-100. */
  readonly leftPct: number;
  /** Percent of the stage height, 0-100. */
  readonly topPct: number;
  readonly size: OrbitNodeSize;
  /** The engine's hero, docked front-center. Exactly one per non-empty orbit. */
  readonly docked: boolean;
  readonly focused: boolean;
  /** On the calm-shelf ring. */
  readonly dimmed: boolean;
  /** Why it is on the shelf, in words; present exactly when `dimmed`. */
  readonly shelfLabel?: string;
}

export interface PlaceOrbitOptions {
  readonly focusedId: string | null;
}

/** Front-center dock, below the globe midline so the hero reads as nearest. */
export const ORBIT_DOCK = { leftPct: 50, topPct: 58 } as const;

interface Ring {
  readonly rxPct: number;
  readonly ryPct: number;
  /** Radians left empty around the bottom of the ring so nothing crowds the dock. */
  readonly bottomGap: number;
}

/** Ranks 1-4 after the hero. */
export const INNER_RING: Ring = { rxPct: 11, ryPct: 12, bottomGap: 0.7 };
/** The rest of the board. */
export const MIDDLE_RING: Ring = { rxPct: 17, ryPct: 19, bottomGap: 0.45 };
/**
 * The calm shelf: at least 1.4 × the middle ring on both axes, so shelved discs sit outermost.
 * Satellite clearance is not derived from this ring but from the measured node boxes
 * (`satelliteRings`), which also covers the diagonal phases a ring-plus-constant bound missed.
 */
export const SHELF_RING: Ring = { rxPct: 24, ryPct: 27, bottomGap: 0 };

const INNER_RING_CAPACITY = 4;

const SHELF_LABELS: Readonly<Record<ShelfReason, string>> = {
  muted: 'Muted',
  snoozed: 'Snoozed',
  // 05-14's user shelve; distinct from the engine's own calm shelf below.
  shelved: 'Shelved by you',
  paused: 'Paused',
  'essential-only': 'Essential only',
  engine: 'Shelved',
};

/** On the shelf: the engine's calm shelf (tier `shelved`) or a user shelf reason. */
export const isShelvedEntry = (entry: RankedWatchEntry): boolean =>
  entry.shelfReason !== undefined || entry.rankItem.tier === 'shelved' || entry.rankItem.shelved;

/** The words a shelved node carries; "Shelved" when the engine shelved it without a user reason. */
export const shelfLabelFor = (entry: RankedWatchEntry): string =>
  SHELF_LABELS[entry.shelfReason ?? 'engine'];

export interface OrbitSplit {
  readonly board: readonly RankedWatchEntry[];
  readonly shelf: readonly RankedWatchEntry[];
}

/**
 * The orbit's input order: on-board entries in engine order, then the calm shelf (engine-shelved
 * entries in engine order, then user-shelved entries). The shelf is the outermost ring, so it is
 * also last in the DOM; the In-orbit list uses the same split so both read in one order.
 */
export const splitOrbitEntries = (
  entries: readonly RankedWatchEntry[],
  shelvedEntries: readonly RankedWatchEntry[] = [],
): OrbitSplit => {
  const seen = new Set<string>();
  const board: RankedWatchEntry[] = [];
  const shelf: RankedWatchEntry[] = [];
  for (const entry of [...entries, ...shelvedEntries]) {
    if (seen.has(entry.watch.id)) continue;
    seen.add(entry.watch.id);
    // The hero is never shelved, even if a stale tier says otherwise.
    if (isShelvedEntry(entry) && !entry.rankItem.isHero) shelf.push(entry);
    else board.push(entry);
  }
  return { board, shelf };
};

const sizeForEntry = (entry: RankedWatchEntry): OrbitNodeSize => {
  switch (entry.rankItem.tier) {
    case 'hero':
      return 'xl';
    case 'primary':
      return 'lg';
    case 'standard':
      return 'md';
    default:
      return 'sm';
  }
};

/** Even slots on an ellipse, centred on the top and leaving `bottomGap` free at the bottom. */
const ringPoint = (
  ring: Ring,
  slot: number,
  total: number,
): { leftPct: number; topPct: number } => {
  const span = Math.PI * 2 - ring.bottomGap * 2;
  const angle = -Math.PI / 2 - span / 2 + (span * (slot + 0.5)) / Math.max(1, total);
  return {
    leftPct: round(50 + Math.cos(angle) * ring.rxPct),
    topPct: round(50 + Math.sin(angle) * ring.ryPct),
  };
};

const round = (n: number): number => Math.round(n * 100) / 100;

const dockIndex = (entries: readonly RankedWatchEntry[]): number => {
  const hero = entries.findIndex((e) => e.rankItem.isHero);
  if (hero >= 0) return hero;
  // No hero for one tick after a board switch: dock the first entry the engine kept on the board.
  const firstOnBoard = entries.findIndex((e) => !isShelvedEntry(e));
  return Math.max(firstOnBoard, 0);
};

export const placeOrbitNodes = (
  entries: readonly RankedWatchEntry[],
  opts: PlaceOrbitOptions,
): readonly PlacedOrbitNode[] => {
  if (entries.length === 0) return [];
  const docked = dockIndex(entries);

  const onBoard: number[] = [];
  const onShelf: number[] = [];
  entries.forEach((entry, idx) => {
    if (idx === docked) return;
    if (isShelvedEntry(entry)) onShelf.push(idx);
    else onBoard.push(idx);
  });
  const inner = onBoard.slice(0, INNER_RING_CAPACITY);
  const middle = onBoard.slice(INNER_RING_CAPACITY);

  const slotOf = new Map<number, { leftPct: number; topPct: number }>();
  const ringed: ReadonlyArray<readonly [Ring, readonly number[]]> = [
    [INNER_RING, inner],
    [MIDDLE_RING, middle],
    [SHELF_RING, onShelf],
  ];
  for (const [ring, members] of ringed) {
    members.forEach((idx, slot) => {
      slotOf.set(idx, ringPoint(ring, slot, members.length));
    });
  }

  return entries.map((entry, idx): PlacedOrbitNode => {
    const id = entry.watch.id;
    const focused = id === opts.focusedId;
    if (idx === docked) {
      return { id, ...ORBIT_DOCK, size: 'xl', docked: true, focused, dimmed: false };
    }
    const point = slotOf.get(idx) ?? ORBIT_DOCK;
    if (isShelvedEntry(entry)) {
      return {
        id,
        ...point,
        size: 'sm',
        docked: false,
        focused,
        dimmed: true,
        shelfLabel: shelfLabelFor(entry),
      };
    }
    return { id, ...point, size: sizeForEntry(entry), docked: false, focused, dimmed: false };
  });
};

// ---------------------------------------------------------------------------------------------
// Satellite drift (WCAG 2.5.8 / 2.4.11): no satellite pill may ever cover an interest node's disc.
// ---------------------------------------------------------------------------------------------

/** Satellite drift, radians per second of unfrozen time; the outer ring is the slower one. */
export const SATELLITE_DRIFT = { outer: 0.045, inner: 0.065 } as const;

/** One full turn of the slower (outer) ring, ms: every pill visits every phase within it. */
export const SATELLITE_PERIOD_MS = Math.ceil(((Math.PI * 2) / SATELLITE_DRIFT.outer) * 1000);

/** Above this many satellites the pills split over two staggered ellipses. */
const SATELLITE_TWO_RING_THRESHOLD = 12;

/** Clear air kept between any satellite pill and any node disc, px. */
export const SATELLITE_NODE_MARGIN_PX = 4;

/** Clear air between an outer-ring and an inner-ring pill passing at the top or bottom, px. */
export const SATELLITE_RING_AIR_PX = 10;

/** Pills per ring: above 12 satellites even indices ride the outer ring, odd ones the inner. */
const ringTotals = (count: number): { readonly outer: number; readonly inner: number } =>
  count > SATELLITE_TWO_RING_THRESHOLD
    ? { outer: Math.ceil(count / 2), inner: Math.floor(count / 2) }
    : { outer: count, inner: 0 };

/** An axis-aligned box in px, centred `cx`/`cy` from the stage centre. */
export interface OrbitBox {
  readonly cx: number;
  readonly cy: number;
  readonly halfWidth: number;
  readonly halfHeight: number;
}

/** Half-extents of a satellite pill, px. */
export interface PillExtent {
  readonly halfWidth: number;
  readonly halfHeight: number;
}

/** An ellipse centred on the stage centre, radii in px. */
export interface OrbitEllipse {
  readonly rx: number;
  readonly ry: number;
}

export interface SatelliteRings {
  readonly outer: OrbitEllipse;
  readonly inner: OrbitEllipse;
}

export interface SatelliteRingInput {
  readonly stage: { readonly width: number; readonly height: number };
  /** Every node's clickable box (its disc, 05-13), px from the stage centre. */
  readonly nodes: readonly OrbitBox[];
  /** The widest and tallest pill on the stage. */
  readonly pill: PillExtent;
  /** How many pills drift; above 12 they split over both rings. */
  readonly count: number;
  readonly fullscreen: boolean;
  /** "Satellites · N" pressed: pills parked on slightly wider radii. */
  readonly arranged: boolean;
}

/** A node box grown by the pill's half-extents and the margin, folded into the +x/+y quadrant. */
interface Corner {
  readonly x: number;
  readonly y: number;
}

const grownCorners = (nodes: readonly OrbitBox[], pill: PillExtent, margin: number): Corner[] =>
  nodes.map((node) => ({
    x: Math.abs(node.cx) + node.halfWidth + pill.halfWidth + margin,
    y: Math.abs(node.cy) + node.halfHeight + pill.halfHeight + margin,
  }));

/** A zero-size stage (hidden, not laid out yet) has nothing to clear and nothing to divide by. */
const isDrawable = (e: OrbitEllipse): boolean => e.rx > 0 && e.ry > 0;

/** The worst corner's radius in `preferred`'s own metric, at least 1. */
const uniformScale = (preferred: OrbitEllipse, corners: readonly Corner[]): number =>
  corners.reduce(
    (worst, c) => Math.max(worst, Math.hypot(c.x / preferred.rx, c.y / preferred.ry)),
    1,
  );

/**
 * The smallest uniform scale (≥ 1) of `preferred` whose curve never brings a pill's box over a
 * node's box, at any phase.
 *
 * A pill centred at p overlaps node box N exactly when p lies inside N grown by the pill's
 * half-extents (a Minkowski sum, still an axis-aligned box). The pill centre runs along the
 * ellipse, so it is enough that every grown box (plus margin) lies inside the ellipse: a box is
 * convex and the ellipse symmetric, so it lies inside when its farthest corner does.
 */
export const clearEllipse = (
  preferred: OrbitEllipse,
  nodes: readonly OrbitBox[],
  pill: PillExtent,
  margin: number = SATELLITE_NODE_MARGIN_PX,
): OrbitEllipse => {
  if (!isDrawable(preferred)) return preferred;
  const scale = uniformScale(preferred, grownCorners(nodes, pill, margin));
  return { rx: preferred.rx * scale, ry: preferred.ry * scale };
};

/** The least `ry` (≥ `floor`) that keeps every corner inside an ellipse of half-width `rx`. */
const minRyFor = (rx: number, corners: readonly Corner[], floor: number): number => {
  let ry = floor;
  for (const c of corners) {
    const room = 1 - (c.x / rx) ** 2;
    ry = Math.max(ry, room > 0 ? c.y / Math.sqrt(room) : Number.POSITIVE_INFINITY);
  }
  return ry;
};

const FIT_SAMPLES = 48;
const SCORE_EPSILON = 1e-9;

/**
 * The ellipse that clears every corner, grown from `preferred` along whichever axis the stage has
 * room for. Candidates run along the clearance boundary (each half-width paired with its least
 * half-height) from the narrowest feasible one to the uniform scale-up. The winner first keeps
 * the ellipse it drives (`max(floor, e + gap)`: the outer ring when this is the inner) inside
 * `bound`, or as little outside it as possible; then it grows least from `preferred`. A preferred
 * ellipse that already clears is returned unchanged.
 */
const fitEllipse = (
  preferred: OrbitEllipse,
  corners: readonly Corner[],
  bound: OrbitEllipse,
  gap: OrbitEllipse,
  floor: OrbitEllipse,
): OrbitEllipse => {
  if (!isDrawable(preferred)) return preferred;
  const widest = corners.reduce((m, c) => Math.max(m, c.x), 0);
  const lo = Math.max(preferred.rx, widest + 0.5);
  const hi = Math.max(lo, preferred.rx * uniformScale(preferred, corners));
  const score = (e: OrbitEllipse): readonly [number, number] => [
    Math.max(
      1,
      Math.max(floor.rx, e.rx + gap.rx) / bound.rx,
      Math.max(floor.ry, e.ry + gap.ry) / bound.ry,
    ),
    Math.max(e.rx / preferred.rx, e.ry / preferred.ry),
  ];
  let best: OrbitEllipse = { rx: hi, ry: minRyFor(hi, corners, preferred.ry) };
  let [bestOut, bestGrowth] = score(best);
  for (let k = 0; k < FIT_SAMPLES; k += 1) {
    const rx = lo + ((hi - lo) * k) / FIT_SAMPLES;
    const candidate = { rx, ry: minRyFor(rx, corners, preferred.ry) };
    const [out, growth] = score(candidate);
    const better =
      out < bestOut - SCORE_EPSILON ||
      (out <= bestOut + SCORE_EPSILON && growth < bestGrowth - SCORE_EPSILON);
    if (better) {
      best = candidate;
      bestOut = out;
      bestGrowth = growth;
    }
  }
  return best;
};

/**
 * Both satellite ellipses. The preferred radii come from the stage as before; when nodes are in
 * the way the rings grow just enough to clear every node box (`fitEllipse`), and the outer ring
 * keeps its distance outside the inner one (the designed stagger; vertically at least a
 * pill height plus clear air), so pills on the two rings never crowd each other. Only the outer
 * ring is used up to 12 satellites.
 */
export const satelliteRings = (input: SatelliteRingInput): SatelliteRings => {
  const { stage, nodes, pill, count, fullscreen, arranged } = input;
  const baseRx = Math.min(stage.width * 0.44, fullscreen ? 365 : 300);
  const baseRy = Math.min(stage.height * 0.44, fullscreen ? 255 : 204);
  const outerPref = { rx: baseRx * (arranged ? 1.03 : 1), ry: baseRy * (arranged ? 1.03 : 1) };
  const innerPref = {
    rx: baseRx * (arranged ? 0.79 : 0.77),
    ry: baseRy * (arranged ? 0.77 : 0.75),
  };
  const corners = grownCorners(nodes, pill, SATELLITE_NODE_MARGIN_PX);
  // Keep a whole pill on the stage where the stage allows it.
  const bound = {
    rx: Math.max(1, stage.width / 2 - pill.halfWidth),
    ry: Math.max(1, stage.height / 2 - pill.halfHeight),
  };
  const none = { rx: 0, ry: 0 };
  if (ringTotals(count).inner === 0) {
    const outer = fitEllipse(outerPref, corners, bound, none, outerPref);
    return { outer, inner: innerPref };
  }
  // The rings' designed stagger; vertically no more than a pill height plus clear air, so two pills
  // passing at the top or bottom never touch, yet the outer ring stays as low as it can.
  const gap = {
    rx: outerPref.rx - innerPref.rx,
    ry: Math.min(outerPref.ry - innerPref.ry, 2 * pill.halfHeight + SATELLITE_RING_AIR_PX),
  };
  const inner = fitEllipse(innerPref, corners, bound, gap, outerPref);
  // The outer ring encloses the inner one, so it clears every node too.
  const outer = {
    rx: Math.max(outerPref.rx, inner.rx + gap.rx),
    ry: Math.max(outerPref.ry, inner.ry + gap.ry),
  };
  return { outer, inner };
};

/**
 * Drift time, ms, after which every pill of `count` has moved onto its neighbour's starting slot
 * on both rings: within it the pills together pass over every angle of both ellipses.
 */
export const satelliteSlotPeriodMs = (count: number): number => {
  const totals = ringTotals(count);
  const outer = (Math.PI * 2) / Math.max(1, totals.outer) / SATELLITE_DRIFT.outer;
  const inner = totals.inner > 0 ? (Math.PI * 2) / totals.inner / SATELLITE_DRIFT.inner : 0;
  return Math.ceil(Math.max(outer, inner) * 1000);
};

/**
 * Where pill `index` of `count` sits after `elapsedSec` of drift, px from the stage centre. Above
 * 12 satellites even indices take the outer ring and odd ones the inner, staggered half a slot.
 *
 * `moving` false parks the pills (arranged, or reduced motion) evenly around both rings together.
 * With an odd count the rings hold different numbers of pills, so per-ring slots drift into line
 * with each other; at the sides, where the rings are closest, parked pills then covered one
 * another for good (WCAG 2.5.8). With an even count both layouts are the same.
 */
export const satellitePoint = (
  index: number,
  count: number,
  elapsedSec: number,
  rings: SatelliteRings,
  moving: boolean,
): { readonly x: number; readonly y: number } => {
  const twoRings = count > SATELLITE_TWO_RING_THRESHOLD;
  const isOuter = !twoRings || index % 2 === 0;
  const slot = twoRings ? Math.floor(index / 2) : index;
  const totals = ringTotals(count);
  const total = Math.max(1, isOuter ? totals.outer : totals.inner);
  const offset = isOuter ? 0 : Math.PI / total;
  const speed = isOuter ? SATELLITE_DRIFT.outer : SATELLITE_DRIFT.inner;
  const turn = moving
    ? (slot / total) * Math.PI * 2 + offset + elapsedSec * speed
    : (index / Math.max(1, count)) * Math.PI * 2;
  const angle = turn - Math.PI / 2;
  const ring = isOuter ? rings.outer : rings.inner;
  return { x: Math.cos(angle) * ring.rx, y: Math.sin(angle) * ring.ry };
};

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
 * The calm shelf: at least 1.4 × the middle ring on both axes. The satellite ellipses are sized
 * from this ring (OrbitStageIsland), so a shelved disc never sits on a satellite pill.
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

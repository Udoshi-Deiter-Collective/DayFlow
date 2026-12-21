import type { SizeTier } from '@dayflow/core';
import { describe, expect, it } from 'vitest';
import type { ShelfReason } from '../state/boardCandidates';
import type { RankedWatchEntry } from '../state/boardStore';
import {
  isShelvedEntry,
  MIDDLE_RING,
  ORBIT_DOCK,
  type PlacedOrbitNode,
  placeOrbitNodes,
  SHELF_RING,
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

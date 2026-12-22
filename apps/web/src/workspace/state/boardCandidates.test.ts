import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { DEFAULT_WATCH_ORDER } from '../board/watchBindings';
import type { PromotedHubSignal } from '../hub/hubSalience';
import { boardKeyFor, defaultScenariosState, scenarioWatchIds } from '../scenarios/scenariosStore';
import {
  accountFor,
  type BoardCandidateArgs,
  buildBoardCandidates,
  HUB_CALM_HORIZON,
  HUB_URGENT_HORIZON,
  partitionRanked,
} from './boardCandidates';
import { alphaStubBoardEngine, type RankedBoardSnapshot } from './boardEnginePort';
import type { WorkspaceStory, WorkspaceWatch } from './boardModel';

const NOW = 1_781_524_800_000;
const HOUR = 3_600_000;

const watch = (id: string, extra: Partial<WorkspaceWatch> = {}): WorkspaceWatch => ({
  id,
  name: `Watch ${id}`,
  kind: 'Kind',
  source: 'Source',
  mode: 'Daily brief',
  ...extra,
});

const DEFAULTS: readonly WorkspaceWatch[] = DEFAULT_WATCH_ORDER.map((id) => watch(id));

const story = (parentId: string, extra: Partial<WorkspaceStory> = {}): WorkspaceStory => ({
  id: `${parentId}-s`,
  parentId,
  watchName: parentId,
  kind: 'Kind',
  source: 'Desk',
  mode: 'Daily brief',
  headline: 'Headline',
  dek: 'Dek',
  age: '1m ago',
  timestamp: NOW - 60_000,
  ...extra,
});

const args = (over: Partial<BoardCandidateArgs> = {}): BoardCandidateArgs => ({
  watches: DEFAULTS,
  storiesByWatch: new Map(),
  mutedUntil: {},
  essentialOnly: false,
  scenarioWatchIds: null,
  boardKey: 'all',
  now: NOW,
  ...over,
});

const hub = (id: string, extra: Partial<PromotedHubSignal> = {}): PromotedHubSignal => ({
  id,
  name: id,
  kind: 'Tech & work',
  source: 'Calendar',
  mode: 'Alert me',
  urgent: true,
  updateCount: 1,
  latestAt: NOW - 30_000,
  whyHint: 'Starts in 5 min',
  headline: 'Standup',
  dek: 'Starts in 5 min',
  age: 'now',
  ...extra,
});

describe('buildBoardCandidates (BOARD-06)', () => {
  it('passes every Watch to the engine and shelves paused, muted and essential-hidden ones with a reason', () => {
    const watches = DEFAULTS.map((w) => (w.id === '1' ? { ...w, paused: true } : w));
    const set = buildBoardCandidates(
      args({ watches, mutedUntil: { culture: NOW + HOUR }, essentialOnly: true }),
    );
    expect(set.engine).toHaveLength(13);
    expect(set.rank).toHaveLength(13);
    expect(set.shelfReasons['1']).toBe('paused');
    expect(set.shelfReasons['culture']).toBe('muted');
    expect(set.shelfReasons['world']).toBe('essential-only');
    expect(set.shelfReasons['weather']).toBeUndefined();
    expect(set.shelfReasons['local']).toBeUndefined();
    const byId = new Map(set.engine.map((c) => [c.id, c]));
    expect(byId.get('1')?.shelved).toBe(true);
    expect(byId.get('culture')?.muted).toBe(true);
    expect(byId.get('culture')?.shelved).toBe(false);
    expect(byId.get('world')?.shelved).toBe(true);
    expect(set.outsideIds).toEqual([]);
    expect(set.total).toBe(13);
  });

  it('keeps a pinned and muted Watch pinned for the engine but shelves it as muted', () => {
    const watches = DEFAULTS.map((w) => (w.id === 'tech' ? { ...w, pinned: true } : w));
    const set = buildBoardCandidates(args({ watches, mutedUntil: { tech: NOW + HOUR } }));
    const tech = set.engine.find((c) => c.id === 'tech');
    expect(tech?.pinned).toBe(true);
    expect(tech?.muted).toBe(true);
    expect(set.shelfReasons['tech']).toBe('muted');
  });

  it('shelves a user-shelved Watch with reason shelved, flagged shelved for the engine (05-14)', () => {
    const watches = DEFAULTS.map((w) =>
      w.id === 'culture'
        ? { ...w, shelved: true }
        : w.id === 'tech'
          ? { ...w, shelved: true, paused: true }
          : w,
    );
    const set = buildBoardCandidates(args({ watches, mutedUntil: { social: NOW + HOUR } }));
    expect(set.shelfReasons['culture']).toBe('shelved');
    // Precedence: muted > snoozed > shelved > paused > essential-only.
    expect(set.shelfReasons['tech']).toBe('shelved');
    const culture = set.engine.find((c) => c.id === 'culture');
    expect(culture?.shelved).toBe(true);
    expect(culture?.muted).toBe(false);
    const part = partitionRanked(set, alphaStubBoardEngine.rank(set.rank, { now: NOW }));
    expect(part.shelved.map((i) => i.id)).toContain('culture');
    expect(part.reasons['culture']).toBe('shelved');
    expect(part.visible.map((i) => i.id)).not.toContain('culture');

    const both = buildBoardCandidates(
      args({
        watches: DEFAULTS.map((w) => (w.id === 'culture' ? { ...w, shelved: true } : w)),
        mutedUntil: { culture: NOW + HOUR },
      }),
    );
    expect(both.shelfReasons['culture']).toBe('muted');
  });

  it('treats an expired mute as no mute', () => {
    const set = buildBoardCandidates(args({ mutedUntil: { tech: NOW - 1 } }));
    expect(set.shelfReasons['tech']).toBeUndefined();
    expect(set.engine.find((c) => c.id === 'tech')?.muted).toBe(false);
  });

  it('passes a live snooze through and shelves it as snoozed; a lapsed snooze is not shelved', () => {
    const watches = DEFAULTS.map((w) =>
      w.id === 'world'
        ? { ...w, snoozedUntil: NOW + HOUR }
        : w.id === 'social'
          ? { ...w, snoozedUntil: NOW - HOUR }
          : w,
    );
    const set = buildBoardCandidates(args({ watches }));
    expect(set.engine.find((c) => c.id === 'world')?.snoozedUntil).toBe(NOW + HOUR);
    expect(set.shelfReasons['world']).toBe('snoozed');
    expect(set.shelfReasons['social']).toBeUndefined();
    expect('snoozedUntil' in (set.engine.find((c) => c.id === 'tech') ?? {})).toBe(false);
  });

  it('makes the Work scenario its own board: 7 Watches in, 6 outside', () => {
    const scenarios = { ...defaultScenariosState(), active: ['work' as const] };
    const ids = scenarioWatchIds(scenarios);
    const set = buildBoardCandidates(
      args({ scenarioWatchIds: ids, boardKey: boardKeyFor(scenarios.active) }),
    );
    expect(set.boardKey).toBe('work');
    expect(set.engine.map((c) => c.id).sort()).toEqual(
      ['tech', 'world', 'fintech', 'weather', 'local', '1', '2'].sort(),
    );
    expect(set.outsideIds).toHaveLength(6);
  });

  it('derives stable board keys', () => {
    expect(boardKeyFor(['all'])).toBe('all');
    expect(boardKeyFor([])).toBe('all');
    expect(boardKeyFor(['work', 'school'])).toBe('school+work');
    expect(boardKeyFor(['school', 'work'])).toBe('school+work');
  });

  it('sets hasDeepLink only for desk Watches whose lead story has a URL', () => {
    const stories = new Map<string, readonly WorkspaceStory[]>([
      ['world', [story('world', { url: 'https://example.org/a' })]],
      ['culture', [story('culture')]],
      ['1', [story('1', { url: 'https://example.org/b' })]],
      ['custom-1', [story('custom-1', { url: 'https://example.org/c' })]],
    ]);
    const set = buildBoardCandidates(
      args({
        watches: [...DEFAULTS, watch('custom-1')],
        storiesByWatch: stories,
      }),
    );
    const byId = new Map(set.engine.map((c) => [c.id, c]));
    expect(byId.get('world')?.hasDeepLink).toBe(true);
    expect(byId.get('culture')?.hasDeepLink).toBe(false);
    expect(byId.get('1')?.hasDeepLink).toBe(true);
    expect(byId.get('custom-1')?.hasDeepLink).toBe(false);
  });

  it('carries Hub signals onto every board with Horizon, freshness, masking and the same shelf rules', () => {
    const signals = [
      hub('hub-meeting-up-next'),
      hub('hub-pr-reviews', { urgent: false }),
      hub('hub-inbox-spike', { urgent: false }),
    ];
    const set = buildBoardCandidates(
      args({
        hubSignals: signals,
        scenarioWatchIds: new Set(['tech']),
        mutedUntil: { 'hub-inbox-spike': NOW + HOUR },
        essentialOnly: true,
        masked: true,
      }),
    );
    expect(set.total).toBe(16);
    expect(set.outsideIds).toHaveLength(12);
    const meeting = set.engine.find((c) => c.id === 'hub-meeting-up-next');
    expect(meeting?.horizon).toBe(HUB_URGENT_HORIZON);
    expect(meeting?.lastNewAt).toBe(NOW - 30_000);
    expect(set.engine.find((c) => c.id === 'hub-pr-reviews')?.horizon).toBe(HUB_CALM_HORIZON);
    expect(set.shelfReasons['hub-meeting-up-next']).toBeUndefined();
    expect(set.shelfReasons['hub-pr-reviews']).toBe('essential-only');
    expect(set.shelfReasons['hub-inbox-spike']).toBe('muted');
    expect(set.rank.find((c) => c.id === 'hub-meeting-up-next')?.whyHint).toBe(
      'Masked by Privacy Curtain',
    );
  });
});

describe('partitionRanked', () => {
  it('returns user-shelved Watches on the shelf with their reason under the stub', () => {
    const watches = DEFAULTS.map((w) => (w.id === '1' ? { ...w, paused: true } : w));
    const set = buildBoardCandidates(args({ watches, mutedUntil: { tech: NOW + HOUR } }));
    const part = partitionRanked(set, alphaStubBoardEngine.rank(set.rank, { now: NOW }));
    expect(part.visible).toHaveLength(11);
    expect(part.shelved.map((i) => i.id).sort()).toEqual(['1', 'tech']);
    expect(part.shelved.every((i) => i.shelved && !i.isHero)).toBe(true);
    expect(part.reasons['tech']).toBe('muted');
    expect(part.visible.filter((i) => i.isHero)).toHaveLength(1);
  });

  it('shelves a pinned + muted Watch even if the engine kept it, and keeps engine-shelved items visible', () => {
    const watches = DEFAULTS.map((w) => (w.id === 'tech' ? { ...w, pinned: true } : w));
    const set = buildBoardCandidates(args({ watches, mutedUntil: { tech: NOW + HOUR } }));
    const items = set.rank.map((c, i) => ({
      id: c.id,
      rank: i,
      tier: c.id === '3' ? ('shelved' as const) : ('standard' as const),
      salienceScore: 0.5,
      isHero: c.id === 'tech',
      whySummary: '',
      pinned: Boolean(c.pinned),
      snoozedUntil: null,
      shelved: c.id === '3',
    }));
    const snapshot: RankedBoardSnapshot = {
      source: 'salience-engine',
      computedAt: NOW,
      heroId: 'tech',
      items: items.filter((i) => i.id !== 'solana'),
    };
    const part = partitionRanked(set, snapshot);
    expect(part.shelved.map((i) => i.id)).toEqual(['tech', 'solana']);
    expect(part.reasons['tech']).toBe('muted');
    expect(part.reasons['solana']).toBe('engine');
    expect(part.reasons['3']).toBe('engine');
    expect(part.visible.some((i) => i.id === '3')).toBe(true);
    expect(part.visible.some((i) => i.isHero)).toBe(false);
  });
});

const watchSetArb = fc
  .uniqueArray(fc.constantFrom(...DEFAULT_WATCH_ORDER, 'custom-a', 'custom-b', 'custom-c'), {
    minLength: 0,
    maxLength: 16,
  })
  .chain((ids) =>
    fc.tuple(
      fc.constant(ids),
      fc.array(
        fc.record({
          paused: fc.boolean(),
          pinned: fc.boolean(),
          muted: fc.boolean(),
          shelved: fc.boolean(),
          snoozed: fc.constantFrom<'none' | 'live' | 'lapsed'>('none', 'live', 'lapsed'),
          inScenario: fc.boolean(),
        }),
        { minLength: ids.length, maxLength: ids.length },
      ),
      fc.boolean(),
      fc.boolean(),
      fc.nat({ max: 3 }),
    ),
  );

describe('accounting invariant (fast-check)', () => {
  it('visible + shelved + outside === total, with at most one hero, for random boards', () => {
    fc.assert(
      fc.property(watchSetArb, ([ids, flags, essentialOnly, useScenario, hubCount]) => {
        const watches: WorkspaceWatch[] = [];
        const mutedUntil: Record<string, number> = {};
        const inScenario = new Set<string>();
        ids.forEach((id, i) => {
          const f = flags[i];
          if (f === undefined) return;
          watches.push(
            watch(id, {
              paused: f.paused,
              pinned: f.pinned,
              shelved: f.shelved,
              snoozedUntil:
                f.snoozed === 'live' ? NOW + HOUR : f.snoozed === 'lapsed' ? NOW - HOUR : null,
            }),
          );
          if (f.muted) mutedUntil[id] = NOW + HOUR;
          if (f.inScenario) inScenario.add(id);
        });
        const hubSignals = ['hub-a', 'hub-b', 'hub-c']
          .slice(0, hubCount)
          .map((id, i) => hub(id, { urgent: i === 0 }));
        const set = buildBoardCandidates(
          args({
            watches,
            mutedUntil,
            essentialOnly,
            scenarioWatchIds: useScenario ? inScenario : null,
            hubSignals,
          }),
        );
        const part = partitionRanked(set, alphaStubBoardEngine.rank(set.rank, { now: NOW }));
        const acct = accountFor(
          set.total,
          part.visible.length,
          part.shelved.length,
          set.outsideIds.length,
        );
        expect(acct.balanced).toBe(true);
        const heroes = part.visible.filter((i) => i.isHero).length;
        expect(heroes).toBe(part.visible.length > 0 ? 1 : 0);
        expect(part.shelved.every((i) => part.reasons[i.id] !== undefined)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('reports an unbalanced board', () => {
    expect(accountFor(13, 10, 1, 1).balanced).toBe(false);
    expect(accountFor(13, 6, 1, 6)).toEqual({
      total: 13,
      visible: 6,
      shelved: 1,
      outside: 6,
      balanced: true,
    });
  });
});

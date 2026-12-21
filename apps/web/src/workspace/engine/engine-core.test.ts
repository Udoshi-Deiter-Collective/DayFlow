// The pure engine core (05-10 Task 1): Watch contexts + tuning → full EngineSnapshot through the
// real @dayflow/core pipeline. Node suite; the module worker is a thin shell over this core.

import type { CrossDomainRecipe, TuningProfile } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bindingFor, DEFAULT_WATCH_ORDER } from '../board/watchBindings.js';
import { createEngineCore, type EngineCore } from './engine-core.js';
import type { EngineSnapshot, EngineTickRequest, WireWatchContext } from './protocol.js';

const HOUR = 3_600_000;
const MINUTE = 60_000;
/** 2026-06-15T12:00:00Z — an exact hour boundary. */
const NOW = 1_781_524_800_000;
const NOW_HOUR = NOW / HOUR;
const SEED = 42;

const PROFILE: TuningProfile = {
  schemaVersion: 1,
  profileId: 'p-test',
  disclosureLevel: 'L1',
  activePreset: 'orient',
  salienceOffsets: { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 },
  intake: {
    halfLifeHours: 72,
    diversityFloorPct: 20,
    indieBias: 50,
    dropCap: 5,
    calmHeadlines: false,
    scrollFriction: 'finite',
    intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
  },
  attention: {
    density: 'comfortable',
    bandwidth: 'orient_30s',
    horizonLens: 'baseline_30d',
    sensory: 'standard',
    interruptPreset: 'important',
    refreshMultiplier: 1,
    attentionBudgetMin: null,
    privacyCurtainActive: false,
    essentialOnlyActive: false,
    rapidKeyboardTriage: false,
  },
  chronotype: 'midday',
  schedule: [],
  aiAutonomy: 'off',
  lockedKnobs: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const STILL: TuningProfile = { ...PROFILE, attention: { ...PROFILE.attention, sensory: 'still' } };

/** Thirty days of steady hourly story counts with a small deterministic wobble per desk. */
const deskHistory = (salt: number, perHour = 4): (readonly [number, number])[] => {
  const pairs: (readonly [number, number])[] = [];
  for (let h = NOW_HOUR - 30 * 24; h <= NOW_HOUR + 6; h += 1) {
    pairs.push([h, perHour + ((h * 7 + salt) % 3)]);
  }
  return pairs;
};

/** Add `extra` stories to each of the `hours` hours ending at `endHour`. */
const withSpike = (
  w: WireWatchContext,
  extra: number,
  endHour = NOW_HOUR,
  hours = 3,
): WireWatchContext => ({
  ...w,
  hourlyCounts: w.hourlyCounts.map(([h, n]) =>
    h <= endHour && h > endHour - hours ? ([h, n + extra] as const) : ([h, n] as const),
  ),
});

const watch = (id: string, salt: number): WireWatchContext => {
  const b = bindingFor(id);
  return {
    widgetId: id,
    kind: b.kind,
    desk: b.desk,
    hourlyCounts: b.kind === 'desk' ? deskHistory(salt) : [],
    lastNewIngestedAt: b.kind === 'sample' ? null : NOW - 2 * HOUR - salt * MINUTE,
    hasDeepLink: b.kind === 'desk',
    actionable: b.kind === 'weather-day',
    // A spread of horizons/affinities so the default board has real tiers, not one flat band.
    horizon: b.kind === 'weather-day' ? 0.9 : b.kind === 'desk' ? 0.15 + (salt % 5) * 0.1 : 0,
    affinity: 0.4 + (salt % 6) * 0.08,
    pinned: false,
    muted: false,
    shelved: false,
    faucetClosed: false,
    ...(b.templateRank !== undefined ? { templateRank: b.templateRank } : {}),
  };
};

const DEFAULTS: readonly WireWatchContext[] = DEFAULT_WATCH_ORDER.map((id, i) => watch(id, i));

const update = (
  ws: readonly WireWatchContext[],
  id: string,
  f: (w: WireWatchContext) => WireWatchContext,
): WireWatchContext[] => ws.map((w) => (w.widgetId === id ? f(w) : w));

const req = (over: Partial<EngineTickRequest> = {}): EngineTickRequest => ({
  boardKey: 'all',
  now: NOW,
  day: 30,
  tickIntervalMs: MINUTE,
  focusLocked: false,
  watches: DEFAULTS,
  ...over,
});

const WORLD = 'world';

const dec = (s: EngineSnapshot, id: string): SalienceDecomposition | undefined =>
  s.decompositions[id];

const visibleIds = (s: EngineSnapshot): Set<string> =>
  new Set(s.byBreakpoint.flatMap((bp) => bp.placements.map((p) => p.widgetId)));

const heroCount = (s: EngineSnapshot): number =>
  Object.values(s.tiers).filter((t) => t === 'hero').length;

const indexChanged = (prev: EngineSnapshot, next: EngineSnapshot): string[] =>
  next.order.filter((id, i) => {
    const was = prev.order.indexOf(id);
    return was !== -1 && was !== i;
  });

/** Tick `core` every `stepMs` from `from` (inclusive) to `to` (exclusive). */
const tickRange = (
  core: EngineCore,
  from: number,
  to: number,
  stepMs: number,
  over: (now: number) => Partial<EngineTickRequest> = () => ({}),
): EngineSnapshot[] => {
  const out: EngineSnapshot[] = [];
  for (let t = from; t < to; t += stepMs) {
    out.push(core.tick(req({ now: t, tickIntervalMs: stepMs, ...over(t) })));
  }
  return out;
};

describe('createEngineCore — snapshot shape', () => {
  it('13 default Watches at day 30 → a full snapshot, cold-start then tick', () => {
    const core = createEngineCore(SEED, PROFILE);
    const first = core.tick(req());
    expect(first.order).toHaveLength(13);
    expect(first.heroId).toBe(first.order[0]);
    expect(first.version).toBe(1);
    expect(first.reason).toBe('cold-start');
    expect(first.movedIds).toEqual([]);
    expect(first.coldStartDay).toBe(30);
    expect(first.computedAt).toBe(NOW);
    expect(Object.keys(first.decompositions).sort()).toEqual([...first.order].sort());
    expect(Object.keys(first.evidence).sort()).toEqual([...first.order].sort());
    expect(first.byBreakpoint).toHaveLength(5);
    expect(heroCount(first)).toBe(1);

    const second = core.tick(req({ now: NOW + MINUTE }));
    expect(second.version).toBe(2);
    expect(second.reason).toBe('tick');
  });

  it('is structured-clone safe (the wire carries no Map/Set)', () => {
    const core = createEngineCore(SEED, PROFILE);
    const snap = core.tick(req());
    expect(structuredClone(snap)).toEqual(snap);
  });

  it('two cores fed identical sequences produce deep-equal snapshots (seed injected)', () => {
    const run = (): EngineSnapshot[] => {
      const core = createEngineCore(SEED, PROFILE);
      const out: EngineSnapshot[] = [core.tick(req())];
      out.push(core.tick(req({ now: NOW + MINUTE })));
      core.submitIntent(['world']);
      out.push(
        core.tick(
          req({
            now: NOW + 2 * MINUTE,
            watches: update(DEFAULTS, 'world', (w) => withSpike(w, 40)),
          }),
        ),
      );
      core.setProfile(STILL);
      out.push(core.tick(req({ now: NOW + 3 * MINUTE, boardKey: 'work' })));
      out.push(core.tick(req({ now: NOW + 4 * MINUTE, focusLocked: true })));
      return out;
    };
    expect(run()).toEqual(run());
  });
});

describe('createEngineCore — tuning changes the engine inputs', () => {
  const weightOf = (s: EngineSnapshot, term: string): number | undefined =>
    dec(s, 'world')?.decomposition.find((d) => d.term === term)?.weight;

  it('days 0–6 run the cold-start weights (Deviation and Quietude off)', () => {
    const day3 = createEngineCore(SEED, PROFILE).tick(req({ day: 3 }));
    expect(weightOf(day3, 'D')).toBe(0);
    expect(weightOf(day3, 'Q')).toBe(0);
    const day30 = createEngineCore(SEED, PROFILE).tick(req({ day: 30 }));
    expect(weightOf(day30, 'D')).toBeCloseTo(0.3, 10);
    expect(weightOf(day30, 'Q')).toBeCloseTo(0.18, 10);
  });

  it('salience offsets reach the scorer (resolveSalienceWeights)', () => {
    const tuned: TuningProfile = {
      ...PROFILE,
      salienceOffsets: { ...PROFILE.salienceOffsets, wV: 0.5 /* clamped to +0.08 */ },
    };
    const s = createEngineCore(SEED, tuned).tick(req());
    expect(weightOf(s, 'V')).toBeCloseTo(0.18, 10);
  });

  it('a closed desk faucet (desk:<desk> gated) zeroes that desk’s Deviation', () => {
    const spiked = update(DEFAULTS, 'world', (w) => withSpike(w, 40));
    const open = createEngineCore(SEED, PROFILE).tick(req({ watches: spiked }));
    const dOf = (s: EngineSnapshot): number | undefined =>
      dec(s, 'world')?.decomposition.find((d) => d.term === 'D')?.value;
    expect(dOf(open)).toBeGreaterThan(0);

    const gated: TuningProfile = {
      ...PROFILE,
      intake: {
        ...PROFILE.intake,
        intentionalGate: { ...PROFILE.intake.intentionalGate, gatedSourceIds: ['desk:world'] },
      },
    };
    const closed = createEngineCore(SEED, gated).tick(req({ watches: spiked }));
    expect(dOf(closed)).toBe(0);
    expect(closed.evidence[WORLD]?.usualRatio).toBeNull();
    // Only the named desk closes.
    expect(dec(closed, 'tech')).toEqual(dec(open, 'tech'));
  });

  it('the horizon lens changes the comparison (different D under a different lens)', () => {
    const spiked = update(DEFAULTS, 'world', (w) => withSpike(w, 12, NOW_HOUR - 6, 3));
    const lens = (horizonLens: TuningProfile['attention']['horizonLens']): number | undefined =>
      dec(
        createEngineCore(SEED, {
          ...PROFILE,
          attention: { ...PROFILE.attention, horizonLens },
        }).tick(req({ watches: spiked })),
        WORLD,
      )?.decomposition.find((d) => d.term === 'D')?.value;
    expect(lens('long_horizon')).not.toBe(lens('intraday'));
  });

  it('Keep-still caps movement at one move per hour across three spikes', () => {
    const core = createEngineCore(SEED, STILL);
    // Settle eight hours on steady inputs so the initial tier commits have drained the budget.
    tickRange(core, NOW - 8 * HOUR, NOW, 5 * MINUTE);
    const spikes = [
      { id: 'world', at: NOW },
      { id: 'tech', at: NOW + 20 * MINUTE },
      { id: 'culture', at: NOW + 40 * MINUTE },
    ];
    const snaps = tickRange(core, NOW, NOW + 59 * MINUTE, MINUTE, (t) => ({
      watches: spikes.reduce<readonly WireWatchContext[]>(
        (ws, s) => (t >= s.at ? update(ws, s.id, (w) => withSpike(w, 60, NOW_HOUR + 1, 3)) : ws),
        DEFAULTS,
      ),
    }));
    expect(snaps.filter((s) => s.movedIds.length > 0).length).toBeLessThanOrEqual(1);
    // What the budget held back is owed, never dropped.
    expect(snaps.at(-1)?.pendingReflow).toBe(true);
    // Each spike really did raise its Watch, so only the budget kept the board still.
    const last = snaps.at(-1) as EngineSnapshot;
    const first = snaps[0] as EngineSnapshot;
    for (const id of ['tech', 'culture']) {
      expect(last.decompositions[id]?.score).toBeGreaterThan(first.decompositions[id]?.score ?? 1);
    }
  });
});

describe('createEngineCore — shelf, pins, intents, focus lock, restore', () => {
  it('a muted or shelved Watch is on the shelf; a pinned Watch never is', () => {
    let ws = update(DEFAULTS, 'world', (w) => ({ ...w, muted: true }));
    ws = update(ws, 'culture', (w) => ({ ...w, shelved: true }));
    ws = update(ws, '0', (w) => ({ ...w, pinned: true }));
    ws = update(ws, '1', (w) => ({ ...w, pinned: true, muted: true }));
    const s = createEngineCore(SEED, PROFILE).tick(req({ watches: ws }));
    const visible = visibleIds(s);
    for (const id of ['world', 'culture']) {
      expect(s.shelvedIds).toContain(id);
      expect(s.tiers[id]).toBe('shelved');
      expect(visible.has(id)).toBe(false);
    }
    for (const id of ['0', '1']) {
      expect(s.shelvedIds).not.toContain(id);
      expect(s.tiers[id]).not.toBe('shelved');
      expect(visible.has(id)).toBe(true);
    }
    expect(s.order).toHaveLength(13);
  });

  it('an intent re-places its widget even under focus lock (reason intent)', () => {
    const core = createEngineCore(SEED, PROFILE);
    core.tick(req());
    const before = core.tick(req({ now: NOW + MINUTE }));
    const worldBefore = before.order.indexOf('world');
    core.submitIntent(['world']);
    const after = core.tick(
      req({
        now: NOW + 2 * MINUTE,
        focusLocked: true,
        watches: update(DEFAULTS, 'world', (w) => ({ ...w, muted: true })),
      }),
    );
    expect(after.reason).toBe('intent');
    expect(after.order.indexOf('world')).not.toBe(worldBefore);
    expect(after.movedIds).toContain('world');
    expect(after.shelvedIds).toContain('world');
    // Intents are consumed by one tick.
    const next = core.tick(req({ now: NOW + 3 * MINUTE, focusLocked: true }));
    expect(next.reason).toBe('focus-lock');
  });

  it('focus lock holds the previous order even when inputs change (reason focus-lock)', () => {
    const core = createEngineCore(SEED, PROFILE);
    core.tick(req());
    const before = core.tick(req({ now: NOW + MINUTE }));
    const locked = core.tick(
      req({
        now: NOW + 2 * MINUTE,
        focusLocked: true,
        watches: update(DEFAULTS, 'social', (w) => withSpike(w, 200)),
      }),
    );
    expect(locked.reason).toBe('focus-lock');
    expect(locked.order).toEqual(before.order);
    expect(locked.movedIds).toEqual([]);
    expect(locked.pendingReflow).toBe(true);
  });

  it('a profile change reports reason profile on the next tick of every board', () => {
    const core = createEngineCore(SEED, PROFILE);
    core.tick(req());
    core.tick(req({ boardKey: 'work' }));
    core.setProfile(STILL);
    expect(core.tick(req({ now: NOW + MINUTE })).reason).toBe('profile');
    expect(core.tick(req({ now: NOW + MINUTE, boardKey: 'work' })).reason).toBe('profile');
    expect(core.tick(req({ now: NOW + 2 * MINUTE })).reason).toBe('tick');
  });

  it('restore puts a prior layout back and hysteresis holds it (layout undo)', () => {
    const spiked = update(DEFAULTS, 'social', (w) => withSpike(w, 200));
    const settle = (core: EngineCore): EngineSnapshot => {
      tickRange(core, NOW - 5 * HOUR, NOW, 5 * MINUTE);
      return core.tick(req({ now: NOW + MINUTE }));
    };
    const core = createEngineCore(SEED, PROFILE);
    const a = settle(core);
    // A spike moves the board (and stamps the hero clamp) …
    const b = tickRange(core, NOW + 2 * MINUTE, NOW + 6 * MINUTE, MINUTE, () => ({
      watches: spiked,
    })).at(-1);
    expect(b?.order).not.toEqual(a.order);

    // … control: without a restore, returning to the old inputs does not snap straight back.
    const control = createEngineCore(SEED, PROFILE);
    settle(control);
    tickRange(control, NOW + 2 * MINUTE, NOW + 6 * MINUTE, MINUTE, () => ({ watches: spiked }));
    expect(control.tick(req({ now: NOW + 6 * MINUTE })).order).not.toEqual(a.order);

    core.restore('all', a.order, a.tiers);
    const restored = core.tick(req({ now: NOW + 6 * MINUTE }));
    expect(restored.reason).toBe('profile');
    expect(restored.order).toEqual(a.order);
    expect(core.tick(req({ now: NOW + 7 * MINUTE })).order).toEqual(a.order);
  });

  it('a restored layout holds even with move budget left (05-23 layout undo)', () => {
    const spiked = update(DEFAULTS, 'social', (w) => withSpike(w, 200, NOW_HOUR + 3));
    const core = createEngineCore(SEED, PROFILE);
    // Settle well past the hero clamp and the trailing budget hour, so the spike's reorder is the
    // only move charged in the hour and budget is left after it.
    const later = NOW + 3 * HOUR;
    tickRange(core, NOW - 2 * HOUR, later - MINUTE, 5 * MINUTE);
    const a = core.tick(req({ now: later }));
    const moved = tickRange(core, later + MINUTE, later + 4 * MINUTE, MINUTE, () => ({
      watches: spiked,
    })).find((snap) => snap.movedIds.length > 0);
    expect(moved?.order).not.toEqual(a.order);

    // The user undoes that one reorder: the next ticks keep the restored order although the spike
    // persists and the hour's budget is not spent.
    core.restore('all', a.order, a.tiers);
    const restored = core.tick(req({ now: later + 5 * MINUTE, watches: spiked }));
    expect(restored.order).toEqual(a.order);
    expect(restored.heroId).toBe(a.heroId);
    for (const at of [6, 10, 30, 55]) {
      expect(core.tick(req({ now: later + at * MINUTE, watches: spiked })).order).toEqual(a.order);
    }
    // After the trailing hour the board may move again.
    const after = tickRange(core, later + 70 * MINUTE, later + 80 * MINUTE, MINUTE, () => ({
      watches: spiked,
    }));
    expect(after.some((snap) => snap.movedIds.length > 0)).toBe(true);
  });

  it('movedIds lists exactly the ids whose index changed', () => {
    const core = createEngineCore(SEED, PROFILE);
    const snaps = [
      core.tick(req()),
      ...tickRange(core, NOW + MINUTE, NOW + 8 * MINUTE, MINUTE, () => ({
        watches: update(DEFAULTS, 'social', (w) => withSpike(w, 200)),
      })),
    ];
    let sawMove = false;
    for (let i = 1; i < snaps.length; i += 1) {
      const prev = snaps[i - 1] as EngineSnapshot;
      const next = snaps[i] as EngineSnapshot;
      expect(next.movedIds).toEqual(indexChanged(prev, next));
      sawMove ||= next.movedIds.length > 0;
    }
    expect(sawMove).toBe(true);
  });
});

describe('createEngineCore — recipes are display-only (R3)', () => {
  const recipe: CrossDomainRecipe = {
    id: 'r-world',
    name: 'World desk is busy',
    enabled: true,
    condition: {
      kind: 'metric_anomaly_cross_link',
      streamKey: 'world',
      minSigma: 1,
      promoteTag: 'world',
    },
    action: { kind: 'promote_synthesis_card', targetStreamKeys: ['world'], priorityBoost: 0.5 },
    requiresConfirmation: true,
  };

  it('fired recipes attach to the Why decomposition but never change a score', () => {
    const spiked = update(DEFAULTS, 'world', (w) => withSpike(w, 40));
    const plain = createEngineCore(SEED, PROFILE).tick(req({ watches: spiked }));
    const core = createEngineCore(SEED, PROFILE);
    core.setRecipes([recipe]);
    const withRecipes = core.tick(req({ watches: spiked }));

    expect(dec(withRecipes, 'world')?.firedRecipes.map((f) => f.recipeId)).toEqual(['r-world']);
    expect(dec(withRecipes, 'tech')?.firedRecipes).toEqual([]);
    expect(withRecipes.order).toEqual(plain.order);
    for (const id of plain.order) {
      expect(withRecipes.decompositions[id]?.score).toBe(plain.decompositions[id]?.score);
    }
  });
});

describe('createEngineCore — scenarios are boards (Pattern 4)', () => {
  const WORK = DEFAULTS.filter((w) => ['world', 'fintech', 'tech', 'weather'].includes(w.widgetId));

  it('each board keeps its own EngineState; returning to a board resumes it', () => {
    const spiked = update(DEFAULTS, 'social', (w) => withSpike(w, 200));
    const times = [0, 1, 2, 3, 4, 5].map((m) => NOW + m * MINUTE);

    const reference = createEngineCore(SEED, PROFILE);
    const refSnaps = times.map((t) => reference.tick(req({ now: t, watches: spiked })));

    const core = createEngineCore(SEED, PROFILE);
    const mixed: EngineSnapshot[] = [];
    for (const t of times) {
      mixed.push(core.tick(req({ now: t, watches: spiked })));
      const work = core.tick(req({ now: t, boardKey: 'work', watches: WORK }));
      expect(work.order).toHaveLength(WORK.length);
      expect(heroCount(work)).toBe(1);
    }
    expect(mixed.map((s) => [s.order, s.tiers, s.pendingReflow, s.movedIds])).toEqual(
      refSnaps.map((s) => [s.order, s.tiers, s.pendingReflow, s.movedIds]),
    );
  });

  it('every board snapshot has exactly one hero (random subsets)', () => {
    const ids = DEFAULT_WATCH_ORDER as readonly string[];
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            board: fc.constantFrom('all', 'work', 'home'),
            subset: fc.subarray([...ids], { minLength: 1 }),
            muted: fc.subarray([...ids]),
            pinned: fc.subarray([...ids]),
            spike: fc.constantFrom(...ids),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (steps) => {
          const core = createEngineCore(SEED, PROFILE);
          steps.forEach((step, i) => {
            const watches = DEFAULTS.filter((w) => step.subset.includes(w.widgetId)).map((w) => ({
              ...(w.widgetId === step.spike ? withSpike(w, 50) : w),
              muted: step.muted.includes(w.widgetId),
              pinned: step.pinned.includes(w.widgetId),
            }));
            const s = core.tick(req({ boardKey: step.board, now: NOW + i * MINUTE, watches }));
            expect(s.heroId).toBe(s.order[0]);
            expect(heroCount(s)).toBe(1);
            expect(s.shelvedIds).not.toContain(s.heroId);
            for (const id of step.pinned) {
              expect(s.shelvedIds).not.toContain(id);
            }
          });
        },
      ),
      { numRuns: 60 },
    );
  });

  it('evicts the least-recently-used board beyond 16', () => {
    const core = createEngineCore(SEED, PROFILE);
    for (let b = 0; b < 17; b += 1) core.tick(req({ boardKey: `b${b}` }));
    // b0 was evicted, so its next tick is a fresh cold start; b16 resumes.
    expect(core.tick(req({ boardKey: 'b0', now: NOW + MINUTE })).reason).toBe('cold-start');
    expect(core.tick(req({ boardKey: 'b16', now: NOW + MINUTE })).reason).toBe('tick');
  });
});

describe('createEngineCore — tick budget', () => {
  it('60 Watches tick well inside the budget', () => {
    const extra = Array.from(
      { length: 60 - DEFAULTS.length },
      (_, i): WireWatchContext => ({
        ...watch('world', i),
        widgetId: `custom-${i}`,
        desk: `desk-${i}`,
      }),
    );
    const sixty = [...DEFAULTS, ...extra];
    const core = createEngineCore(SEED, PROFILE);
    core.tick(req({ watches: sixty })); // warm the JIT
    const runs: number[] = [];
    for (let i = 1; i <= 20; i += 1) {
      const t0 = performance.now();
      const s = core.tick(req({ now: NOW + i * MINUTE, watches: sixty }));
      runs.push(performance.now() - t0);
      expect(s.order).toHaveLength(60);
    }
    const median = [...runs].sort((a, b) => a - b)[10] as number;
    console.info(`[engine-core] 60-Watch tick median ${median.toFixed(2)} ms`);
    expect(median).toBeLessThan(25);
  });
});

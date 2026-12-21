import type { SizeTier, TuningLedgerEntry, TuningProfile } from '@dayflow/core';
import type { BoardActionEntry, MutedTopic, StoredInteractionEvent } from '@dayflow/store';
import { describe, expect, it, vi } from 'vitest';
import type { LocaleTarget } from '../../store-host/locale-sync';
import {
  alphaStubBoardEngine,
  type BoardRankCandidate,
  portTuningDb,
} from '../state/boardEnginePort';
import type { TickCadence, TickCadenceDeps } from './cadence';
import type { EngineClient, EngineClientStatus } from './engine-client';
import type { FocusLockDeps, FocusLockTracker } from './focus-lock';
import type { EngineCandidate } from './inputs';
import type { ForwardedMessage, LeaderRole, Leadership } from './leader';
import {
  createLiveBoardEngine,
  FIRST_REFLOW_KV_KEY,
  getCalmState,
  type LiveEngineDeps,
  type LiveStoreHost,
  LOCALE_SYNC_DEBOUNCE_MS,
  type StoreHostModule,
} from './liveEngine';
import type { EngineSnapshot, EngineTickRequest } from './protocol';

const T0 = 1_781_524_800_000;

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

/** Let promise chains (boot, tick, forwards) settle. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
};

const snapshotFor = (req: EngineTickRequest, version: number): EngineSnapshot => {
  const ids = req.watches.map((w) => w.widgetId);
  const tiers: Record<string, SizeTier> = {};
  ids.forEach((id, i) => {
    tiers[id] = i === 0 ? 'hero' : 'standard';
  });
  return {
    version,
    computedAt: req.now,
    reason: 'tick',
    order: [...ids].reverse(),
    heroId: ids[ids.length - 1] ?? null,
    tiers,
    shelvedIds: [],
    byBreakpoint: [],
    decompositions: {},
    evidence: {},
    movedIds: [],
    pendingReflow: false,
    coldStartDay: req.day,
  };
};

type SnapshotMap = (base: EngineSnapshot, version: number) => EngineSnapshot;

const createFakeClient = (
  opts: { tickError?: Error; initError?: Error; mapSnapshot?: SnapshotMap } = {},
) => {
  let version = 0;
  let statusListener: ((s: EngineClientStatus) => void) | null = null;
  const ticks: EngineTickRequest[] = [];
  const client = {
    status: () => 'live' as EngineClientStatus,
    init: vi.fn(async () => {
      if (opts.initError) throw opts.initError;
    }),
    tick: vi.fn(async (req: EngineTickRequest) => {
      ticks.push(req);
      if (opts.tickError) throw opts.tickError;
      version += 1;
      const base = snapshotFor(req, version);
      return opts.mapSnapshot ? opts.mapSnapshot(base, version) : base;
    }),
    intent: vi.fn(async () => {}),
    setProfile: vi.fn(async () => {}),
    setRecipes: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
    onStatus: vi.fn((l: (s: EngineClientStatus) => void) => {
      statusListener = l;
      return () => {
        statusListener = null;
      };
    }),
    dispose: vi.fn(),
  } satisfies EngineClient;
  return { client, ticks, crash: () => statusListener?.('failed') };
};

const createFakeLeadership = (initial: LeaderRole) => {
  let role = initial;
  const snapshotFns = new Set<(s: EngineSnapshot, boardKey: string) => void>();
  const forwardFns = new Set<(m: ForwardedMessage) => void>();
  const promoteFns = new Set<() => void>();
  const leadership = {
    role: () => role,
    degraded: false,
    publish: vi.fn(),
    forward: vi.fn(),
    onSnapshot: (fn: (s: EngineSnapshot, boardKey: string) => void) => {
      snapshotFns.add(fn);
      return () => snapshotFns.delete(fn);
    },
    onForward: (fn: (m: ForwardedMessage) => void) => {
      forwardFns.add(fn);
      return () => forwardFns.delete(fn);
    },
    onPromote: (fn: () => void) => {
      promoteFns.add(fn);
      return () => promoteFns.delete(fn);
    },
    release: vi.fn(),
  } satisfies Leadership;
  return {
    leadership,
    emitSnapshot: (s: EngineSnapshot, boardKey: string) => {
      for (const fn of snapshotFns) fn(s, boardKey);
    },
    emitForward: (m: ForwardedMessage) => {
      for (const fn of forwardFns) fn(m);
    },
    promote: () => {
      role = 'leader';
      for (const fn of promoteFns) fn();
    },
  };
};

const createFakeStore = () => {
  const appended: StoredInteractionEvent[] = [];
  const ledger: BoardActionEntry[] = [];
  const mutes: MutedTopic[] = [];
  const kv = new Map<string, string>();
  const tuningLedger: TuningLedgerEntry[] = [];
  const tuningProfiles: TuningProfile[] = [];
  const dbClient = {
    readKv: vi.fn(async (scope: string, key: string) => kv.get(`${scope}|${key}`) ?? null),
    writeKv: vi.fn(async (scope: string, key: string, value: string, _iso: string) => {
      kv.set(`${scope}|${key}`, value);
    }),
    writeTuningProfile: vi.fn(async (p: TuningProfile) => {
      tuningProfiles.push(p);
    }),
    appendTuningLedger: vi.fn(async (e: TuningLedgerEntry) => {
      if (tuningLedger.some((x) => x.id === e.id)) throw new Error('UNIQUE constraint failed');
      tuningLedger.push(e);
    }),
    readTuningLedger: vi.fn(async (_limit: number) => [...tuningLedger].reverse()),
    appendBoardAction: vi.fn(async (e: BoardActionEntry) => {
      ledger.push(e);
    }),
    upsertMute: vi.fn(async (m: MutedTopic) => {
      mutes.push(m);
    }),
    topicVolume: vi.fn(async () => []),
    readBoardActions: vi.fn(async (_scope: string, _limit: number) => [...ledger].reverse()),
    readInteractions: vi.fn(async () => []),
    firstLaunchAt: vi.fn(async () => null),
    queryObserved: vi.fn(async () => ({ signals: [] })),
    appendInteraction: vi.fn(async (e: StoredInteractionEvent) => {
      appended.push(e);
    }),
    close: vi.fn(),
    insert: vi.fn(),
    sourceExec: vi.fn(),
    sourceQuery: vi.fn(),
  };
  const scheduler = {
    refreshOnOpen: vi.fn(async () => []),
    pollAllDue: vi.fn(async () => []),
    stop: vi.fn(),
  };
  const registry = { tag: 'registry' };
  const host = { dbClient, registry, scheduler } as unknown as LiveStoreHost;
  const mod = {
    createStoreHost: vi.fn(() => host),
    seedDefaultSources: vi.fn(async () => []),
    ingestNewsGroups: vi.fn(async (_deps: unknown, _groups: unknown) => ({ inserted: 3 })),
    syncLocaleSources: vi.fn(async () => ({ updated: 1 })),
  } satisfies StoreHostModule;
  return {
    mod,
    host,
    dbClient,
    scheduler,
    registry,
    appended,
    ledger,
    mutes,
    kv,
    tuningLedger,
    tuningProfiles,
  };
};

const createFakeTimers = (clock: { t: number }) => {
  let nextId = 1;
  const pending = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      set: (fn: () => void, ms: number): unknown => {
        const id = nextId++;
        pending.set(id, { at: clock.t + ms, fn });
        return id;
      },
      clear: (h: unknown): void => {
        pending.delete(h as number);
      },
    },
    advance: (ms: number): void => {
      clock.t += ms;
      for (const [id, entry] of [...pending].sort((a, b) => a[1].at - b[1].at)) {
        if (entry.at <= clock.t && pending.has(id)) {
          pending.delete(id);
          entry.fn();
        }
      }
    },
  };
};

const createFakeCadence = () => {
  const calls: string[] = [];
  let deps: TickCadenceDeps | null = null;
  const factory = (d: TickCadenceDeps): TickCadence => {
    deps = d;
    return {
      start: () => calls.push('start'),
      requestSoon: () => calls.push('requestSoon'),
      stop: () => calls.push('stop'),
      currentIntervalMs: () => 30_000,
    };
  };
  return {
    factory,
    calls,
    run: async (): Promise<number> => {
      if (deps === null) throw new Error('cadence not created');
      return deps.run();
    },
  };
};

interface SetupOptions {
  readonly role?: LeaderRole;
  readonly client?: ReturnType<typeof createFakeClient>;
  readonly loadError?: Error;
  readonly electError?: Error;
  readonly profile?: TuningProfile;
  readonly withTracker?: boolean;
  readonly store?: ReturnType<typeof createFakeStore>;
}

const setup = (opts: SetupOptions = {}) => {
  const clock = { t: T0 };
  const fakeTimers = createFakeTimers(clock);
  const store = opts.store ?? createFakeStore();
  const fakeClient = opts.client ?? createFakeClient();
  const lead = createFakeLeadership(opts.role ?? 'leader');
  const cadence = createFakeCadence();
  const createClient = vi.fn(() => fakeClient.client);
  const tracker = {
    flags: vi.fn(),
    locked: vi.fn(() => false),
    setExpanded: vi.fn(),
    onChange: vi.fn(() => () => {}),
    dispose: vi.fn(),
  } as unknown as FocusLockTracker & { dispose: ReturnType<typeof vi.fn> };
  const deps: LiveEngineDeps = {
    scope: 'user-1',
    initialProfile: opts.profile ?? PROFILE,
    clock: { now: () => clock.t },
    rng: { next: () => 0.5 },
    timers: fakeTimers.timers,
    loadStoreHost: () =>
      opts.loadError ? Promise.reject(opts.loadError) : Promise.resolve(store.mod),
    createClient,
    elect: () =>
      opts.electError ? Promise.reject(opts.electError) : Promise.resolve(lead.leadership),
    createCadence: cadence.factory,
    createTracker: (_d: FocusLockDeps) => tracker,
    doc: opts.withTracker ? (new EventTarget() as never) : undefined,
  };
  const port = createLiveBoardEngine(deps);
  return { port, clock, fakeTimers, store, fakeClient, lead, cadence, createClient, tracker };
};

const RANK_CANDS: BoardRankCandidate[] = [
  { id: 'world', name: 'World', updateCount: 4 },
  { id: 'local', name: 'Local', updateCount: 1 },
];
const ENGINE_CANDS: EngineCandidate[] = [
  { id: 'world', pinned: false, muted: false, shelved: false, hasDeepLink: true },
  { id: 'local', pinned: false, muted: false, shelved: false, hasDeepLink: true },
];

const LEDGER_ROW: BoardActionEntry = {
  id: 'l-1',
  createdAt: '2026-06-15T12:00:00.000Z',
  actor: 'user',
  reason: 'Pinned World news',
  widgetId: 'world',
  op: 'pin',
  before: { pinned: false },
  after: { pinned: true },
  scope: 'user-1',
};
const MUTE_ROW: MutedTopic = {
  topic: 'social',
  scope: 'user-1',
  createdAt: '2026-06-15T12:00:00.000Z',
  expiresAt: '2026-06-16T12:00:00.000Z',
};

describe('createLiveBoardEngine', () => {
  it('serves the stub while starting', async () => {
    const { port } = setup();
    expect(port.status()).toBe('starting');
    expect(port.getSnapshot()).toBeNull();
    expect(port.rank(RANK_CANDS, { now: T0 })).toEqual(
      alphaStubBoardEngine.rank(RANK_CANDS, { now: T0 }),
    );
    await settle();
    expect(port.status()).toBe('starting');
    expect(port.rank(RANK_CANDS, { now: T0 }).source).toBe('alpha-stub');
    port.dispose();
  });

  it('boots the store, seeds defaults, inits the client and starts the cadence (leader)', async () => {
    const { port, store, fakeClient, cadence } = setup();
    await settle();
    expect(store.mod.createStoreHost).toHaveBeenCalledTimes(1);
    expect(store.mod.seedDefaultSources).toHaveBeenCalledWith(store.registry, T0);
    expect(store.scheduler.refreshOnOpen).toHaveBeenCalledTimes(1);
    expect(fakeClient.client.init).toHaveBeenCalledWith(T0 >>> 0, PROFILE);
    expect(cadence.calls).toContain('start');
    port.dispose();
  });

  it('goes live on the first snapshot and notifies subscribers once per snapshot', async () => {
    const { port, cadence, lead } = setup();
    let notified = 0;
    port.subscribe(() => {
      notified += 1;
    });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    const v0 = port.getVersion();
    await cadence.run();
    expect(port.status()).toBe('live');
    expect(port.getVersion()).toBeGreaterThan(v0);
    expect(notified).toBe(1);
    const ranked = port.rank(RANK_CANDS);
    expect(ranked.source).toBe('salience-engine');
    expect(ranked.items.map((i) => i.id)).toEqual(['local', 'world']);
    expect(lead.leadership.publish).toHaveBeenCalledWith(port.getSnapshot(), 'all');

    const v1 = port.getVersion();
    await cadence.run();
    expect(notified).toBe(2);
    expect(port.getVersion()).toBeGreaterThan(v1);
    port.dispose();
  });

  it('does not tick before any candidates were submitted', async () => {
    const { port, cadence, fakeClient } = setup();
    await settle();
    await cadence.run();
    expect(fakeClient.client.tick).not.toHaveBeenCalled();
    port.dispose();
  });

  it('builds the tick request from the store with profile faucets and the focus lock', async () => {
    const gated: TuningProfile = {
      ...PROFILE,
      intake: {
        ...PROFILE.intake,
        intentionalGate: {
          ...PROFILE.intake.intentionalGate,
          gatedSourceIds: ['desk:world', 'rss:other'],
        },
      },
    };
    const { port, cadence, fakeClient, tracker } = setup({ profile: gated, withTracker: true });
    (tracker.locked as ReturnType<typeof vi.fn>).mockReturnValue(true);
    port.attachRoot(new EventTarget() as unknown as HTMLElement);
    port.submit(ENGINE_CANDS, 'work');
    await settle();
    await cadence.run();
    const req = fakeClient.ticks[0];
    expect(req?.boardKey).toBe('work');
    expect(req?.focusLocked).toBe(true);
    expect(req?.watches.find((w) => w.widgetId === 'world')?.faucetClosed).toBe(true);
    expect(req?.watches.find((w) => w.widgetId === 'local')?.faucetClosed).toBe(false);
    port.dispose();
  });

  it('fails to the stub when the engine client rejects, without an unhandled rejection', async () => {
    const fake = createFakeClient({ tickError: new Error('engine worker timed out') });
    const { port, cadence, lead } = setup({ client: fake });
    let notified = 0;
    port.subscribe(() => {
      notified += 1;
    });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    await expect(cadence.run()).resolves.toBeTypeOf('number');
    expect(port.status()).toBe('failed');
    expect(port.failureReason()).toBe('engine worker timed out');
    expect(notified).toBe(1);
    expect(port.rank(RANK_CANDS, { now: T0 })).toEqual(
      alphaStubBoardEngine.rank(RANK_CANDS, { now: T0 }),
    );
    expect(cadence.calls).toContain('stop');
    expect(fake.client.dispose).toHaveBeenCalled();
    expect(lead.leadership.release).toHaveBeenCalled();
    port.dispose();
  });

  it('fails when the client init rejects or the worker crashes later', async () => {
    const bad = setup({ client: createFakeClient({ initError: new Error('init failed') }) });
    await settle();
    expect(bad.port.status()).toBe('failed');
    bad.port.dispose();

    const crash = setup();
    crash.port.submit(ENGINE_CANDS, 'all');
    await settle();
    await crash.cadence.run();
    expect(crash.port.status()).toBe('live');
    crash.fakeClient.crash();
    expect(crash.port.status()).toBe('failed');
    expect(crash.port.rank(RANK_CANDS).source).toBe('alpha-stub');
    crash.port.dispose();
  });

  it('fails when the store host loader rejects', async () => {
    const { port, createClient } = setup({ loadError: new Error('chunk load failed') });
    await settle();
    expect(port.status()).toBe('failed');
    expect(port.failureReason()).toBe('chunk load failed');
    expect(createClient).not.toHaveBeenCalled();
    port.dispose();
  });

  it('fails when the election itself fails', async () => {
    const { port } = setup({ electError: new Error('SecurityError') });
    await settle();
    expect(port.status()).toBe('failed');
    port.dispose();
  });

  it('as a follower: mirrors snapshots for its board and forwards instead of calling a client', async () => {
    const { port, lead, createClient, store } = setup({ role: 'follower' });
    await settle();
    expect(port.status()).toBe('follower');
    expect(store.mod.createStoreHost).not.toHaveBeenCalled();
    expect(createClient).not.toHaveBeenCalled();

    port.submit(ENGINE_CANDS, 'all');
    expect(lead.leadership.forward).toHaveBeenCalledWith({
      type: 'candidates',
      candidates: ENGINE_CANDS,
      boardKey: 'all',
    });

    const req: EngineTickRequest = {
      boardKey: 'all',
      now: T0,
      day: 0,
      tickIntervalMs: 30_000,
      focusLocked: false,
      watches: [],
    };
    lead.emitSnapshot(
      { ...snapshotFor(req, 5), order: ['world', 'local'], heroId: 'world' },
      'work',
    );
    expect(port.getSnapshot()).toBeNull();
    lead.emitSnapshot(
      { ...snapshotFor(req, 6), order: ['world', 'local'], heroId: 'world' },
      'all',
    );
    expect(port.getSnapshot()?.version).toBe(6);
    expect(port.status()).toBe('follower');
    expect(port.rank(RANK_CANDS).source).toBe('salience-engine');

    port.intent(['world']);
    port.recordInteraction('world', 'expand');
    port.setProfile(PROFILE);
    port.pushFeeds({ world: [] });
    port.restoreLayout(['local', 'world'], { local: 'hero', world: 'standard' });
    const types = lead.leadership.forward.mock.calls.map((c) => (c[0] as ForwardedMessage).type);
    // 05-23: the layout restore is ledgered (forwarded as a board-action row) before it applies.
    expect(types).toEqual([
      'candidates',
      'intent',
      'interaction',
      'profile',
      'feeds',
      'board-action',
      'restore',
    ]);
    expect(createClient).not.toHaveBeenCalled();
    port.dispose();
  });

  it('a follower that switches board picks up the snapshot it already received for it', async () => {
    const { port, lead } = setup({ role: 'follower' });
    await settle();
    const req: EngineTickRequest = {
      boardKey: 'work',
      now: T0,
      day: 0,
      tickIntervalMs: 30_000,
      focusLocked: false,
      watches: [],
    };
    lead.emitSnapshot({ ...snapshotFor(req, 9), order: ['world'] }, 'work');
    expect(port.getSnapshot()).toBeNull();
    port.submit(ENGINE_CANDS, 'work');
    expect(port.getSnapshot()?.version).toBe(9);
    port.dispose();
  });

  it('a promoted follower boots the store and goes live', async () => {
    const { port, lead, store, cadence } = setup({ role: 'follower' });
    await settle();
    port.submit(ENGINE_CANDS, 'all');
    lead.promote();
    expect(port.status()).toBe('starting');
    await settle();
    expect(store.mod.createStoreHost).toHaveBeenCalledTimes(1);
    await cadence.run();
    expect(port.status()).toBe('live');
    port.dispose();
  });

  it('as leader: ticks forwarded boards and publishes them without adopting them', async () => {
    const { port, lead, cadence, fakeClient } = setup();
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    lead.emitForward({
      type: 'candidates',
      candidates: ENGINE_CANDS.slice(0, 1),
      boardKey: 'work',
    });
    lead.emitForward({ type: 'intent', ids: ['local'] });
    await settle();
    expect(fakeClient.client.intent).toHaveBeenCalledWith(['local']);
    await cadence.run();
    const boards = fakeClient.ticks.map((r) => r.boardKey);
    expect(boards).toEqual(['all', 'work']);
    const published = lead.leadership.publish.mock.calls.map((c) => c[1]);
    expect(published).toEqual(['all', 'work']);
    expect(port.getSnapshot()?.order).toEqual(['local', 'world']);
    port.dispose();
  });

  it('intent() calls the client then asks the cadence for a tick soon', async () => {
    const { port, fakeClient, cadence } = setup();
    await settle();
    cadence.calls.length = 0;
    port.intent(['world']);
    expect(fakeClient.client.intent).toHaveBeenCalledWith(['world']);
    await settle();
    expect(cadence.calls).toEqual(['requestSoon']);
    port.dispose();
  });

  it('restoreLayout() restores the current board then ticks soon (layout undo)', async () => {
    const { port, fakeClient, cadence } = setup();
    port.submit(ENGINE_CANDS, 'work');
    await settle();
    cadence.calls.length = 0;
    const tiers: Record<string, SizeTier> = { local: 'hero', world: 'standard' };
    port.restoreLayout(['local', 'world'], tiers);
    expect(fakeClient.client.restore).toHaveBeenCalledWith('work', ['local', 'world'], tiers);
    await settle();
    expect(cadence.calls).toEqual(['requestSoon']);
    port.dispose();
  });

  it('setProfile() updates the client and the next request', async () => {
    const { port, fakeClient, cadence } = setup();
    await settle();
    const still: TuningProfile = {
      ...PROFILE,
      attention: { ...PROFILE.attention, sensory: 'still' },
    };
    port.setProfile(still);
    expect(fakeClient.client.setProfile).toHaveBeenCalledWith(still);
    await settle();
    expect(cadence.calls).toContain('requestSoon');
    port.dispose();
  });

  it('recordInteraction() appends a scoped event without blocking', async () => {
    const { port, store, clock } = setup();
    await settle();
    clock.t = T0 + 5_000;
    expect(port.recordInteraction('world', 'dwell', 1_500)).toBeUndefined();
    await settle();
    expect(store.appended).toHaveLength(1);
    expect(store.appended[0]).toMatchObject({
      widgetId: 'world',
      kind: 'dwell',
      atMs: T0 + 5_000,
      dwellMs: 1_500,
      scope: 'user-1',
    });
    expect(typeof store.appended[0]?.id).toBe('string');
    port.dispose();
  });

  it('queues interactions and feeds that arrive before the store is ready', async () => {
    const { port, store, fakeTimers } = setup();
    port.recordInteraction('local', 'expand');
    port.pushFeeds({ world: [1] });
    await settle();
    expect(store.appended.map((e) => e.widgetId)).toEqual(['local']);
    fakeTimers.advance(2_000);
    await settle();
    expect(store.mod.ingestNewsGroups).toHaveBeenCalledTimes(1);
    port.dispose();
  });

  it('pushFeeds() goes through the debounced feed bridge and ingest asks for a tick soon', async () => {
    const { port, store, fakeTimers, cadence } = setup();
    await settle();
    cadence.calls.length = 0;
    port.pushFeeds({ world: [1] });
    port.pushFeeds({ world: [2] });
    expect(store.mod.ingestNewsGroups).not.toHaveBeenCalled();
    fakeTimers.advance(2_000);
    await settle();
    expect(store.mod.ingestNewsGroups).toHaveBeenCalledTimes(1);
    expect(store.mod.ingestNewsGroups.mock.calls[0]?.[1]).toEqual({ world: [2] });
    expect(cadence.calls).toContain('requestSoon');
    port.dispose();
  });

  it('syncLocale() is debounced 1 s and retargets the registry', async () => {
    const { port, store, fakeTimers } = setup();
    await settle();
    const a: LocaleTarget = { latitude: 40.7, longitude: -74, country: 'US', name: 'New York' };
    const b: LocaleTarget = { latitude: 51.5, longitude: -0.1, country: 'GB', name: 'London' };
    port.syncLocale(a);
    fakeTimers.advance(500);
    port.syncLocale(b);
    fakeTimers.advance(LOCALE_SYNC_DEBOUNCE_MS - 1);
    await settle();
    expect(store.mod.syncLocaleSources).not.toHaveBeenCalled();
    fakeTimers.advance(1);
    await settle();
    expect(store.mod.syncLocaleSources).toHaveBeenCalledTimes(1);
    expect(store.mod.syncLocaleSources).toHaveBeenCalledWith(store.registry, b, expect.any(Number));
    port.dispose();
  });

  it('dispose() stops the cadence and disposes tracker, bridge, client and leadership', async () => {
    const { port, cadence, fakeClient, lead, tracker, store, fakeTimers } = setup({
      withTracker: true,
    });
    port.attachRoot(new EventTarget() as unknown as HTMLElement);
    await settle();
    port.pushFeeds({ world: [1] });
    port.dispose();
    expect(cadence.calls).toContain('stop');
    expect(tracker.dispose).toHaveBeenCalled();
    expect(fakeClient.client.dispose).toHaveBeenCalled();
    expect(lead.leadership.release).toHaveBeenCalled();
    expect(store.scheduler.stop).toHaveBeenCalled();
    expect(store.dbClient.close).toHaveBeenCalled();
    fakeTimers.advance(5_000);
    await settle();
    expect(store.mod.ingestNewsGroups).not.toHaveBeenCalled();
    expect(port.rank(RANK_CANDS, { now: T0 }).source).toBe('alpha-stub');
  });

  it('appendBoardAction()/upsertMute() write through the leader store and expose the scope', async () => {
    const { port, store } = setup();
    expect(port.scope()).toBe('user-1');
    // Before the store is ready the writes queue and settle once it boots.
    const early = port.appendBoardAction(LEDGER_ROW);
    await settle();
    await expect(early).resolves.toBeUndefined();
    await expect(port.upsertMute(MUTE_ROW)).resolves.toBeUndefined();
    expect(store.ledger).toEqual([LEDGER_ROW]);
    expect(store.mutes).toEqual([MUTE_ROW]);

    store.dbClient.appendBoardAction.mockRejectedValueOnce(
      new Error('invalid board-append payload'),
    );
    await expect(port.appendBoardAction(LEDGER_ROW)).rejects.toThrow('invalid board-append');
    // A refused ledger row is the caller's problem, not an engine failure.
    expect(port.status()).not.toBe('failed');
    port.dispose();
  });

  it('cardReads() exposes the leader store only once booted, never to a follower or after dispose', async () => {
    const { port, store } = setup();
    expect(port.cardReads()).toBeNull();
    await settle();
    expect(port.cardReads()).toBe(store.dbClient);
    port.dispose();
    expect(port.cardReads()).toBeNull();

    const follower = setup({ role: 'follower' });
    await settle();
    expect(follower.port.cardReads()).toBeNull();
    follower.port.dispose();
  });

  it('readBoardHistory() reads the scoped ledger on the leader and resolves null elsewhere', async () => {
    const { port, store } = setup();
    await expect(port.readBoardHistory(10)).resolves.toBeNull();
    await settle();
    await port.appendBoardAction(LEDGER_ROW);
    await expect(port.readBoardHistory(10)).resolves.toEqual([LEDGER_ROW]);
    expect(store.dbClient.readBoardActions).toHaveBeenCalledWith(port.scope(), 10);
    port.dispose();
    await expect(port.readBoardHistory(10)).resolves.toBeNull();

    const follower = setup({ role: 'follower' });
    await settle();
    await expect(follower.port.readBoardHistory(10)).resolves.toBeNull();
    expect(follower.store.dbClient.readBoardActions).not.toHaveBeenCalled();
    follower.port.dispose();
  });

  it('a follower forwards ledger and mute writes; the leader writes forwarded ones', async () => {
    const follower = setup({ role: 'follower' });
    await settle();
    const queued = follower.port.appendBoardAction(LEDGER_ROW);
    await expect(queued).resolves.toBeUndefined();
    await expect(follower.port.upsertMute(MUTE_ROW)).resolves.toBeUndefined();
    const sent = follower.lead.leadership.forward.mock.calls.map((c) => c[0] as ForwardedMessage);
    expect(sent).toEqual([
      { type: 'board-action', entry: LEDGER_ROW },
      { type: 'mute', mute: MUTE_ROW },
    ]);
    follower.port.dispose();

    const leader = setup();
    await settle();
    leader.store.dbClient.upsertMute.mockRejectedValueOnce(new Error('refused'));
    leader.lead.emitForward({ type: 'mute', mute: MUTE_ROW });
    leader.lead.emitForward({ type: 'board-action', entry: LEDGER_ROW });
    await settle();
    expect(leader.store.ledger).toEqual([LEDGER_ROW]);
    expect(leader.port.status()).not.toBe('failed');
    leader.port.dispose();
  });

  it('writes queued before the role is known are forwarded once this tab is a follower', async () => {
    const { port, lead } = setup({ role: 'follower' });
    const early = port.upsertMute(MUTE_ROW);
    await settle();
    await expect(early).resolves.toBeUndefined();
    const sent = lead.leadership.forward.mock.calls.map((c) => (c[0] as ForwardedMessage).type);
    expect(sent).toContain('mute');
    port.dispose();
  });

  it('rejects store writes once failed or disposed, including ones still queued', async () => {
    const { port } = setup({ loadError: new Error('chunk load failed') });
    const queued = expect(port.appendBoardAction(LEDGER_ROW)).rejects.toThrow('chunk load failed');
    await settle();
    await queued;
    await expect(port.upsertMute(MUTE_ROW)).rejects.toThrow('chunk load failed');

    const other = setup();
    const pending = other.port.upsertMute(MUTE_ROW);
    other.port.dispose();
    await expect(pending).rejects.toThrow('engine stopped');
    await expect(other.port.appendBoardAction(LEDGER_ROW)).rejects.toThrow('engine stopped');
  });

  it('bounds the boot-time write queue', async () => {
    const { port } = setup();
    const writes = Array.from({ length: 101 }, () => port.upsertMute(MUTE_ROW));
    await expect(writes[100]).rejects.toThrow('store is still starting');
    expect(writes).toHaveLength(101);
    await settle();
    await expect(writes[0]).resolves.toBeUndefined();
    port.dispose();
  });

  it('dispose() during boot releases what boot created', async () => {
    const { port, lead, store } = setup();
    port.dispose();
    await settle();
    expect(lead.leadership.release).toHaveBeenCalled();
    expect(store.mod.createStoreHost).not.toHaveBeenCalled();
  });
});

describe('calm guarantees (05-23)', () => {
  /** Ticks 1 and 2 on board 'all': tick 2 moves 'world' to the top (an engine reorder). */
  const reorderOnSecondTick: SnapshotMap = (base, version) =>
    version < 2
      ? { ...base, order: ['local', 'world'], heroId: 'local' }
      : {
          ...base,
          order: ['world', 'local'],
          heroId: 'world',
          tiers: { world: 'hero', local: 'standard' },
          movedIds: ['world', 'local'],
          decompositions: {
            world: {
              widgetId: 'world',
              score: 0.8,
              tier: 'hero',
              decomposition: [{ term: 'D', weight: 1, value: 0.5, contribution: 0.5 }],
              firedRecipes: [],
            },
          },
          evidence: { world: { usualRatio: 3, hoursSinceNew: 1, historyDays: 10 } },
        };

  it('ledgers each engine reorder as one system reflow row with before/after', async () => {
    const client = createFakeClient({ mapSnapshot: reorderOnSecondTick });
    const { port, store, cadence } = setup({ client });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    await cadence.run();
    await settle();
    expect(store.ledger).toEqual([]);
    await cadence.run();
    await settle();
    expect(store.ledger).toHaveLength(1);
    const row = store.ledger[0];
    expect(row).toMatchObject({
      actor: 'system',
      op: 'reflow',
      widgetId: 'world',
      scope: 'user-1',
      before: { order: ['local', 'world'], tiers: { local: 'standard', world: 'hero' } },
      after: { order: ['world', 'local'], tiers: { world: 'hero', local: 'standard' } },
    });
    expect(row?.reason).toBe(
      "Moved up 1 place because it's busier than usual, and 1 other shifted to make room",
    );
    expect(row?.reason.length).toBeLessThanOrEqual(140);
    expect(row?.createdAt).toBe(new Date(T0).toISOString());
    port.dispose();
  });

  it('does not ledger moves the user caused, or snapshots without moves', async () => {
    const client = createFakeClient({
      mapSnapshot: (base, v) => ({
        ...base,
        reason: v === 2 ? 'intent' : v === 3 ? 'profile' : 'tick',
        movedIds: v >= 2 ? ['world'] : [],
      }),
    });
    const { port, store, cadence } = setup({ client });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    for (let i = 0; i < 3; i += 1) await cadence.run();
    await settle();
    expect(store.ledger).toEqual([]);
    port.dispose();
  });

  it('a reorder with no earlier snapshot of its board still gets a row', async () => {
    const client = createFakeClient({
      mapSnapshot: (base) => ({ ...base, movedIds: ['world'] }),
    });
    const { port, store, cadence } = setup({ client });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    await cadence.run();
    await settle();
    expect(store.ledger).toHaveLength(1);
    expect(store.ledger[0]).toMatchObject({
      actor: 'system',
      op: 'reflow',
      widgetId: 'world',
      before: null,
      reason: 'Moved by the board',
    });
    port.dispose();
  });

  it('a refused reflow row never takes the engine down', async () => {
    const client = createFakeClient({ mapSnapshot: reorderOnSecondTick });
    const { port, store, cadence } = setup({ client });
    store.dbClient.appendBoardAction.mockRejectedValue(new Error('disk full'));
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    await cadence.run();
    await cadence.run();
    await settle();
    expect(port.status()).toBe('live');
    port.dispose();
  });

  it('restoreLayout() records a restore-layout row (layout undo)', async () => {
    const client = createFakeClient({ mapSnapshot: reorderOnSecondTick });
    const { port, store, cadence } = setup({ client });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    await cadence.run();
    await cadence.run();
    await settle();
    store.ledger.length = 0;
    const tiers: Record<string, SizeTier> = { local: 'hero', world: 'standard' };
    port.restoreLayout(['local', 'world'], tiers);
    await settle();
    expect(store.ledger).toHaveLength(1);
    expect(store.ledger[0]).toMatchObject({
      actor: 'user',
      op: 'restore-layout',
      widgetId: 'local',
      before: { order: ['world', 'local'] },
      after: { order: ['local', 'world'], tiers },
      reason: 'Restored the previous board layout',
    });
    port.dispose();
  });

  it('getCalmState() is null for the stub and reads the first-reflow flag from app_kv', async () => {
    expect(getCalmState(alphaStubBoardEngine)).toBeNull();
    const { port, store } = setup();
    const calm = getCalmState(port);
    expect(calm).not.toBeNull();
    // Unknown until the store has answered: never narrate on a guess.
    expect(calm?.firstReflowSeen()).toBe(true);
    await settle();
    expect(store.dbClient.readKv).toHaveBeenCalledWith('user-1', FIRST_REFLOW_KV_KEY);
    expect(calm?.firstReflowSeen()).toBe(false);
    calm?.markFirstReflowSeen();
    expect(calm?.firstReflowSeen()).toBe(true);
    await settle();
    expect(store.kv.get(`user-1|${FIRST_REFLOW_KV_KEY}`)).toBe('1');
    port.dispose();

    // A later session of the same scope remembers it.
    const again = setup({ store });
    await settle();
    expect(getCalmState(again.port)?.firstReflowSeen()).toBe(true);
    again.port.dispose();
  });

  it('a mark made while the store boots is written once it is ready', async () => {
    const { port, store } = setup();
    getCalmState(port)?.markFirstReflowSeen();
    await settle();
    expect(store.kv.get(`user-1|${FIRST_REFLOW_KV_KEY}`)).toBe('1');
    expect(getCalmState(port)?.firstReflowSeen()).toBe(true);
    port.dispose();
  });

  it('an unreadable flag counts as seen and the engine stays live', async () => {
    const store = createFakeStore();
    store.dbClient.readKv.mockRejectedValueOnce(new Error('locked'));
    store.dbClient.writeKv.mockRejectedValueOnce(new Error('locked'));
    const { port, cadence } = setup({ store });
    port.submit(ENGINE_CANDS, 'all');
    await settle();
    expect(getCalmState(port)?.firstReflowSeen()).toBe(true);
    getCalmState(port)?.markFirstReflowSeen();
    await cadence.run();
    await settle();
    expect(port.status()).toBe('live');
    port.dispose();
  });

  it('a follower never narrates and never writes the flag', async () => {
    const { port, store } = setup({ role: 'follower' });
    await settle();
    const calm = getCalmState(port);
    expect(calm?.firstReflowSeen()).toBe(true);
    calm?.markFirstReflowSeen();
    await settle();
    expect(store.dbClient.readKv).not.toHaveBeenCalled();
    expect(store.dbClient.writeKv).not.toHaveBeenCalled();
    port.dispose();
  });
});

describe('tuning persistence through the port (05-18 open item)', () => {
  const ENTRY: TuningLedgerEntry = {
    id: 't-1',
    createdAt: '2026-06-15T12:00:00.000Z',
    actor: 'user',
    reason: 'Keep my layout still',
    diffs: [{ path: 'attention.sensory', before: 'standard', after: 'still' }],
  };

  it('the leader writes the profile and appends each ledger entry once', async () => {
    const { port, store } = setup();
    // Queued while the store boots.
    const early = port.appendTuningLedger(ENTRY);
    await settle();
    await expect(early).resolves.toBeUndefined();
    await port.writeTuningProfile(PROFILE);
    await port.appendTuningLedger(ENTRY);
    await port.appendTuningLedger({ ...ENTRY, id: 't-2' });
    expect(store.tuningProfiles).toEqual([PROFILE]);
    expect(store.tuningLedger.map((e) => e.id)).toEqual(['t-1', 't-2']);
    expect(store.dbClient.readTuningLedger).toHaveBeenCalledTimes(1);
    port.dispose();
  });

  it('skips entries the store already holds from an earlier session', async () => {
    const store = createFakeStore();
    store.tuningLedger.push(ENTRY);
    const { port } = setup({ store });
    await settle();
    await port.appendTuningLedger(ENTRY);
    expect(store.tuningLedger).toHaveLength(1);
    port.dispose();
  });

  it('a refused append rejects to the caller and can be retried', async () => {
    const { port, store } = setup();
    await settle();
    store.dbClient.appendTuningLedger.mockRejectedValueOnce(new Error('disk full'));
    await expect(port.appendTuningLedger(ENTRY)).rejects.toThrow('disk full');
    expect(port.status()).not.toBe('failed');
    await port.appendTuningLedger(ENTRY);
    expect(store.tuningLedger.map((e) => e.id)).toEqual(['t-1']);
    port.dispose();
  });

  it('a follower forwards tuning writes; the leader writes forwarded ones', async () => {
    const follower = setup({ role: 'follower' });
    await settle();
    await follower.port.writeTuningProfile(PROFILE);
    await follower.port.appendTuningLedger(ENTRY);
    const sent = follower.lead.leadership.forward.mock.calls.map((c) => c[0] as ForwardedMessage);
    expect(sent).toEqual([
      { type: 'tuning-profile', profile: PROFILE },
      { type: 'tuning-ledger', entry: ENTRY },
    ]);
    follower.port.dispose();

    const leader = setup();
    await settle();
    leader.store.dbClient.writeTuningProfile.mockRejectedValueOnce(new Error('refused'));
    leader.lead.emitForward({ type: 'tuning-profile', profile: PROFILE });
    leader.lead.emitForward({ type: 'tuning-ledger', entry: ENTRY });
    leader.lead.emitForward({ type: 'tuning-ledger', entry: ENTRY });
    await settle();
    expect(leader.store.tuningLedger).toEqual([ENTRY]);
    expect(leader.port.status()).not.toBe('failed');
    leader.port.dispose();
  });

  it('portTuningDb adapts the port for coreTuningStore.attachDb', async () => {
    const { port, store } = setup();
    await settle();
    const db = portTuningDb(port);
    await expect(db.readTuningLedger(500)).resolves.toEqual([]);
    await expect(db.readTuningProfile('p-test')).resolves.toBeNull();
    await db.writeTuningProfile(PROFILE);
    await db.appendTuningLedger(ENTRY);
    expect(store.tuningProfiles).toEqual([PROFILE]);
    expect(store.tuningLedger).toEqual([ENTRY]);
    port.dispose();
  });
});

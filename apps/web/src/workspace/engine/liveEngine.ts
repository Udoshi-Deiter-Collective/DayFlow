/**
 * The live board engine (D-27, research Pattern 2): one lazy orchestrator behind the
 * `LiveBoardEnginePort` seam. Mounting it in the workspace is 05-13; this module assembles:
 *
 * - leadership (Web Lock `dayflow-store`): exactly one tab per origin owns the SQLite store and the
 *   engine worker; followers mirror its snapshots and forward their intents (T-05-12-03);
 * - on the leader only, a dynamically imported store host (`createStoreHost` → `seedDefaultSources`
 *   → `refreshOnOpen`), the engine worker client (`init(seed, profile)`), the debounced feed bridge,
 *   the focus-lock tracker and the tick cadence whose `run` builds one `EngineTickRequest` per board
 *   from the store and ticks the worker;
 * - a 1 s debounced locale sync that retargets the device-direct sources;
 * - the calm guarantees' store side (05-23): every engine reorder becomes a system `reflow` row in
 *   the board ledger with its before/after layout, a layout restore becomes a `restore-layout` row,
 *   and the once-per-profile first-reflow flag lives in `app_kv` (`getCalmState`);
 * - the core tuning profile and ledger writes, routed like the board writes (05-23).
 *
 * `rank()` never waits: it projects the last snapshot onto the current candidates, and serves
 * `alphaStubBoardEngine` while starting, before any snapshot, or after a failure. Every async
 * boundary is caught; a failure of the worker, the store or the lock sets status `failed`, tears the
 * live pieces down, releases leadership (so another tab may try) and keeps the stub serving, so the
 * board always renders (T-05-12-02). Nothing here logs to the console: the failure is observable
 * through `status()` and `failureReason()`.
 */

import type {
  Clock,
  InteractionKind,
  Rng,
  SizeTier,
  TuningLedgerEntry,
  TuningProfile,
} from '@dayflow/core';
import { createUlidFactory } from '@dayflow/core';
import type { BoardActionEntry, MutedTopic, StoredInteractionEvent } from '@dayflow/store';
import type { DbClient } from '../../store-host/db-client';
import type { LocaleTarget } from '../../store-host/locale-sync';
import type { NewsIngestDeps } from '../../store-host/news-ingest';
import type { Registry } from '../../store-host/registry';
import type { PollOutcome, Scheduler } from '../../store-host/scheduler';
import {
  alphaStubBoardEngine,
  type BoardEnginePort,
  type EngineStatus,
  type LiveBoardEnginePort,
} from '../state/boardEnginePort';
import { browserClock, browserRng } from './browserDeps';
import {
  createTickCadence,
  TICK_VISIBLE_MS,
  type TickCadence,
  type TickCadenceDeps,
} from './cadence';
import { createEngineClient, type EngineClient } from './engine-client';
import { createFeedBridge, type FeedBridge } from './feedBridge';
import {
  createFocusLockTracker,
  type FocusDocument,
  type FocusLockDeps,
  type FocusLockTracker,
} from './focus-lock';
import { buildEngineTickRequest, type EngineCandidate, type InputsDeps } from './inputs';
import { createNullChannel, electLeader, type ForwardedMessage, type Leadership } from './leader';
import type { EngineSnapshot } from './protocol';
import { biggestMove, clip, isSystemReorder, reflowReason } from './reorder';
import { projectSnapshot } from './salienceBoardEngine';

/** Locale changes settle for this long before the sources are retargeted. */
export const LOCALE_SYNC_DEBOUNCE_MS = 1_000;
/** Follower boards the leader also ticks (scenario boards in other tabs). */
const MAX_REMOTE_BOARDS = 4;
/** Follower snapshots kept so a board switch can adopt one immediately. */
const MAX_FOLLOWER_BOARDS = 16;
/** Interactions buffered while the store is still booting. */
const MAX_QUEUED_INTERACTIONS = 100;
/** Ledger/mute writes buffered while the store is still booting (05-14). */
const MAX_QUEUED_WRITES = 100;
const FAUCET_PREFIX = 'desk:';
/** Newest tuning ledger rows the leader reads once to skip entries the store already holds. */
const TUNING_DEDUPE_ROWS = 500;
/** Last snapshot per board kept for the reflow rows' `before` (local board plus remote boards). */
const MAX_LEDGERED_BOARDS = MAX_REMOTE_BOARDS + 1;
/** The once-per-profile first-reflow narration flag in `app_kv` (BOARD-09). */
export const FIRST_REFLOW_KV_KEY = 'first-reflow-narrated';
const RESTORE_REASON = 'Restored the previous board layout';
const UNKNOWN_REFLOW_REASON = 'Moved by the board';
/** Input that counts as "the user is here" for the cadence's idle detection. */
const ACTIVITY_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;

/** The store-host surface the live engine uses (the real module satisfies it). */
export interface LiveStoreHost {
  readonly dbClient: InputsDeps['db'] &
    NewsIngestDeps['db'] &
    Pick<
      DbClient,
      | 'appendInteraction'
      | 'appendBoardAction'
      | 'upsertMute'
      | 'publisherMix'
      | 'readBoardActions'
      | 'readKv'
      | 'writeKv'
      | 'writeTuningProfile'
      | 'appendTuningLedger'
      | 'readTuningLedger'
      | 'close'
    >;
  readonly registry: Registry;
  readonly scheduler: Pick<Scheduler, 'refreshOnOpen' | 'pollAllDue' | 'stop'>;
}

export interface StoreHostModule {
  readonly createStoreHost: (deps: { clock: Clock; rng: Rng }) => LiveStoreHost;
  readonly seedDefaultSources: (registry: Registry, nowMs: number) => Promise<unknown>;
  readonly ingestNewsGroups: (
    deps: NewsIngestDeps,
    groups: unknown,
  ) => Promise<{ inserted: number }>;
  readonly syncLocaleSources: (
    registry: Registry,
    locale: LocaleTarget,
    nowMs: number,
  ) => Promise<{ updated: number }>;
}

export interface LiveEngineTimers {
  readonly set: (fn: () => void, ms: number) => unknown;
  readonly clear: (h: unknown) => void;
}

export interface LiveEngineDeps {
  readonly loadStoreHost?: () => Promise<StoreHostModule>;
  readonly createClient?: () => EngineClient;
  readonly elect?: () => Promise<Leadership>;
  readonly clock?: Clock;
  readonly rng?: Rng;
  /** The signed-in user's scope for interaction events (T-05-11-03). */
  readonly scope: string;
  readonly initialProfile: TuningProfile;
  /** The document for focus lock, visibility and activity; omit for the global document. */
  readonly doc?: FocusDocument | undefined;
  readonly timers?: LiveEngineTimers;
  /** Test seams; default to the real 05-11 factories. */
  readonly createCadence?: (deps: TickCadenceDeps) => TickCadence;
  readonly createTracker?: (deps: FocusLockDeps) => FocusLockTracker;
}

/** Desks the profile's Source Faucet closes (`desk:<desk>`), matching the engine core. */
export const faucetClosedDesks = (profile: TuningProfile): ReadonlySet<string> =>
  new Set(
    profile.intake.intentionalGate.gatedSourceIds
      .filter((id) => id.startsWith(FAUCET_PREFIX))
      .map((id) => id.slice(FAUCET_PREFIX.length)),
  );

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const defaultTimers: LiveEngineTimers = {
  set: (fn, ms) => globalThis.setTimeout(fn, ms),
  clear: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
};

const defaultElect = (): Promise<Leadership> =>
  electLeader({
    ...(typeof navigator !== 'undefined' && navigator.locks !== undefined
      ? { locks: navigator.locks }
      : {}),
    channelFactory: (name) =>
      typeof BroadcastChannel === 'function' ? new BroadcastChannel(name) : createNullChannel(),
  });

/**
 * A store write routed through the leader: a board-ledger row or a per-topic mute (05-14), or the
 * core tuning profile or one tuning ledger entry (05-23).
 */
type StoreWrite =
  | { readonly type: 'board-action'; readonly entry: BoardActionEntry }
  | { readonly type: 'mute'; readonly mute: MutedTopic }
  | { readonly type: 'tuning-profile'; readonly profile: TuningProfile }
  | { readonly type: 'tuning-ledger'; readonly entry: TuningLedgerEntry };

/** The calm guarantees' per-profile state (05-23); see `getCalmState`. */
export interface CalmState {
  /** True once narrated, and also while unknown (store booting, follower tab, unreadable flag). */
  firstReflowSeen(): boolean;
  markFirstReflowSeen(): void;
}

const calmStates = new WeakMap<BoardEnginePort, CalmState>();

/**
 * The first-reflow flag of a live port, or null for the stub. Kept beside the port rather than on
 * `LiveBoardEnginePort` so the port's interface is unchanged.
 */
export const getCalmState = (port: BoardEnginePort): CalmState | null =>
  calmStates.get(port) ?? null;

/** A layout as the ledger stores it. */
const layoutOf = (
  snap: EngineSnapshot,
): { order: readonly string[]; tiers: EngineSnapshot['tiers'] } => ({
  order: snap.order,
  tiers: snap.tiers,
});

interface QueuedWrite {
  readonly write: StoreWrite;
  readonly resolve: () => void;
  readonly reject: (err: Error) => void;
}

const ingestedSomething = (outcomes: readonly PollOutcome[]): boolean =>
  outcomes.some((o) => o.result === 'ingested' && o.inserted > 0);

export const createLiveBoardEngine = (deps: LiveEngineDeps): LiveBoardEnginePort => {
  const clock = deps.clock ?? browserClock;
  const rng = deps.rng ?? browserRng;
  const timers = deps.timers ?? defaultTimers;
  const loadStoreHost = deps.loadStoreHost ?? (() => import('../../store-host/index.js'));
  const createClient = deps.createClient ?? (() => createEngineClient());
  const elect = deps.elect ?? defaultElect;
  const makeCadence = deps.createCadence ?? createTickCadence;
  const makeTracker = deps.createTracker ?? createFocusLockTracker;
  const doc: FocusDocument | undefined =
    'doc' in deps ? deps.doc : typeof document !== 'undefined' ? document : undefined;
  const ulid = createUlidFactory(clock, rng);

  const listeners = new Set<() => void>();
  let status: EngineStatus = 'starting';
  let failure: string | null = null;
  let disposed = false;
  let revision = 0;
  let snapshot: EngineSnapshot | null = null;
  let profile = deps.initialProfile;
  let boardKey: string | null = null;
  let candidates: readonly EngineCandidate[] | null = null;
  let candidatesKey = '';
  let lastActivityAt = clock.now();
  let expanded = false;

  let leadership: Leadership | null = null;
  let mod: StoreHostModule | null = null;
  let host: LiveStoreHost | null = null;
  let client: EngineClient | null = null;
  let bridge: FeedBridge | null = null;
  let cadence: TickCadence | null = null;
  let tracker: FocusLockTracker | null = null;
  let booting = false;
  let polling = false;
  let localeTimer: unknown = null;
  const unsubs: (() => void)[] = [];

  // Work that arrives before this tab knows its role, or while the leader's store is booting.
  const pendingIntents = new Set<string>();
  const pendingInteractions: StoredInteractionEvent[] = [];
  const pendingWrites: QueuedWrite[] = [];
  let pendingFeeds: { readonly groups: unknown } | null = null;
  let pendingLocale: LocaleTarget | null = null;
  let pendingRestore: Extract<ForwardedMessage, { type: 'restore' }> | null = null;

  // 05-23 calm state: 'unknown' until the leader's store has answered.
  let firstReflow: 'unknown' | 'seen' | 'unseen' = 'unknown';
  let pendingFirstReflowMark = false;
  /** The leader's last snapshot per board, the `before` of the next reflow row. */
  const ledgeredBoards = new Map<string, EngineSnapshot>();
  /** Tuning ledger ids the store already holds, read once per leader session. */
  let knownTuningIds: Promise<Set<string>> | null = null;

  const remoteBoards = new Map<string, readonly EngineCandidate[]>();
  const followerSnapshots = new Map<string, EngineSnapshot>();

  const isDead = (): boolean => disposed || status === 'failed';
  const isFollower = (): boolean => leadership?.role() === 'follower';

  const notify = (): void => {
    revision += 1;
    for (const fn of [...listeners]) fn();
  };

  const setStatus = (next: EngineStatus): void => {
    if (status === next) return;
    status = next;
    notify();
  };

  const requestSoon = (): void => {
    cadence?.requestSoon();
  };

  /** Release every live piece. Safe to call more than once. */
  const teardown = (): void => {
    cadence?.stop();
    cadence = null;
    bridge?.dispose();
    bridge = null;
    client?.dispose();
    client = null;
    if (host !== null) {
      host.scheduler.stop();
      host.dbClient.close();
      host = null;
    }
    mod = null;
    knownTuningIds = null;
    ledgeredBoards.clear();
    if (localeTimer !== null) timers.clear(localeTimer);
    localeTimer = null;
    for (const unsub of unsubs.splice(0)) unsub();
    leadership?.release();
    leadership = null;
    for (const q of pendingWrites.splice(0)) q.reject(new Error(failure ?? 'engine stopped'));
  };

  const fail = (reason: string): void => {
    if (isDead()) return;
    failure = reason;
    status = 'failed';
    teardown();
    tracker?.dispose();
    tracker = null;
    notify();
  };

  /** Adopt a snapshot for this tab's board. */
  const accept = (next: EngineSnapshot): void => {
    snapshot = next;
    if (status === 'starting') status = 'live';
    notify();
  };

  /** One poll at a time (refresh-on-open or due sources); new data pulls the next tick forward. */
  const startPoll = (poll: () => Promise<readonly PollOutcome[]>): void => {
    if (polling || isDead()) return;
    polling = true;
    poll().then(
      (outcomes) => {
        polling = false;
        if (ingestedSomething(outcomes)) requestSoon();
      },
      (err: unknown) => {
        polling = false;
        fail(messageOf(err));
      },
    );
  };

  /** Run a leader-side engine/store call; on success tick soon, on failure fail. */
  const thenTick = (work: Promise<unknown>): void => {
    work.then(requestSoon, (err: unknown) => fail(messageOf(err)));
  };

  // --- Leader actions (store and client ready) ------------------------------------------------

  const appendInteraction = (h: LiveStoreHost, e: StoredInteractionEvent): void => {
    h.dbClient.appendInteraction(e).catch((err: unknown) => fail(messageOf(err)));
  };

  const appendTuning = async (h: LiveStoreHost, entry: TuningLedgerEntry): Promise<void> => {
    if (knownTuningIds === null) {
      knownTuningIds = h.dbClient
        .readTuningLedger(TUNING_DEDUPE_ROWS)
        .then((rows) => new Set(rows.map((e) => e.id)));
      // A failed read is retried by the next append instead of poisoning every later one.
      knownTuningIds.catch(() => {
        knownTuningIds = null;
      });
    }
    const known = await knownTuningIds;
    if (known.has(entry.id)) return;
    known.add(entry.id);
    try {
      await h.dbClient.appendTuningLedger(entry);
    } catch (err) {
      known.delete(entry.id);
      throw err;
    }
  };

  const runWrite = (h: LiveStoreHost, w: StoreWrite): Promise<void> => {
    switch (w.type) {
      case 'board-action':
        return h.dbClient.appendBoardAction(w.entry);
      case 'mute':
        return h.dbClient.upsertMute(w.mute);
      case 'tuning-profile':
        return h.dbClient.writeTuningProfile(w.profile);
      case 'tuning-ledger':
        return appendTuning(h, w.entry);
    }
  };

  const writeFirstReflowSeen = (h: LiveStoreHost): void => {
    h.dbClient
      .writeKv(deps.scope, FIRST_REFLOW_KV_KEY, '1', new Date(clock.now()).toISOString())
      // The flag is a courtesy: if it cannot be saved the narration may show once more.
      .catch(() => {});
  };

  /** Read the first-reflow flag before the first tick, so narration never runs on a guess. */
  const loadCalm = async (h: LiveStoreHost): Promise<void> => {
    if (pendingFirstReflowMark) {
      pendingFirstReflowMark = false;
      firstReflow = 'seen';
      writeFirstReflowSeen(h);
      return;
    }
    try {
      const value = await h.dbClient.readKv(deps.scope, FIRST_REFLOW_KV_KEY);
      if (firstReflow === 'unknown') firstReflow = value === null ? 'unseen' : 'seen';
    } catch {
      // Unreadable: do not risk narrating twice.
      firstReflow = 'seen';
    }
  };

  /**
   * DF-047 layout history: one system `reflow` row per engine reorder of a board, with the layout
   * before and after. Fire-and-forget: a refused row never takes the engine down.
   */
  const ledgerReflow = (key: string, snap: EngineSnapshot): void => {
    const prev = ledgeredBoards.get(key) ?? null;
    ledgeredBoards.delete(key);
    ledgeredBoards.set(key, snap);
    if (ledgeredBoards.size > MAX_LEDGERED_BOARDS) {
      const oldest = ledgeredBoards.keys().next().value;
      if (oldest !== undefined) ledgeredBoards.delete(oldest);
    }
    if (!isSystemReorder(snap.reason) || snap.movedIds.length === 0) return;
    const move = prev === null ? null : biggestMove(prev.order, snap.order, snap.movedIds);
    const widgetId = move?.id ?? snap.movedIds[0];
    if (widgetId === undefined) return;
    const entry: BoardActionEntry = {
      id: ulid(),
      createdAt: new Date(snap.computedAt).toISOString(),
      actor: 'system',
      reason: move === null ? UNKNOWN_REFLOW_REASON : reflowReason(move, snap),
      widgetId,
      op: 'reflow',
      before: prev === null ? null : layoutOf(prev),
      after: layoutOf(snap),
      scope: deps.scope,
    };
    doWrite({ type: 'board-action', entry }).catch(() => {});
  };

  const applyLocale = (m: StoreHostModule, h: LiveStoreHost, locale: LocaleTarget): void => {
    m.syncLocaleSources(h.registry, locale, clock.now()).then(
      ({ updated }) => {
        if (updated > 0) startPoll(() => h.scheduler.pollAllDue());
      },
      (err: unknown) => fail(messageOf(err)),
    );
  };

  const run = async (): Promise<number> => {
    const startedAt = clock.now();
    const h = host;
    const c = client;
    if (h === null || c === null || isDead()) return 0;
    startPoll(() => h.scheduler.pollAllDue());

    const boards: { key: string; cands: readonly EngineCandidate[]; local: boolean }[] = [];
    if (boardKey !== null && candidates !== null) {
      boards.push({ key: boardKey, cands: candidates, local: true });
    }
    for (const [key, cands] of remoteBoards) {
      if (key !== boardKey) boards.push({ key, cands, local: false });
    }
    const closed = faucetClosedDesks(profile);
    const now = clock.now();
    try {
      for (const board of boards) {
        const req = await buildEngineTickRequest(
          { db: h.dbClient, scope: deps.scope },
          board.cands,
          {
            boardKey: board.key,
            now,
            tickIntervalMs: cadence?.currentIntervalMs() ?? TICK_VISIBLE_MS,
            // Another tab's board is not under this tab's pointer.
            focusLocked: board.local ? (tracker?.locked() ?? false) : false,
            horizonLens: profile.attention.horizonLens,
            faucetClosedDesks: closed,
          },
        );
        const snap = await c.tick(req);
        if (isDead()) break;
        ledgerReflow(board.key, snap);
        leadership?.publish(snap, board.key);
        if (board.local && board.key === boardKey) accept(snap);
      }
    } catch (err) {
      fail(messageOf(err));
    }
    return clock.now() - startedAt;
  };

  /** Hand everything queued during boot to the now-ready leader pieces. */
  const flushToStore = (m: StoreHostModule, h: LiveStoreHost, c: EngineClient, b: FeedBridge) => {
    if (pendingIntents.size > 0) {
      thenTick(c.intent([...pendingIntents]));
      pendingIntents.clear();
    }
    for (const e of pendingInteractions.splice(0)) appendInteraction(h, e);
    for (const q of pendingWrites.splice(0)) runWrite(h, q.write).then(q.resolve, q.reject);
    if (pendingFeeds !== null) b.push(pendingFeeds.groups);
    pendingFeeds = null;
    if (pendingLocale !== null) applyLocale(m, h, pendingLocale);
    pendingLocale = null;
    if (pendingRestore !== null) {
      const r = pendingRestore;
      thenTick(c.restore(r.boardKey, r.order, r.tiers));
    }
    pendingRestore = null;
  };

  /** A follower hands everything queued before its role was known to the leader. */
  const flushToLeader = (l: Leadership): void => {
    if (boardKey !== null && candidates !== null) {
      l.forward({ type: 'candidates', candidates, boardKey });
    }
    if (pendingIntents.size > 0) l.forward({ type: 'intent', ids: [...pendingIntents] });
    pendingIntents.clear();
    for (const e of pendingInteractions.splice(0)) {
      l.forward(toInteractionMessage(e.widgetId, e.kind as InteractionKind, e.dwellMs));
    }
    for (const q of pendingWrites.splice(0)) {
      l.forward(q.write);
      q.resolve();
    }
    if (pendingFeeds !== null) l.forward({ type: 'feeds', groups: pendingFeeds.groups });
    pendingFeeds = null;
    if (pendingLocale !== null) l.forward({ type: 'locale', locale: pendingLocale });
    pendingLocale = null;
    if (pendingRestore !== null) l.forward(pendingRestore);
    pendingRestore = null;
  };

  const bootLeader = async (): Promise<void> => {
    if (booting || host !== null || isDead()) return;
    booting = true;
    setStatus('starting');
    try {
      const m = await loadStoreHost();
      if (isDead()) return;
      const h = m.createStoreHost({ clock, rng });
      mod = m;
      host = h;
      await m.seedDefaultSources(h.registry, clock.now());
      if (isDead()) return;
      await loadCalm(h);
      if (isDead()) return;
      const c = createClient();
      client = c;
      unsubs.push(
        c.onStatus((s) => {
          if (s === 'failed') fail('engine worker failed');
        }),
      );
      await c.init(clock.now() >>> 0, profile);
      if (isDead()) return;
      const b = createFeedBridge({
        ingest: (groups) => m.ingestNewsGroups({ db: h.dbClient, clock, rng }, groups),
        setTimer: timers.set,
        clearTimer: timers.clear,
      });
      bridge = b;
      b.onIngested(requestSoon);
      b.onError(fail);
      cadence = makeCadence({
        run,
        now: () => clock.now(),
        setTimer: timers.set,
        clearTimer: timers.clear,
        isHidden: () => doc?.visibilityState === 'hidden',
        lastActivityAt: () => lastActivityAt,
      });
      flushToStore(m, h, c, b);
      startPoll(() => h.scheduler.refreshOnOpen());
      cadence.start();
    } catch (err) {
      fail(messageOf(err));
    } finally {
      booting = false;
    }
  };

  // --- Routing: follower → forward, ready leader → act, otherwise queue -----------------------

  const toInteractionMessage = (
    widgetId: string,
    kind: InteractionKind,
    dwellMs: number | undefined,
  ): ForwardedMessage =>
    dwellMs === undefined
      ? { type: 'interaction', widgetId, kind }
      : { type: 'interaction', widgetId, kind, dwellMs };

  const doIntent = (ids: readonly string[]): void => {
    if (client !== null) {
      thenTick(client.intent(ids));
      return;
    }
    for (const id of ids) pendingIntents.add(id);
  };

  const doInteraction = (widgetId: string, kind: InteractionKind, dwellMs?: number): void => {
    const event: StoredInteractionEvent = {
      id: ulid(),
      widgetId,
      kind,
      atMs: clock.now(),
      dwellMs: dwellMs ?? 0,
      scope: deps.scope,
    };
    if (host !== null) appendInteraction(host, event);
    else if (pendingInteractions.length < MAX_QUEUED_INTERACTIONS) pendingInteractions.push(event);
  };

  /** Leader side of a store write: write now, or queue (bounded) while the store boots. */
  const doWrite = (w: StoreWrite): Promise<void> => {
    if (host !== null) return runWrite(host, w);
    if (pendingWrites.length >= MAX_QUEUED_WRITES) {
      return Promise.reject(new Error('store is still starting'));
    }
    return new Promise<void>((resolve, reject) => {
      pendingWrites.push({ write: w, resolve, reject });
    });
  };

  /** Route a store write: follower → leader, otherwise this tab's store. */
  const write = (w: StoreWrite): Promise<void> => {
    if (isDead()) return Promise.reject(new Error(failure ?? 'engine stopped'));
    lastActivityAt = clock.now();
    const l = leadership;
    if (l !== null && l.role() === 'follower') {
      l.forward(w);
      return Promise.resolve();
    }
    return doWrite(w);
  };

  const doFeeds = (groups: unknown): void => {
    if (bridge !== null) bridge.push(groups);
    else pendingFeeds = { groups };
  };

  const doLocale = (locale: LocaleTarget): void => {
    if (mod !== null && host !== null) applyLocale(mod, host, locale);
    else pendingLocale = locale;
  };

  const doProfile = (next: TuningProfile): void => {
    profile = next;
    if (client !== null) thenTick(client.setProfile(next));
  };

  const doRestore = (message: Extract<ForwardedMessage, { type: 'restore' }>): void => {
    if (client !== null) thenTick(client.restore(message.boardKey, message.order, message.tiers));
    else pendingRestore = message;
  };

  const rememberRemoteBoard = (key: string, cands: readonly EngineCandidate[]): void => {
    if (key === boardKey) return; // this tab's own board is authoritative for it
    remoteBoards.delete(key);
    remoteBoards.set(key, cands);
    if (remoteBoards.size > MAX_REMOTE_BOARDS) {
      const oldest = remoteBoards.keys().next().value;
      if (oldest !== undefined) remoteBoards.delete(oldest);
    }
    requestSoon();
  };

  const handleForward = (message: ForwardedMessage): void => {
    if (isDead()) return;
    switch (message.type) {
      case 'intent':
        doIntent(message.ids);
        return;
      case 'interaction':
        doInteraction(message.widgetId, message.kind, message.dwellMs);
        return;
      case 'feeds':
        doFeeds(message.groups);
        return;
      case 'locale':
        doLocale(message.locale);
        return;
      case 'profile':
        doProfile(message.profile);
        return;
      case 'restore':
        doRestore(message);
        return;
      case 'candidates':
        rememberRemoteBoard(message.boardKey, message.candidates);
        return;
      case 'board-action':
      case 'mute':
      case 'tuning-profile':
      case 'tuning-ledger':
        // The follower already applied the change to its own state; a row the store refuses here
        // cannot be reported back to that tab and must not take the leader's engine down.
        doWrite(message).catch(() => {});
        return;
    }
  };

  const handleFollowerSnapshot = (next: EngineSnapshot, key: string): void => {
    if (isDead() || !isFollower()) return;
    followerSnapshots.delete(key);
    followerSnapshots.set(key, next);
    if (followerSnapshots.size > MAX_FOLLOWER_BOARDS) {
      const oldest = followerSnapshots.keys().next().value;
      if (oldest !== undefined) followerSnapshots.delete(oldest);
    }
    if (key === boardKey) accept(next);
  };

  const boot = async (): Promise<void> => {
    let l: Leadership;
    try {
      l = await elect();
    } catch (err) {
      fail(messageOf(err));
      return;
    }
    if (isDead()) {
      l.release();
      return;
    }
    leadership = l;
    unsubs.push(l.onSnapshot(handleFollowerSnapshot));
    unsubs.push(l.onForward(handleForward));
    if (l.role() === 'leader') {
      await bootLeader();
      return;
    }
    unsubs.push(
      l.onPromote(() => {
        void bootLeader();
      }),
    );
    setStatus('follower');
    flushToLeader(l);
  };

  // --- Document listeners: visibility pulls a tick forward, input marks activity -------------

  const onActivity = (): void => {
    lastActivityAt = clock.now();
  };
  const onVisibility = (): void => {
    if (doc?.visibilityState !== 'hidden') requestSoon();
  };
  if (doc !== undefined) {
    doc.addEventListener('visibilitychange', onVisibility);
    for (const type of ACTIVITY_EVENTS) {
      doc.addEventListener(type, onActivity, { passive: true, capture: true });
    }
  }

  void boot();

  const calm: CalmState = {
    firstReflowSeen: () => firstReflow !== 'unseen',
    markFirstReflowSeen: () => {
      if (isDead() || isFollower()) return;
      if (firstReflow === 'seen') return;
      firstReflow = 'seen';
      if (host !== null) writeFirstReflowSeen(host);
      else pendingFirstReflowMark = true;
    },
  };

  /** Layout undo is a user action in the ledger (BOARD-05), routed like any board write. */
  const ledgerRestore = (order: readonly string[], tiers: EngineSnapshot['tiers']): void => {
    const current = snapshot;
    const move = current === null ? null : biggestMove(current.order, order, order);
    const widgetId = move?.id ?? order[0];
    if (widgetId === undefined) return;
    const entry: BoardActionEntry = {
      id: ulid(),
      createdAt: new Date(clock.now()).toISOString(),
      actor: 'user',
      reason: clip(RESTORE_REASON),
      widgetId,
      op: 'restore-layout',
      before: current === null ? null : layoutOf(current),
      after: { order, tiers },
      scope: deps.scope,
    };
    write({ type: 'board-action', entry }).catch(() => {});
  };

  const port: LiveBoardEnginePort = {
    rank: (cands, opts) =>
      snapshot === null || isDead()
        ? alphaStubBoardEngine.rank(cands, opts)
        : projectSnapshot(snapshot, cands),
    subscribe: (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    getVersion: () => revision,
    getSnapshot: () => snapshot,
    status: () => status,
    failureReason: () => failure,
    submit: (cands, key) => {
      if (isDead()) return;
      const nextKey = `${key}\u0000${JSON.stringify(cands)}`;
      if (nextKey === candidatesKey) return;
      candidatesKey = nextKey;
      const boardChanged = key !== boardKey;
      boardKey = key;
      candidates = cands;
      remoteBoards.delete(key);
      const l = leadership;
      if (l !== null && l.role() === 'follower') {
        l.forward({ type: 'candidates', candidates: cands, boardKey: key });
        const known = followerSnapshots.get(key);
        if (boardChanged && known !== undefined && known !== snapshot) accept(known);
        return;
      }
      requestSoon();
    },
    intent: (ids) => {
      if (isDead()) return;
      lastActivityAt = clock.now();
      const l = leadership;
      if (l !== null && l.role() === 'follower') l.forward({ type: 'intent', ids });
      else doIntent(ids);
    },
    restoreLayout: (order, tiers: Readonly<Record<string, SizeTier>>) => {
      if (isDead() || boardKey === null) return;
      const message = { type: 'restore', boardKey, order, tiers } as const;
      ledgerRestore(order, tiers);
      const l = leadership;
      if (l !== null && l.role() === 'follower') l.forward(message);
      else doRestore(message);
    },
    setProfile: (next) => {
      if (isDead()) return;
      const l = leadership;
      if (l !== null && l.role() === 'follower') {
        profile = next;
        l.forward({ type: 'profile', profile: next });
      } else {
        doProfile(next);
      }
    },
    pushFeeds: (groups) => {
      if (isDead()) return;
      const l = leadership;
      if (l !== null && l.role() === 'follower') l.forward({ type: 'feeds', groups });
      else doFeeds(groups);
    },
    syncLocale: (locale) => {
      if (isDead()) return;
      if (localeTimer !== null) timers.clear(localeTimer);
      localeTimer = timers.set(() => {
        localeTimer = null;
        if (isDead()) return;
        const l = leadership;
        if (l !== null && l.role() === 'follower') l.forward({ type: 'locale', locale });
        else doLocale(locale);
      }, LOCALE_SYNC_DEBOUNCE_MS);
    },
    attachRoot: (root) => {
      if (disposed) return;
      tracker?.dispose();
      tracker = null;
      lastActivityAt = clock.now();
      if (root === null || doc === undefined) return;
      const t = makeTracker({ root, doc, now: () => clock.now() });
      t.setExpanded(expanded);
      // When the lock lifts, a reflow the lock held back can land on the next tick.
      t.onChange((locked) => {
        if (!locked) requestSoon();
      });
      tracker = t;
    },
    setExpanded: (value) => {
      expanded = value;
      tracker?.setExpanded(value);
    },
    recordInteraction: (widgetId, kind, dwellMs) => {
      if (isDead()) return;
      lastActivityAt = clock.now();
      const l = leadership;
      if (l !== null && l.role() === 'follower') {
        l.forward(toInteractionMessage(widgetId, kind, dwellMs));
      } else {
        doInteraction(widgetId, kind, dwellMs);
      }
    },
    appendBoardAction: (entry) => write({ type: 'board-action', entry }),
    upsertMute: (mute) => write({ type: 'mute', mute }),
    writeTuningProfile: (profile) => write({ type: 'tuning-profile', profile }),
    appendTuningLedger: (entry) => write({ type: 'tuning-ledger', entry }),
    scope: () => deps.scope,
    cardReads: () => (host === null || isDead() || isFollower() ? null : host.dbClient),
    readBoardHistory: (limit) =>
      host === null || isDead() || isFollower()
        ? Promise.resolve(null)
        : host.dbClient.readBoardActions(deps.scope, limit),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      teardown();
      tracker?.dispose();
      tracker = null;
      snapshot = null;
      if (doc !== undefined) {
        doc.removeEventListener('visibilitychange', onVisibility);
        for (const type of ACTIVITY_EVENTS) {
          doc.removeEventListener(type, onActivity, { capture: true });
        }
      }
      listeners.clear();
    },
  };
  calmStates.set(port, calm);
  return port;
};

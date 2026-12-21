import type {
  FiredRecipe,
  InteractionKind,
  SizeTier,
  TuningLedgerEntry,
  TuningProfile,
  WatchEvidence,
} from '@dayflow/core';
import type { BoardActionEntry, MutedTopic } from '@dayflow/store';
import type { SalienceDecomposition } from '@dayflow/ui';
import type { DbClient } from '../../store-host/db-client';
import type { LocaleTarget } from '../../store-host/locale-sync';
import type { EngineCandidate } from '../engine/inputs';
import type { EngineReason, EngineSnapshot } from '../engine/protocol';
import type { TuningDb } from './coreTuningStore';

/**
 * Minimal input a workspace watch/widget passes to the ranking layer.
 * Keeps React board components decoupled from hardcoded catalog order so
 * Phase 5's `@dayflow/core` salience engine plugs in without component rework.
 */
export interface BoardRankCandidate {
  readonly id: string;
  readonly name: string;
  readonly urgent?: boolean;
  readonly updateCount?: number;
  readonly latestAt?: number | null;
  readonly paused?: boolean;
  readonly pinned?: boolean;
  readonly snoozedUntil?: number | null;
  readonly shelved?: boolean;
  readonly whyHint?: string;
}

export interface BoardRankOptions {
  readonly now?: number;
  readonly focusedId?: string | null;
}

export interface RankedBoardItem {
  readonly id: string;
  readonly rank: number;
  readonly tier: SizeTier;
  readonly salienceScore: number;
  readonly isHero: boolean;
  readonly whySummary: string;
  /** The engine's full seven-term decomposition for this Watch (live engine only). */
  readonly decomposition?: SalienceDecomposition;
  readonly firedRecipes?: readonly FiredRecipe[];
  /** Plain-language evidence behind the placement (live engine only). */
  readonly evidence?: WatchEvidence;
  readonly pinned: boolean;
  readonly snoozedUntil: number | null;
  readonly shelved: boolean;
}

export interface RankedBoardSnapshot {
  readonly source: 'alpha-stub' | 'salience-engine';
  readonly computedAt: number;
  readonly heroId: string | null;
  readonly items: readonly RankedBoardItem[];
  /** The live-engine fields below are absent on the stub snapshot. */
  readonly version?: number;
  /** Salience order = DOM/a11y traversal order (C2), shelved ids included. */
  readonly order?: readonly string[];
  readonly shelvedIds?: readonly string[];
  readonly byBreakpoint?: EngineSnapshot['byBreakpoint'];
  readonly reason?: EngineReason;
  readonly movedIds?: readonly string[];
  readonly pendingReflow?: boolean;
  readonly coldStartDay?: number;
}

export interface BoardEnginePort {
  rank(candidates: readonly BoardRankCandidate[], opts?: BoardRankOptions): RankedBoardSnapshot;
}

/**
 * Where the live port is: `stub` (no engine wired), `starting` (booting the store and worker),
 * `live` (this tab owns the engine), `follower` (another tab owns it and broadcasts snapshots), or
 * `failed` (the worker, store or lock failed; `rank()` serves the stub so the board always renders).
 */
export type EngineStatus = 'stub' | 'starting' | 'live' | 'follower' | 'failed';

/**
 * The live engine behind the same seam (D-27, research Pattern 2). `rank()` stays synchronous: it is
 * a projection of the last worker snapshot onto the current candidates, so React render never waits
 * on the worker. Everything else is non-blocking and feeds the next snapshot; `subscribe` and
 * `getVersion` make the port a `useSyncExternalStore` source.
 */
/** The read-only store queries a board card needs (05-19 grid tiles, 05-21 spread). */
export type CardDataReads = Pick<DbClient, 'topicVolume' | 'publisherMix' | 'queryObserved'>;

export interface LiveBoardEnginePort extends BoardEnginePort {
  subscribe(listener: () => void): () => void;
  getVersion(): number;
  getSnapshot(): EngineSnapshot | null;
  status(): EngineStatus;
  /** Why the port is `failed` (null otherwise), so the UI can say so instead of failing silently. */
  failureReason(): string | null;
  submit(candidates: readonly EngineCandidate[], boardKey: string): void;
  intent(widgetIds: readonly string[]): void;
  restoreLayout(order: readonly string[], tiers: Readonly<Record<string, SizeTier>>): void;
  setProfile(profile: TuningProfile): void;
  pushFeeds(groups: unknown): void;
  syncLocale(locale: LocaleTarget): void;
  attachRoot(root: HTMLElement | null): void;
  setExpanded(expanded: boolean): void;
  recordInteraction(widgetId: string, kind: InteractionKind, dwellMs?: number): void;
  /**
   * 05-14 board-ledger write, routed like interactions: the leader writes to the store, a follower
   * forwards to the leader, and a booting leader queues. Rejects when the engine is stopped or the
   * store refuses the row, so the caller can say the change is saved on this device only.
   */
  appendBoardAction(entry: BoardActionEntry): Promise<void>;
  /** 05-14 per-topic mute upsert (`muted_topic`), routed like `appendBoardAction`. */
  upsertMute(mute: MutedTopic): Promise<void>;
  /** The scope this engine writes interactions, ledger rows and mutes under. */
  scope(): string;
  /**
   * 05-19: read-only card queries against this tab's store, or null while the store boots, in a
   * follower tab (only the leader may open the store) and after a failure. Reads never write.
   */
  cardReads(): CardDataReads | null;
  /**
   * 05-21: this scope's board ledger, newest first, read from this tab's store (the spread's
   * History). Resolves null while the store boots, in a follower tab and after a failure; rejects
   * only when the store refuses the read.
   */
  readBoardHistory(limit: number): Promise<readonly BoardActionEntry[] | null>;
  /**
   * 05-23: the core tuning profile for the store's `tuning_profile`, routed like
   * `appendBoardAction` (leader writes, follower forwards, a booting leader queues).
   */
  writeTuningProfile(profile: TuningProfile): Promise<void>;
  /**
   * 05-23: one core tuning ledger entry, routed like `appendBoardAction`. The leader skips ids the
   * store already holds, so every tab may replay its queued entries without duplicating them.
   */
  appendTuningLedger(entry: TuningLedgerEntry): Promise<void>;
  dispose(): void;
}

export const isLivePort = (p: BoardEnginePort): p is LiveBoardEnginePort => 'subscribe' in p;

/**
 * The live port as the core tuning store's DB (`coreTuningStore.attachDb`). Writes go through the
 * port's routing; the reads answer empty because the leader dedupes ledger entries itself and the
 * profile on this device is already authoritative (the localStorage mirror is read first).
 */
export const portTuningDb = (port: LiveBoardEnginePort): TuningDb => ({
  readTuningProfile: async () => null,
  readTuningLedger: async () => [],
  writeTuningProfile: (profile) => port.writeTuningProfile(profile),
  appendTuningLedger: (entry) => port.appendTuningLedger(entry),
});

function defaultWhyText(candidate: BoardRankCandidate, isHero: boolean): string {
  if (candidate.whyHint) return candidate.whyHint;
  if (candidate.pinned) return 'Pinned by you';
  if (candidate.urgent) return 'Flagged urgent in current watch cycle';
  const count = candidate.updateCount ?? 0;
  if (count > 0) {
    return `${count} recent ${count === 1 ? 'update' : 'updates'}${isHero ? ' · leading your board' : ''}`;
  }
  return 'Quiet watch — standing by';
}

function tierForRank(rank: number, urgent: boolean): SizeTier {
  if (rank === 0) return 'hero';
  if (rank <= 2 || urgent) return 'primary';
  if (rank <= 7) return 'standard';
  return 'compact';
}

/**
 * Default deterministic adapter for Phase 5.1 waves before Phase 5 wires `@dayflow/core`
 * `tick()` + `solveLayout()`. Preserves pin/snooze/shelve semantics and produces
 * stubbed salience scores and Why summaries so UI components stay 100% engine-ready.
 */
export const alphaStubBoardEngine: BoardEnginePort = {
  rank(candidates, opts = {}): RankedBoardSnapshot {
    const now = opts.now ?? Date.now();
    const active = candidates.filter((c) => {
      if (c.paused || c.shelved) return false;
      if (c.snoozedUntil && c.snoozedUntil > now) return false;
      return true;
    });

    const scored = active.map((candidate, originalIndex) => {
      const updates = Math.max(0, candidate.updateCount ?? 0);
      const pinBoost = candidate.pinned ? 10 : 0;
      const urgentBoost = candidate.urgent ? 2 : 0;
      const updateScore = Math.min(1, updates / 20);
      const rawWeight = pinBoost + urgentBoost + updateScore;
      const normalized = Math.max(
        0.05,
        Math.min(1, urgentBoost * 0.25 + updateScore * 0.65 + (candidate.pinned ? 0.35 : 0.1)),
      );
      return { candidate, originalIndex, rawWeight, normalized };
    });

    scored.sort((a, b) => {
      if (b.rawWeight !== a.rawWeight) return b.rawWeight - a.rawWeight;
      const aTime = a.candidate.latestAt ?? 0;
      const bTime = b.candidate.latestAt ?? 0;
      if (bTime !== aTime) return bTime - aTime;
      return a.originalIndex - b.originalIndex;
    });

    const items: RankedBoardItem[] = scored.map((entry, rank) => {
      const isHero = rank === 0;
      return {
        id: entry.candidate.id,
        rank,
        tier: tierForRank(rank, Boolean(entry.candidate.urgent)),
        salienceScore: Math.round(entry.normalized * 1000) / 1000,
        isHero,
        whySummary: defaultWhyText(entry.candidate, isHero),
        pinned: Boolean(entry.candidate.pinned),
        snoozedUntil: entry.candidate.snoozedUntil ?? null,
        shelved: Boolean(entry.candidate.shelved),
      };
    });

    return {
      source: 'alpha-stub',
      computedAt: now,
      heroId: items[0]?.id ?? null,
      items,
    };
  },
};

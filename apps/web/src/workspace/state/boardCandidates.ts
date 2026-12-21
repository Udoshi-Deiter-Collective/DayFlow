/**
 * Board candidates (BOARD-06, research Pattern 4 / Pitfall 7): turn the Watch list into one engine
 * board's candidates without silently dropping anything.
 *
 * - Every Watch on the active scenario board becomes a candidate, including muted, snoozed,
 *   user-shelved, paused and essential-only-hidden ones. Those carry a `ShelfReason` and reach the engine flagged
 *   (`muted` / `shelved` / `snoozedUntil`), so the engine returns them as shelved, never absent.
 * - Watches outside the active scenario are not candidates at all: a scenario is its own board
 *   with its own hero and damping. They are counted in `outsideIds` so the header can say so.
 * - Promoted Hub signals (Phase 5.2) are not Watches. They are on every board, follow the same
 *   mute and essential-only rules, and carry their urgency as Horizon (see `watchBindings.ts`).
 *
 * `partitionRanked` reconciles a ranked snapshot with the set, so for every board
 * `visible + shelved + outside === total` holds by construction (`accountFor`).
 */

import { bindingFor } from '../board/watchBindings';
import type { EngineCandidate } from '../engine/inputs';
import type { PromotedHubSignal } from '../hub/hubSalience';
import type { BoardRankCandidate, RankedBoardItem, RankedBoardSnapshot } from './boardEnginePort';
import type { WorkspaceStory, WorkspaceWatch } from './boardModel';

/**
 * Why an entry is off the board: `shelved` is the user's own Shelve action (05-14); `engine` is
 * the engine's calm shelf (or a candidate the snapshot omitted).
 */
export type ShelfReason = 'muted' | 'snoozed' | 'shelved' | 'paused' | 'essential-only' | 'engine';

/** Essential-only keeps these Watches on the board (the 5.1 rule). */
export const ESSENTIAL_WATCH_IDS: ReadonlySet<string> = new Set(['weather', 'local']);

/** Horizon an urgent Hub signal (meeting ≤ 20 min, assignment due ≤ 24 h) brings. [ASSUMED] */
export const HUB_URGENT_HORIZON = 1;
/** Horizon a non-urgent Hub signal (review requests, inbox spike) brings. [ASSUMED] */
export const HUB_CALM_HORIZON = 0.5;

export interface BoardCandidateArgs {
  readonly watches: readonly WorkspaceWatch[];
  readonly storiesByWatch: ReadonlyMap<string, readonly WorkspaceStory[]>;
  /** `tuning.mutedTopics`: Watch id → muted-until epoch ms. */
  readonly mutedUntil: Readonly<Record<string, number>>;
  readonly essentialOnly: boolean;
  /** The active scenario's Watch ids, or null on the ALL board. */
  readonly scenarioWatchIds: ReadonlySet<string> | null;
  readonly boardKey: string;
  readonly now: number;
  readonly hubSignals?: readonly PromotedHubSignal[];
  /** Privacy Curtain: Hub Why hints are masked before they reach any surface. */
  readonly masked?: boolean;
}

export interface BoardCandidateSet {
  readonly boardKey: string;
  /** Every Watch on this board plus every Hub signal (the engine's input). */
  readonly engine: readonly EngineCandidate[];
  /** The same ids, in the same order, for `BoardEnginePort.rank`. */
  readonly rank: readonly BoardRankCandidate[];
  /** Candidates the user has shelved, and why. */
  readonly shelfReasons: Readonly<Record<string, ShelfReason>>;
  readonly outsideIds: readonly string[];
  /** Watches + Hub signals; the accounting denominator. */
  readonly total: number;
}

export interface BoardAccounting {
  readonly total: number;
  readonly visible: number;
  readonly shelved: number;
  readonly outside: number;
  readonly balanced: boolean;
}

const isMuted = (id: string, mutedUntil: Readonly<Record<string, number>>, now: number) => {
  const until = mutedUntil[id];
  return until !== undefined && until > now;
};

const watchShelfReason = (watch: WorkspaceWatch, args: BoardCandidateArgs): ShelfReason | null => {
  // An explicit, time-boxed user action decides display first: a pinned Watch the user then muted
  // is shown as muted (core never shelves a pin, so the mute must be explicit here).
  if (isMuted(watch.id, args.mutedUntil, args.now)) return 'muted';
  if (typeof watch.snoozedUntil === 'number' && watch.snoozedUntil > args.now) return 'snoozed';
  if (watch.shelved) return 'shelved';
  if (watch.paused) return 'paused';
  if (args.essentialOnly && !ESSENTIAL_WATCH_IDS.has(watch.id)) return 'essential-only';
  return null;
};

const hubShelfReason = (sig: PromotedHubSignal, args: BoardCandidateArgs): ShelfReason | null => {
  if (isMuted(sig.id, args.mutedUntil, args.now)) return 'muted';
  if (args.essentialOnly && !sig.urgent) return 'essential-only';
  return null;
};

const toEngine = (
  id: string,
  reason: ShelfReason | null,
  pinned: boolean,
  hasDeepLink: boolean,
  snoozedUntil: number | null,
): EngineCandidate => ({
  id,
  pinned,
  muted: reason === 'muted',
  shelved: reason === 'shelved' || reason === 'paused' || reason === 'essential-only',
  hasDeepLink,
  ...(snoozedUntil !== null ? { snoozedUntil } : {}),
});

export const buildBoardCandidates = (args: BoardCandidateArgs): BoardCandidateSet => {
  const engine: EngineCandidate[] = [];
  const rank: BoardRankCandidate[] = [];
  const shelfReasons: Record<string, ShelfReason> = {};
  const outsideIds: string[] = [];

  for (const watch of args.watches) {
    if (args.scenarioWatchIds !== null && !args.scenarioWatchIds.has(watch.id)) {
      outsideIds.push(watch.id);
      continue;
    }
    const reason = watchShelfReason(watch, args);
    if (reason !== null) shelfReasons[watch.id] = reason;
    const stories = args.storiesByWatch.get(watch.id) ?? [];
    const lead = stories[0];
    const pinned = Boolean(watch.pinned);
    const snoozedUntil = typeof watch.snoozedUntil === 'number' ? watch.snoozedUntil : null;
    const deepLink = bindingFor(watch.id).kind === 'desk' && Boolean(lead?.url);
    engine.push(toEngine(watch.id, reason, pinned, deepLink, snoozedUntil));
    rank.push({
      id: watch.id,
      name: watch.name,
      urgent: Boolean(lead?.urgent || watch.mode === 'Alert me'),
      updateCount: stories.length,
      latestAt: lead?.timestamp ?? null,
      paused: Boolean(watch.paused),
      pinned,
      snoozedUntil,
      // The stub drops shelved candidates; `partitionRanked` puts them back on the shelf.
      shelved: reason !== null,
    });
  }

  for (const sig of args.hubSignals ?? []) {
    const reason = hubShelfReason(sig, args);
    if (reason !== null) shelfReasons[sig.id] = reason;
    engine.push({
      ...toEngine(sig.id, reason, false, Boolean(sig.url), null),
      horizon: sig.urgent ? HUB_URGENT_HORIZON : HUB_CALM_HORIZON,
      lastNewAt: sig.latestAt,
    });
    rank.push({
      id: sig.id,
      name: sig.name,
      urgent: sig.urgent,
      updateCount: sig.updateCount,
      latestAt: sig.latestAt,
      whyHint: args.masked ? 'Masked by Privacy Curtain' : sig.whyHint,
      shelved: reason !== null,
    });
  }

  return {
    boardKey: args.boardKey,
    engine,
    rank,
    shelfReasons,
    outsideIds,
    total: args.watches.length + (args.hubSignals?.length ?? 0),
  };
};

export interface RankedPartition {
  /** On the board, in engine order (engine-shelved items included, tier `shelved`). */
  readonly visible: readonly RankedBoardItem[];
  /** Shelved by the user (or never ranked), with the reason for each. */
  readonly shelved: readonly RankedBoardItem[];
  readonly reasons: Readonly<Record<string, ShelfReason>>;
}

const shelvedItem = (candidate: BoardRankCandidate, rank: number): RankedBoardItem => ({
  id: candidate.id,
  rank,
  tier: 'shelved',
  salienceScore: 0,
  isHero: false,
  whySummary: 'On the shelf',
  pinned: Boolean(candidate.pinned),
  snoozedUntil: candidate.snoozedUntil ?? null,
  shelved: true,
});

/**
 * Reconcile a ranked snapshot with the candidate set. User-shelved candidates always land on the
 * shelf with their reason, whatever the engine did with them (a pinned + muted Watch included).
 * A candidate the snapshot omitted is shelved with reason `engine` instead of vanishing. The
 * engine's own calm-shelf items stay on the board in salience order (D-16: the orbit's dimmed
 * outer ring) and carry reason `engine`.
 */
export const partitionRanked = (
  set: BoardCandidateSet,
  snapshot: RankedBoardSnapshot,
): RankedPartition => {
  const byId = new Map(set.rank.map((c) => [c.id, c] as const));
  const reasons: Record<string, ShelfReason> = { ...set.shelfReasons };
  const visible: RankedBoardItem[] = [];
  const shelvedById = new Map<string, RankedBoardItem>();
  const seen = new Set<string>();

  for (const item of snapshot.items) {
    if (!byId.has(item.id) || seen.has(item.id)) continue;
    seen.add(item.id);
    if (set.shelfReasons[item.id] !== undefined) {
      shelvedById.set(item.id, { ...item, isHero: false, shelved: true, tier: 'shelved' });
      continue;
    }
    if (item.shelved) reasons[item.id] = 'engine';
    visible.push(item);
  }

  const shelved: RankedBoardItem[] = [];
  for (const candidate of set.rank) {
    const fromSnapshot = shelvedById.get(candidate.id);
    if (fromSnapshot !== undefined) {
      shelved.push({ ...fromSnapshot, rank: visible.length + shelved.length });
    } else if (!seen.has(candidate.id)) {
      reasons[candidate.id] = reasons[candidate.id] ?? 'engine';
      shelved.push(shelvedItem(candidate, visible.length + shelved.length));
    }
  }
  return { visible, shelved, reasons };
};

/** BOARD-06: nothing leaves the board without being counted somewhere. */
export const accountFor = (
  total: number,
  visible: number,
  shelved: number,
  outside: number,
): BoardAccounting => ({
  total,
  visible,
  shelved,
  outside,
  balanced: visible + shelved + outside === total,
});

/**
 * The synchronous `rank()` of the live port (D-27, research Pattern 2): a pure projection of the
 * last committed worker snapshot onto the current candidates. React calls `rank()` inside
 * `useMemo`, so it must never wait on the worker and never re-sort: the engine already decided the
 * order, the hero, the tiers and the shelf. The projection only reconciles that decision with the
 * candidates the board holds right now:
 *
 * - snapshot ids that are no longer candidates are dropped (from items, order, shelf, moves and
 *   placements);
 * - candidates the snapshot has not seen yet (added since the last tick) are appended after the
 *   engine items, in candidate order, as `compact` with an honest "ranking on the next update" Why;
 * - shelved ids stay on the board as `shelved` items (BOARD-06: shelved, not hidden).
 *
 * `computedAt` comes from the snapshot; nothing here reads a clock. The full Why copy is
 * `describePlacement` (05-21); the one-line summary here names the strongest term only.
 */

import type { ScoreTerm, SizeTier } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import type {
  BoardRankCandidate,
  RankedBoardItem,
  RankedBoardSnapshot,
} from '../state/boardEnginePort';
import type { EngineSnapshot } from './protocol';

/** One short phrase per salience term, for the summary line only. */
export const WHY_TERM_LABELS: Readonly<Record<ScoreTerm, string>> = {
  D: 'Busier than usual',
  H: 'Coming up soon',
  A: 'Needs a decision',
  V: 'Moving fast',
  F: 'You often open this',
  N: 'Something new',
  Q: 'Quiet for a while',
};

export const NEW_WATCH_WHY = 'New: ranking on the next update';
const SHELVED_WHY = 'On the shelf';
const STANDING_BY_WHY = 'Standing by';
const HERO_SUFFIX = ' · leading your board';
/** Contributions below this magnitude are noise, not a reason worth naming (matches 05-21). */
const MIN_CONTRIBUTION = 0.02;

const roundScore = (score: number): number => Math.round(score * 1000) / 1000;

/** The term with the largest absolute contribution, or null when every term is noise. */
const topTerm = (d: SalienceDecomposition | undefined): ScoreTerm | null => {
  if (d === undefined) return null;
  let best: ScoreTerm | null = null;
  let bestMagnitude = MIN_CONTRIBUTION;
  for (const t of d.decomposition) {
    const magnitude = Math.abs(t.contribution);
    if (magnitude >= bestMagnitude && (best === null || magnitude > bestMagnitude)) {
      best = t.term;
      bestMagnitude = magnitude;
    }
  }
  return best;
};

const whySummary = (
  d: SalienceDecomposition | undefined,
  isHero: boolean,
  shelved: boolean,
): string => {
  if (shelved) return SHELVED_WHY;
  const term = topTerm(d);
  const base = term === null ? STANDING_BY_WHY : WHY_TERM_LABELS[term];
  return isHero ? `${base}${HERO_SUFFIX}` : base;
};

export const projectSnapshot = (
  snapshot: EngineSnapshot,
  candidates: readonly BoardRankCandidate[],
): RankedBoardSnapshot => {
  const byId = new Map(candidates.map((c) => [c.id, c] as const));
  const shelvedSet = new Set(snapshot.shelvedIds);
  const seen = new Set<string>();
  const items: RankedBoardItem[] = [];

  for (const id of snapshot.order) {
    const candidate = byId.get(id);
    if (candidate === undefined || seen.has(id)) continue;
    seen.add(id);
    const shelved = shelvedSet.has(id);
    const isHero = !shelved && id === snapshot.heroId;
    const decomposition = snapshot.decompositions[id];
    const evidence = snapshot.evidence[id];
    const tier: SizeTier = shelved ? 'shelved' : (snapshot.tiers[id] ?? 'compact');
    items.push({
      id,
      rank: items.length,
      tier,
      salienceScore: decomposition === undefined ? 0 : roundScore(decomposition.score),
      isHero,
      whySummary: whySummary(decomposition, isHero, shelved),
      ...(decomposition !== undefined
        ? { decomposition, firedRecipes: decomposition.firedRecipes }
        : {}),
      ...(evidence !== undefined ? { evidence } : {}),
      pinned: Boolean(candidate.pinned),
      snoozedUntil: candidate.snoozedUntil ?? null,
      shelved,
    });
  }

  for (const candidate of candidates) {
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    items.push({
      id: candidate.id,
      rank: items.length,
      tier: 'compact',
      salienceScore: 0,
      isHero: false,
      whySummary: NEW_WATCH_WHY,
      pinned: Boolean(candidate.pinned),
      snoozedUntil: candidate.snoozedUntil ?? null,
      shelved: false,
    });
  }

  const heroId = snapshot.heroId !== null && byId.has(snapshot.heroId) ? snapshot.heroId : null;
  const byBreakpoint = snapshot.byBreakpoint.map((bp) => ({
    cols: bp.cols,
    placements: bp.placements.filter((p) => byId.has(p.widgetId)),
  }));

  return {
    source: 'salience-engine',
    computedAt: snapshot.computedAt,
    heroId,
    items,
    version: snapshot.version,
    order: items.map((i) => i.id),
    shelvedIds: snapshot.shelvedIds.filter((id) => byId.has(id)),
    byBreakpoint,
    reason: snapshot.reason,
    movedIds: snapshot.movedIds.filter((id) => byId.has(id)),
    pendingReflow: snapshot.pendingReflow,
    coldStartDay: snapshot.coldStartDay,
  };
};

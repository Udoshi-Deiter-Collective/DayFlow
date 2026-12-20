import type { FiredRecipe, ScoreDecomposition, SizeTier } from '@dayflow/core';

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
  readonly decomposition?: ScoreDecomposition;
  readonly firedRecipes?: readonly FiredRecipe[];
  readonly pinned: boolean;
  readonly snoozedUntil: number | null;
  readonly shelved: boolean;
}

export interface RankedBoardSnapshot {
  readonly source: 'alpha-stub' | 'salience-engine';
  readonly computedAt: number;
  readonly heroId: string | null;
  readonly items: readonly RankedBoardItem[];
}

export interface BoardEnginePort {
  rank(candidates: readonly BoardRankCandidate[], opts?: BoardRankOptions): RankedBoardSnapshot;
}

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

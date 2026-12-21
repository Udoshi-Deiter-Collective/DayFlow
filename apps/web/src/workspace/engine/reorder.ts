/**
 * Plain-language account of an engine reorder (BOARD-09, DF-047), shared by the board ledger's
 * system `reflow` rows (liveEngine) and the first-reflow narration (board/reflowNarration).
 *
 * Pure and deterministic: the copy comes only from the snapshot's own decomposition and evidence,
 * never invented, so a narrated move can never overstate why it happened (T-05-07-03 posture).
 */

import type { ScoreTerm, WatchEvidence } from '@dayflow/core';
import { SALIENCE_TERM_ORDER } from '@dayflow/core';
import type { SalienceDecomposition } from '@dayflow/ui';
import type { EngineReason, EngineSnapshot } from './protocol';

/** One Watch's change of position between two snapshots of the same board. */
export interface ReorderMove {
  readonly id: string;
  readonly from: number;
  readonly to: number;
}

/** Contributions below this magnitude are noise (matches describePlacement). */
const MIN_CONTRIBUTION = 0.02;

/** Only the engine's own reorders are narrated and ledgered; user-caused ones are not. */
export const isSystemReorder = (reason: EngineReason): boolean => reason === 'tick';

/**
 * The Watch that moved furthest. Ties go to the one that ended higher on the board, so the copy
 * names what the user now sees first. Ids missing from either order are ignored.
 */
export const biggestMove = (
  prevOrder: readonly string[],
  nextOrder: readonly string[],
  movedIds: readonly string[],
): ReorderMove | null => {
  const prevIndex = new Map(prevOrder.map((id, i) => [id, i]));
  const nextIndex = new Map(nextOrder.map((id, i) => [id, i]));
  let best: ReorderMove | null = null;
  for (const id of movedIds) {
    const from = prevIndex.get(id);
    const to = nextIndex.get(id);
    if (from === undefined || to === undefined || from === to) continue;
    const distance = Math.abs(from - to);
    const bestDistance = best === null ? -1 : Math.abs(best.from - best.to);
    if (distance > bestDistance || (distance === bestDistance && best !== null && to < best.to)) {
      best = { id, from, to };
    }
  }
  return best;
};

const termIndex = (term: ScoreTerm): number => SALIENCE_TERM_ORDER.indexOf(term);

/** The strongest term pushing this Watch up (positive contribution), or null. */
const strongestLift = (d: SalienceDecomposition | undefined): ScoreTerm | null => {
  if (d === undefined) return null;
  const lifts = d.decomposition
    .filter((t) => t.contribution >= MIN_CONTRIBUTION)
    .slice()
    .sort((a, b) => b.contribution - a.contribution || termIndex(a.term) - termIndex(b.term));
  return lifts[0]?.term ?? null;
};

const isQuiet = (d: SalienceDecomposition | undefined): boolean =>
  d?.decomposition.some((t) => t.term === 'Q' && t.contribution <= -MIN_CONTRIBUTION) ?? false;

const deviationPhrase = (evidence: WatchEvidence | undefined): string => {
  const ratio = evidence?.usualRatio ?? null;
  if (ratio === null || !Number.isFinite(ratio) || ratio <= 0) return "it's different from usual";
  return ratio >= 1 ? "it's busier than usual" : "it's quieter than usual";
};

const LIFT_PHRASES: Readonly<Record<Exclude<ScoreTerm, 'D'>, string>> = {
  H: 'something is coming up',
  A: 'you can act on it',
  V: "it's moving fast",
  F: 'you often open it',
  N: 'something new arrived',
  Q: 'it has been quiet for a while',
};

/** "moved up because it's busier than usual" — the move and its reason, lower case. */
export const movePhrase = (move: ReorderMove, snapshot: EngineSnapshot): string => {
  const d = snapshot.decompositions[move.id];
  if (move.to < move.from) {
    const term = strongestLift(d);
    if (term === null) return 'moved up';
    const why = term === 'D' ? deviationPhrase(snapshot.evidence[move.id]) : LIFT_PHRASES[term];
    return `moved up because ${why}`;
  }
  return isQuiet(d)
    ? 'moved down because it has been quiet for a while'
    : 'moved down because other Watches need you more right now';
};

/** "and 2 others shifted to make room", or '' when only one Watch moved. */
export const othersClause = (movedCount: number): string => {
  const others = movedCount - 1;
  if (others <= 0) return '';
  return `, and ${others} ${others === 1 ? 'other' : 'others'} shifted to make room`;
};

export const REFLOW_REASON_MAX = 140;

export const clip = (text: string, max: number = REFLOW_REASON_MAX): string =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/** The ledger reason for one engine reorder (≤ 140 chars), without display names. */
export const reflowReason = (move: ReorderMove, next: EngineSnapshot): string => {
  const places = Math.abs(move.from - move.to);
  const phrase = movePhrase(move, next);
  const distance = `${places} ${places === 1 ? 'place' : 'places'}`;
  const sentence = phrase.replace(/^moved (up|down)/, (m) => `M${m.slice(1)} ${distance}`);
  return clip(`${sentence}${othersClause(next.movedIds.length)}`);
};

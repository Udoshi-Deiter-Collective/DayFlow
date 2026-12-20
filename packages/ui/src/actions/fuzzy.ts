/**
 * In-house subsequence matcher for the ⌘K palette (D-18). Zero dependencies, pure.
 *
 * A query matches when its characters appear in order (case-insensitive) in the text. The score
 * rewards matches at the start of the text (+4), at word starts (+3) and immediately after the
 * previous match (+2), and subtracts 0.1 per skipped character, so "tune" ranks "Tune board"
 * above "Open tune board" above "Fortunes".
 */

import type { ActionDescriptor } from './types.js';

const FIRST_CHAR_BONUS = 4;
const WORD_START_BONUS = 3;
const CONSECUTIVE_BONUS = 2;
const GAP_PENALTY = 0.1;

function isAlphanumeric(ch: string): boolean {
  return /[\p{L}\p{N}]/u.test(ch);
}

/** Word starts: index 0, after a non-alphanumeric, or a lower→upper camelCase transition. */
function wordStarts(text: string): readonly boolean[] {
  const chars = Array.from(text);
  return chars.map((ch, i) => {
    if (i === 0) return true;
    const prev = chars[i - 1] ?? '';
    if (!isAlphanumeric(prev)) return isAlphanumeric(ch);
    return prev !== prev.toUpperCase() && ch !== ch.toLowerCase() && ch === ch.toUpperCase();
  });
}

/** Greedy match from a fixed first position; returns null when the rest does not fit. */
function scoreFrom(
  query: readonly string[],
  text: readonly string[],
  starts: readonly boolean[],
  first: number,
): number | null {
  let score = 0;
  let prev = -1;
  let pos = first;
  for (const qc of query) {
    while (pos < text.length && text[pos] !== qc) pos += 1;
    if (pos >= text.length) return null;
    if (pos === 0) score += FIRST_CHAR_BONUS;
    if (starts[pos] === true) score += WORD_START_BONUS;
    if (pos === prev + 1 && prev >= 0) score += CONSECUTIVE_BONUS;
    score -= GAP_PENALTY * (pos - prev - 1);
    prev = pos;
    pos += 1;
  }
  return score;
}

/**
 * Score `query` against `text`. Returns null when `query` is not a subsequence of `text`; the
 * empty query scores 0. Every candidate position of the first character is tried and the best
 * greedy alignment wins, so a later word-start match beats an earlier mid-word one.
 */
export function fuzzyScore(query: string, text: string): number | null {
  // Lower-case per code point so `t` stays index-aligned with `wordStarts(text)` even where a
  // character's lower-case form is longer than one code point.
  const q = Array.from(query, (ch) => ch.toLowerCase());
  if (q.length === 0) return 0;
  const t = Array.from(text, (ch) => ch.toLowerCase());
  const starts = wordStarts(text);
  let best: number | null = null;
  for (let i = 0; i < t.length; i += 1) {
    if (t[i] !== q[0]) continue;
    const s = scoreFrom(q, t, starts, i);
    if (s === null) break;
    if (best === null || s > best) best = s;
  }
  return best;
}

function bestScore(query: string, action: ActionDescriptor): number | null {
  let best = fuzzyScore(query, action.label);
  for (const keyword of action.keywords ?? []) {
    const s = fuzzyScore(query, keyword);
    if (s !== null && (best === null || s > best)) best = s;
  }
  return best;
}

/**
 * Rank `actions` for a palette query: matches only, best score first, ties in registry order.
 * The empty (or whitespace) query returns the registry order unchanged. At most `limit` results.
 */
export const rankActions = <A extends ActionDescriptor>(
  query: string,
  actions: readonly A[],
  limit = 50,
): readonly A[] => {
  const trimmed = query.trim();
  if (trimmed.length === 0) return actions.slice(0, limit);
  const scored: { readonly action: A; readonly score: number; readonly index: number }[] = [];
  actions.forEach((action, index) => {
    const score = bestScore(trimmed, action);
    if (score !== null) scored.push({ action, score, index });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, limit)
    .map((entry) => entry.action);
};

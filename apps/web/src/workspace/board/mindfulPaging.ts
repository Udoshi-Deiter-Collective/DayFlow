/**
 * Mindful paging (D-20): long lists such as the calm shelf open a small batch at a time, and the
 * user asks for the next batch deliberately ("Show 3 more"). The anti-infinite-scroll posture made
 * concrete; it also bounds how many rows a long shelf renders at once (T-05-20-03).
 */

export const MINDFUL_BATCH = 5;

/** Whole pages, at least one: fractions, NaN and values below one read as the first page. */
const wholePages = (pages: number): number =>
  Number.isFinite(pages) && pages >= 1 ? Math.floor(pages) : 1;

/** The first `pages` batches of `items`; never more than the list holds. Pure, no mutation. */
export const pageSlice = <T>(items: readonly T[], pages: number): readonly T[] =>
  items.slice(0, wholePages(pages) * MINDFUL_BATCH);

/** How many items are still hidden after `pages` batches of a `total`-item list; never negative. */
export const remaining = (total: number, pages: number): number =>
  Math.max(0, total - wholePages(pages) * MINDFUL_BATCH);

/** "Show N more" for the next batch (at most one batch), or null when nothing remains. */
export const showMoreLabel = (left: number): string | null => {
  if (!Number.isFinite(left) || left <= 0) return null;
  return `Show ${Math.min(MINDFUL_BATCH, Math.floor(left))} more`;
};

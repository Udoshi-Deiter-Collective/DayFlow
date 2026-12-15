/**
 * The pure hash-match verdict (SIG-01, D-04). The inspector proves byte-identical rebuild by taking
 * the derived-table digest, rebuilding, and comparing — MATCH means the rebuild reproduced the exact
 * same bytes. This helper is the pure comparison; the hook (useStoreHost) obtains `before`/`after`
 * from the DB worker, and RebuildPanel renders the verdict badge from the result.
 *
 * Because `rebuildDerived` returns `rebuildDigest(db)` after rebuilding, two consecutive rebuilds of
 * the same signal set return equal digests iff the derivation is byte-deterministic — exactly the
 * SIG-01 guarantee. The inspector drives rebuild twice and compares the two returned digests; a
 * byte-identity regression surfaces here as MISMATCH to a human, not only as a failing unit test.
 */

/** The outcome of a drop-and-rebuild: both digests plus whether they matched. */
export interface RebuildVerdict {
  readonly before: string;
  readonly after: string;
  readonly match: boolean;
}

/** Compare a pre-rebuild digest to a post-rebuild digest. MATCH iff the two are byte-equal. */
export const rebuildVerdict = (before: string, after: string): RebuildVerdict => ({
  before,
  after,
  match: before === after,
});

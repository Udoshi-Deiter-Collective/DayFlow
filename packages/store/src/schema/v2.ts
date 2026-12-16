/**
 * Schema v2 — persist the envelope's `ttlSeconds` (WR-10, D-11).
 *
 * v1 collapsed `ttlSeconds` into the derived `expires_at` stamp, so a round-trip (and therefore the
 * D-11 replay-corpus export) silently nulled it: a Phase-6 replay of a corpus would have applied
 * different retention than the live run did. v2 adds the column so the FULL envelope survives
 * `signalToRow`/`rowToSignal`. Additive and forward-only — pre-v2 rows read back
 * `ttl_seconds IS NULL`, which is exactly what v1 stored semantically (no explicit provider TTL;
 * `expires_at` remains the derived GC stamp either way).
 */
export const V2_SQL = `
ALTER TABLE signal ADD COLUMN ttl_seconds INTEGER;
`;

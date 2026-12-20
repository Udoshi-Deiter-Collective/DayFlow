/**
 * The real browser clock and entropy. apps/web is allowed ambient time and randomness (the
 * determinism rule binds `core`, which takes both as injected ports, DF-014); this is the one place
 * the app defines them, shared by the inspector's store host and the live engine. A replay harness
 * passes a fixed clock and a seeded Rng instead.
 */

import type { Clock, Rng } from '@dayflow/core';

/** Real wall-clock time. */
export const browserClock: Clock = { now: () => Date.now() };

/** Crypto-backed entropy for ULIDs and jitter (real randomness, not a replay seed). */
export const browserRng: Rng = {
  next: () => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return (buf[0] ?? 0) / 0x1_0000_0000;
  },
};

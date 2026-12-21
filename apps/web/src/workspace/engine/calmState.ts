/**
 * The calm guarantees' per-profile state of a live engine port (05-23), kept beside the port in a
 * WeakMap rather than on `LiveBoardEnginePort`, so the port's interface is unchanged. Its own tiny
 * module so the board UI can read it without importing the (lazily loaded) live engine.
 */

import type { BoardEnginePort } from '../state/boardEnginePort';

export interface CalmState {
  /** True once narrated, and also while unknown (store booting, follower tab, unreadable flag). */
  firstReflowSeen(): boolean;
  markFirstReflowSeen(): void;
}

const calmStates = new WeakMap<BoardEnginePort, CalmState>();

export const registerCalmState = (port: BoardEnginePort, calm: CalmState): void => {
  calmStates.set(port, calm);
};

/** The first-reflow flag of a live port, or null for the stub. */
export const getCalmState = (port: BoardEnginePort): CalmState | null =>
  calmStates.get(port) ?? null;

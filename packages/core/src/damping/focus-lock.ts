/**
 * Focus lock (ENG-04 / ENGINE.md Stage 4 §1). No reflow commits while the user's attention is on the
 * board: the pointer is inside it, focus is within it, a scroll happened in the last 400 ms, the app
 * foregrounded under 1.5 s ago, a widget is expanded, or a text input is focused. Pending reflows
 * QUEUE (the orchestrator sets `EngineState.pendingReflow = true`) and apply on the next unlocked
 * tick. *Furniture does not move while someone is sitting on it* (anti-nausea safety, T-04-13).
 *
 * The boolean is computed by the Phase-5 UI from live DOM/visibility events; the engine's `tick`
 * receives the precomputed `focusLocked` boolean. This helper documents and derives it from the raw
 * flags and is unit-tested at the exact thresholds (399 vs 400 ms, 1499 vs 1500 ms). Pure, no clock.
 */

/** The raw attention indicators the Phase-5 UI samples each frame. Ages are in milliseconds. */
export interface FocusLockFlags {
  readonly pointerWithin: boolean;
  readonly focusWithin: boolean;
  readonly scrollAgeMs: number;
  readonly foregroundAgeMs: number;
  readonly widgetExpanded: boolean;
  readonly inputFocused: boolean;
}

/** The scroll-recency threshold: a scroll newer than this locks the board (ms). */
export const SCROLL_LOCK_MS = 400;

/** The foreground-recency threshold: a foreground newer than this locks the board (ms). */
export const FOREGROUND_LOCK_MS = 1500;

/**
 * True iff ANY attention indicator is active — reflow commits are suppressed while true (ENG-04).
 * The thresholds are written as inline literals (< 400 ms scroll, < 1500 ms foreground) so the exact
 * boundary is legible at the comparison site; `SCROLL_LOCK_MS` / `FOREGROUND_LOCK_MS` name the same
 * numbers for downstream consumers and the threshold tests.
 */
export const isFocusLocked = (flags: FocusLockFlags): boolean =>
  flags.pointerWithin ||
  flags.focusWithin ||
  flags.scrollAgeMs < 400 ||
  flags.foregroundAgeMs < 1500 ||
  flags.widgetExpanded ||
  flags.inputFocused;

/**
 * Chronotype open-hour detector (TUNE-02, plan §6.1 #3). Loop 1 watches when the user manually
 * switches presets and, if the same preset recurs at a consistent hour-of-day, proposes scheduling
 * that window automatically: *"You switched to Focus around 09:00 four times this week. Schedule this
 * window automatically?"*
 *
 * The rule (plan §6.1 #3): bucket preset switches into three windows —
 *   morning 00:00–11:59, midday 12:00–17:59, evening 18:00–23:59 —
 * and emit a `ChronotypeWindow` proposal only when the SAME (presetId, window) pair recurs `≥ 4`
 * times inside a `≤ 7`-day span. Fewer than 4 consistent switches, a span wider than 7 days, or a
 * mix of presets/windows below the threshold → `null` (no proposal).
 *
 * Determinism (ENG-06): a pure function of the switch history; no ambient clock. A proposal is a
 * suggestion for the Phase-6 Tuning Proposal gate to accept — this module never mutates a profile.
 */

import type { ChronotypeWindow, TuningPresetId } from './types.js';

/** The minimum count of consistent switches within the span that triggers a proposal. */
const MIN_CONSISTENT_SWITCHES = 4;

/** The span (in day indices) within which the switches must cluster. */
const MAX_SPAN_DAYS = 7;

/** One observed manual preset switch at a local hour on a given day. */
export interface PresetSwitch {
  readonly presetId: TuningPresetId;
  readonly localHour: number; // 0..23 in the user's IANA timezone
  readonly dayIndex: number; // 0-based day within the detection window
}

type WindowBucket = 'morning' | 'midday' | 'evening';

const WINDOW_BOUNDS: Readonly<
  Record<WindowBucket, { readonly start: number; readonly end: number }>
> = {
  morning: { start: 0, end: 11 },
  midday: { start: 12, end: 17 },
  evening: { start: 18, end: 23 },
};

/** Bucket a local hour into its window of day. */
const bucketForHour = (localHour: number): WindowBucket => {
  if (localHour <= 11) {
    return 'morning';
  }
  if (localHour <= 17) {
    return 'midday';
  }
  return 'evening';
};

/** Label a (preset, window) proposal for the Why overlay / Tuning ledger. */
const labelFor = (presetId: TuningPresetId, bucket: WindowBucket): string =>
  `${presetId} in the ${bucket}`;

/** A stable id for the proposed window so the ledger/diff is deterministic. */
const idFor = (presetId: TuningPresetId, bucket: WindowBucket): string =>
  `chrono-${presetId}-${bucket}`;

/**
 * Detect a recurring chronotype window. Groups the switches by (presetId, window bucket); for each
 * group with `≥ 4` members, checks whether at least 4 of them fall inside a `≤ 7`-day span (by
 * scanning the sorted dayIndexes with a sliding window). The FIRST qualifying group in a deterministic
 * order (presetId, then window order morning→midday→evening) yields the proposal; otherwise `null`.
 *
 * `windowDays` is accepted for API symmetry with the 14-day collection horizon (plan §6.1 #3) but the
 * clustering gate is the 7-day span inside it; it does not change the result for the supported cases.
 */
export const detectChronotype = (
  switches: readonly PresetSwitch[],
  _windowDays: number,
): ChronotypeWindow | null => {
  // Group dayIndexes by (presetId, bucket).
  const groups = new Map<
    string,
    { presetId: TuningPresetId; bucket: WindowBucket; days: number[] }
  >();
  for (const s of switches) {
    const bucket = bucketForHour(s.localHour);
    const key = `${s.presetId}|${bucket}`;
    const existing = groups.get(key);
    if (existing) {
      existing.days.push(s.dayIndex);
    } else {
      groups.set(key, { presetId: s.presetId, bucket, days: [s.dayIndex] });
    }
  }

  // Deterministic scan order: presetId ascending, then window order.
  const windowOrder: readonly WindowBucket[] = ['morning', 'midday', 'evening'];
  const ordered = [...groups.values()].sort((a, b) => {
    const byPreset = a.presetId.localeCompare(b.presetId);
    if (byPreset !== 0) {
      return byPreset;
    }
    return windowOrder.indexOf(a.bucket) - windowOrder.indexOf(b.bucket);
  });

  for (const group of ordered) {
    if (group.days.length < MIN_CONSISTENT_SWITCHES) {
      continue;
    }
    const sortedDays = [...group.days].sort((a, b) => a - b);
    // Sliding window: is there a run of >= MIN consistent switches inside a <= 7-day span?
    for (let i = 0; i + MIN_CONSISTENT_SWITCHES - 1 < sortedDays.length; i++) {
      const first = sortedDays[i];
      const last = sortedDays[i + MIN_CONSISTENT_SWITCHES - 1];
      if (first !== undefined && last !== undefined && last - first <= MAX_SPAN_DAYS) {
        const bounds = WINDOW_BOUNDS[group.bucket];
        return {
          id: idFor(group.presetId, group.bucket),
          label: labelFor(group.presetId, group.bucket),
          startHourLocal: bounds.start,
          endHourLocal: bounds.end,
          presetId: group.presetId,
        };
      }
    }
  }

  return null;
};

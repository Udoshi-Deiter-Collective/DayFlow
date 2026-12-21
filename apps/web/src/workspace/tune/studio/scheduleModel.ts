/**
 * Chronotype schedule rules for the Tuning Studio (TUNE-03). A window is `[start, end)` in local
 * hours, so 07:00–09:00 covers 07 and 08, and a window whose end is before its start runs past
 * midnight (22:00–01:00 covers 22, 23 and 00).
 *
 * T-05-26-01: every window is validated before it reaches the profile: whole hours in 0..23, start
 * and end different, a label of 1..40 characters and a known preset. Overlapping windows are
 * reported, and the editor refuses to save while any remain. Pure and immutable: every edit returns
 * a new array; ids come from an injected generator.
 */

import type { ChronotypeWindow, TuningPresetId } from '@dayflow/core';

export const MAX_LABEL_CHARS = 40;
/** Mirrors the core tuning store's stored-window cap. */
export const MAX_WINDOWS = 24;

const PRESETS: ReadonlySet<string> = new Set<TuningPresetId>([
  'orient',
  'focus',
  'markets',
  'culture',
  'essential',
  'custom',
]);

export type WindowField = 'label' | 'start' | 'end' | 'preset' | 'overlap';

export interface WindowIssue {
  readonly field: WindowField;
  readonly message: string;
}

const isHour = (x: number): boolean => Number.isInteger(x) && x >= 0 && x <= 23;

const hh = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** Every problem with one window, in field order; empty when it is valid. */
export const validateWindow = (w: ChronotypeWindow): readonly WindowIssue[] => {
  const issues: WindowIssue[] = [];
  const label = w.label.trim();
  if (label.length === 0) {
    issues.push({ field: 'label', message: 'Give this window a name' });
  } else if (w.label.length > MAX_LABEL_CHARS) {
    issues.push({
      field: 'label',
      message: `Keep the name to ${MAX_LABEL_CHARS} characters or fewer`,
    });
  }
  if (!isHour(w.startHourLocal)) {
    issues.push({ field: 'start', message: 'Choose a start hour from 00:00 to 23:00' });
  }
  if (!isHour(w.endHourLocal)) {
    issues.push({ field: 'end', message: 'Choose an end hour from 00:00 to 23:00' });
  } else if (isHour(w.startHourLocal) && w.startHourLocal === w.endHourLocal) {
    issues.push({
      field: 'end',
      message: 'The window must end at a different hour than it starts',
    });
  }
  if (!PRESETS.has(w.presetId)) {
    issues.push({ field: 'preset', message: 'Choose a preset for this window' });
  }
  return issues;
};

/** The local hours a valid window covers, in order from its start. */
export const hoursOf = (w: ChronotypeWindow): readonly number[] => {
  const span = (w.endHourLocal - w.startHourLocal + 24) % 24;
  return Array.from({ length: span }, (_, i) => (w.startHourLocal + i) % 24);
};

/** Every pair of windows that share an hour, as `[earlier id, later id]` in list order. */
export const findOverlaps = (
  windows: readonly ChronotypeWindow[],
): readonly (readonly [string, string])[] => {
  const covered = windows.map((w) => new Set(hoursOf(w)));
  const pairs: (readonly [string, string])[] = [];
  windows.forEach((a, i) => {
    windows.slice(i + 1).forEach((b, offset) => {
      const theirs = covered[i + 1 + offset];
      if (theirs !== undefined && hoursOf(a).some((h) => theirs.has(h))) pairs.push([a.id, b.id]);
    });
  });
  return pairs;
};

/**
 * Issues by window id for a whole schedule: each window's own problems, then an overlap issue on
 * both windows of every overlapping pair (only valid windows are compared). Empty when it can save.
 */
export const validateSchedule = (
  windows: readonly ChronotypeWindow[],
): ReadonlyMap<string, readonly WindowIssue[]> => {
  const result = new Map<string, WindowIssue[]>();
  const add = (id: string, issue: WindowIssue): void => {
    result.set(id, [...(result.get(id) ?? []), issue]);
  };
  const valid: ChronotypeWindow[] = [];
  for (const w of windows) {
    const issues = validateWindow(w);
    for (const issue of issues) add(w.id, issue);
    if (issues.length === 0) valid.push(w);
  }
  const byId = new Map(valid.map((w) => [w.id, w]));
  const describe = (w: ChronotypeWindow | undefined): string =>
    w === undefined
      ? 'another window'
      : `${w.label} (${hh(w.startHourLocal)}–${hh(w.endHourLocal)})`;
  for (const [a, b] of findOverlaps(valid)) {
    add(a, { field: 'overlap', message: `Overlaps ${describe(byId.get(b))}` });
    add(b, { field: 'overlap', message: `Overlaps ${describe(byId.get(a))}` });
  }
  return result;
};

/** A new list with `draft` appended under a fresh id; the same list when the schedule is full. */
export const addWindow = (
  windows: readonly ChronotypeWindow[],
  draft: Omit<ChronotypeWindow, 'id'>,
  newId: () => string,
): readonly ChronotypeWindow[] =>
  windows.length >= MAX_WINDOWS
    ? windows
    : [
        ...windows,
        {
          id: newId(),
          label: draft.label,
          startHourLocal: draft.startHourLocal,
          endHourLocal: draft.endHourLocal,
          presetId: draft.presetId,
        },
      ];

/** A new list without the window `id`. */
export const removeWindow = (
  windows: readonly ChronotypeWindow[],
  id: string,
): readonly ChronotypeWindow[] => windows.filter((w) => w.id !== id);

/** A new list with `patch` applied to the window `id`; other windows keep their identity. */
export const updateWindow = (
  windows: readonly ChronotypeWindow[],
  id: string,
  patch: Partial<Omit<ChronotypeWindow, 'id'>>,
): readonly ChronotypeWindow[] => windows.map((w) => (w.id === id ? { ...w, ...patch } : w));

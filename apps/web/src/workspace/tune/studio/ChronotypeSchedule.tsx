import type { ChronotypeWindow, TuningPresetId } from '@dayflow/core';
import { type JSX, useEffect, useId, useRef, useState } from 'react';
import { useBoard } from '../../state/boardStore';
import { showToast } from '../../ui/Toast';
import {
  addWindow,
  hoursOf,
  MAX_WINDOWS,
  removeWindow,
  updateWindow,
  validateSchedule,
  type WindowField,
  type WindowIssue,
} from './scheduleModel';

export const SCHEDULE_REASON = 'Updated your daily schedule';

const HOURS: readonly number[] = Array.from({ length: 24 }, (_, h) => h);
const hh = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

const PRESET_OPTIONS: readonly (readonly [TuningPresetId, string])[] = [
  ['orient', 'Orient'],
  ['focus', 'Focus'],
  ['essential', 'Essential only'],
  ['markets', 'Markets'],
  ['culture', 'Discovery'],
];

let seq = 0;
/** Window ids are device-local labels for the ledger diff; not secrets, never shared in a code. */
const newWindowId = (): string => {
  seq += 1;
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `win-${rand}-${seq}`;
};

/** The first one-hour slot from 09:00 onwards that no window covers yet. */
const freeHour = (windows: readonly ChronotypeWindow[]): number => {
  const taken = new Set(windows.flatMap((w) => hoursOf(w)));
  return HOURS.map((i) => (9 + i) % 24).find((h) => !taken.has(h)) ?? 9;
};

const sameSchedule = (a: readonly ChronotypeWindow[], b: readonly ChronotypeWindow[]): boolean =>
  a.length === b.length &&
  a.every((w, i) => {
    const o = b[i];
    return (
      o !== undefined &&
      o.id === w.id &&
      o.label === w.label &&
      o.startHourLocal === w.startHourLocal &&
      o.endHourLocal === w.endHourLocal &&
      o.presetId === w.presetId
    );
  });

const issueFor = (
  issues: readonly WindowIssue[] | undefined,
  fields: readonly WindowField[],
): boolean => (issues ?? []).some((i) => fields.includes(i.field));

/**
 * Chronotype schedule editor (TUNE-03): named windows of the day, each with the preset it applies.
 * Edits are a local draft; Save validates the whole schedule (T-05-26-01: hours 0..23, start and
 * end different, a 1..40-character name, no overlaps) and writes it in one ledgered change.
 * Problems show inline beside the window, tied to its fields with `aria-describedby`.
 */
export function ChronotypeSchedule(): JSX.Element {
  const { coreTuning, coreTuningStore } = useBoard();
  const saved = coreTuning.schedule;
  const [draft, setDraft] = useState<readonly ChronotypeWindow[]>(saved);
  const [notice, setNotice] = useState<string | null>(null);
  const base = useId();
  const listRef = useRef<HTMLOListElement>(null);

  // A change from elsewhere (an undo in History, a reload) replaces the draft.
  useEffect(() => {
    setDraft(saved);
  }, [saved]);

  const issues = validateSchedule(draft);
  const dirty = !sameSchedule(draft, saved);

  const edit = (next: readonly ChronotypeWindow[]): void => {
    setNotice(null);
    setDraft(next);
  };

  const add = (): void => {
    const start = freeHour(draft);
    edit(
      addWindow(
        draft,
        {
          label: `Window ${draft.length + 1}`,
          startHourLocal: start,
          endHourLocal: (start + 1) % 24,
          presetId: 'focus',
        },
        newWindowId,
      ),
    );
  };

  const save = (): void => {
    if (issues.size > 0) {
      setNotice('Fix the highlighted windows before saving');
      const first = listRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
      first?.focus();
      return;
    }
    const schedule = draft.map((w) => ({ ...w, label: w.label.trim() }));
    const changed = coreTuningStore.update((p) => ({ ...p, schedule }), SCHEDULE_REASON);
    setNotice(changed ? 'Schedule saved' : 'No changes to save');
    if (changed) showToast('Daily schedule saved');
  };

  return (
    <div className="df-tune-schedule" data-tune-schedule={saved.length}>
      <p className="df-tune-card__body">
        Name parts of your day and the preset each one uses. Windows run from their start hour up to
        their end hour.
      </p>
      {draft.length === 0 ? <p className="df-bento-muted">No windows yet.</p> : null}
      <ol className="df-tune-schedule__list" ref={listRef}>
        {draft.map((w, index) => {
          const mine = issues.get(w.id);
          const errorId = `${base}-err-${w.id}`;
          const described = mine === undefined ? undefined : errorId;
          const invalid = (fields: readonly WindowField[]): boolean =>
            issueFor(mine, [...fields, 'overlap']);
          const n = index + 1;
          return (
            <li key={w.id} className="df-tune-schedule__row" data-schedule-window={w.id}>
              <input
                type="text"
                className="df-ws-search-input df-tune-schedule__label"
                aria-label={`Window ${n} name`}
                value={w.label}
                aria-invalid={issueFor(mine, ['label'])}
                aria-describedby={described}
                onChange={(e) => edit(updateWindow(draft, w.id, { label: e.target.value }))}
              />
              <select
                className="df-select"
                aria-label={`Window ${n} starts`}
                value={w.startHourLocal}
                aria-invalid={invalid(['start'])}
                aria-describedby={described}
                onChange={(e) =>
                  edit(updateWindow(draft, w.id, { startHourLocal: Number(e.target.value) }))
                }
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hh(h)}
                  </option>
                ))}
              </select>
              <select
                className="df-select"
                aria-label={`Window ${n} ends`}
                value={w.endHourLocal}
                aria-invalid={invalid(['end'])}
                aria-describedby={described}
                onChange={(e) =>
                  edit(updateWindow(draft, w.id, { endHourLocal: Number(e.target.value) }))
                }
              >
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {hh(h)}
                  </option>
                ))}
              </select>
              <select
                className="df-select"
                aria-label={`Window ${n} preset`}
                value={w.presetId}
                aria-invalid={issueFor(mine, ['preset'])}
                aria-describedby={described}
                onChange={(e) =>
                  edit(updateWindow(draft, w.id, { presetId: e.target.value as TuningPresetId }))
                }
              >
                {PRESET_OPTIONS.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="df-bento-pill-btn"
                aria-label={`Remove window ${n}`}
                onClick={() => edit(removeWindow(draft, w.id))}
              >
                Remove
              </button>
              {mine !== undefined ? (
                <ul id={errorId} className="df-tune-schedule__issues">
                  {mine.map((issue) => (
                    <li key={`${issue.field}:${issue.message}`}>{issue.message}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
      <div className="df-tune-pills">
        <button
          type="button"
          className="df-bento-pill-btn"
          onClick={add}
          disabled={draft.length >= MAX_WINDOWS}
        >
          Add a window
        </button>
        <button type="button" className="df-bento-cta" onClick={save}>
          Save schedule
        </button>
        {dirty ? <span className="df-bento-muted">Unsaved changes</span> : null}
      </div>
      <p className="df-tune-card__body" role="status">
        {notice ?? ''}
      </p>
    </div>
  );
}

/**
 * "People waiting on you" (DF-167): the board's view of the messages. The only input is a
 * `MessengerState`, which by its schema holds counts and a time, so no name or text can reach the
 * board, its history or its Why. The history is this device's own and holds numbers only.
 */

import { type MessengerState, parseMessengerState } from '@dayflow/core';
import type { AnyFormInput } from '@dayflow/forms';
import type { PromotedHubSignal } from '../../hub/hubSalience';

export const WAITING_ID = 'hub-messenger-waiting';
export const WAITING_NAME = 'People waiting on you';

const HOUR_MS = 3_600_000;
const HISTORY_MS = 28 * 24 * HOUR_MS;
/** ENGINE.md: fewer observations in the segment make a comparator provisional. */
const MIN_SAMPLES = 7;

export interface Sample {
  /** Hours since the epoch. */
  readonly h: number;
  readonly n: number;
}

export function stateOf(
  chats: readonly { readonly isWaitingForMe: boolean; readonly waitingSince?: number }[],
  missedCalls: number,
  now: number,
): MessengerState | null {
  const waits = chats.filter((c) => c.isWaitingForMe).map((c) => c.waitingSince ?? now);
  return parseMessengerState({
    waiting: waits.length,
    oldestWaitSince: waits.length === 0 ? null : Math.max(0, Math.min(...waits)),
    missedCalls,
  });
}

/** One sample for each hour, the newest value of it, for four weeks. */
export function record(
  history: readonly Sample[],
  waiting: number,
  now: number,
): readonly Sample[] {
  const h = Math.floor(now / HOUR_MS);
  const oldest = Math.floor((now - HISTORY_MS) / HOUR_MS);
  return [...history.filter((s) => s.h !== h && s.h >= oldest), { h, n: waiting }];
}

export interface Usual {
  readonly median: number;
  readonly provisional: boolean;
}

/** What is usual for this person at this hour of the day, from earlier days. Null: nothing yet. */
export function usualAt(history: readonly Sample[], now: number): Usual | null {
  const h = Math.floor(now / HOUR_MS);
  const hourOfDay = new Date(now).getHours();
  const values = history
    .filter((s) => s.h < h && new Date(s.h * HOUR_MS).getHours() === hourOfDay)
    .map((s) => s.n)
    .sort((a, b) => a - b);
  if (values.length === 0) return null;
  const mid = Math.floor(values.length / 2);
  const median =
    values.length % 2 === 1
      ? (values[mid] ?? 0)
      : ((values[mid - 1] ?? 0) + (values[mid] ?? 0)) / 2;
  return { median, provisional: values.length < MIN_SAMPLES };
}

export function ageText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h` : `${Math.floor(hours / 24)} d`;
}

const people = (n: number): string => (n === 1 ? '1 person' : `${n} people`);

function formsOf(
  state: MessengerState,
  usual: Usual | null,
  history: readonly Sample[],
  now: number,
): readonly AnyFormInput[] {
  // Without an earlier day at this hour there is nothing to compare with, so no number tile: a
  // made-up comparator would pose as a baseline.
  const tiles: readonly AnyFormInput[] =
    usual === null
      ? []
      : [
          {
            form: 'stat-tile',
            label: 'People waiting on you',
            value: state.waiting,
            unit: 'count',
            comparator: {
              kind: 'priorPeriod',
              value: usual.median,
              period: usual.provisional
                ? 'usual at this hour, still learning'
                : 'your usual at this hour',
            },
            sparkline: history.slice(-24).map((s) => s.n),
          },
        ];
  const rows: { readonly status: 'warning'; readonly label: string; readonly value: string }[] = [];
  const add = (label: string, value: string): void => {
    rows.push({ status: 'warning', label, value });
  };
  if (usual === null) add('People waiting', String(state.waiting));
  if (state.oldestWaitSince !== null) add('Longest wait', ageText(now - state.oldestWaitSince));
  if (state.missedCalls > 0) add('Missed calls', String(state.missedCalls));
  return rows.length === 0 ? tiles : [...tiles, { form: 'status-list', rows }];
}

export function whyText(state: MessengerState, usual: Usual | null, now: number): string {
  const wait =
    state.oldestWaitSince === null
      ? ''
      : `, the longest for ${ageText(now - state.oldestWaitSince)}`;
  const base =
    usual === null || usual.provisional
      ? 'DayFlow is still learning what is usual for you.'
      : `Your usual at this hour is ${usual.median}.`;
  const calls = state.missedCalls === 0 ? '' : ` Missed calls: ${state.missedCalls}.`;
  return `${people(state.waiting)} waiting for your answer${wait}.${calls} ${base} Counted on this device from who wrote last and when. What anyone wrote is not used.`;
}

/** Nothing when nobody waits: quiet means quiet. */
export function waitingSignal(
  state: MessengerState,
  history: readonly Sample[],
  now: number,
): PromotedHubSignal | null {
  if (state.waiting === 0 && state.missedCalls === 0) return null;
  const usual = usualAt(history, now);
  // Above the usual by evidence, not by a first day's guess (PRD §7.6).
  const urgent = usual !== null && !usual.provisional && state.waiting > usual.median;
  const why = whyText(state, usual, now);
  return {
    id: WAITING_ID,
    name: WAITING_NAME,
    kind: 'Messages',
    source: 'DayFlow Messenger, on this device',
    mode: 'Daily brief',
    urgent,
    updateCount: state.waiting + state.missedCalls,
    latestAt: state.oldestWaitSince ?? now,
    whyHint: why,
    headline: state.waiting === 0 ? 'You missed a call' : `${people(state.waiting)} waiting on you`,
    dek: why,
    age: state.oldestWaitSince === null ? 'now' : ageText(now - state.oldestWaitSince),
    forms: formsOf(state, usual, history, now),
  };
}

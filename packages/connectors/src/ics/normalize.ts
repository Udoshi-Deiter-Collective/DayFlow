/**
 * ICS / iCalendar normalizer → Signal[] (CONN-01, CONN-02).
 *
 * Pure `payload → Signal[]`. The host hands the already-fetched VCALENDAR bytes; the normalizer
 * parses them with `ical.js` (Mozilla's reference implementation — RRULE expansion is the genuinely
 * hard part and must not be hand-rolled, 02-RESEARCH). Each VEVENT → an `interval` signal
 * (startsAt → endsAt) with `observedAt` = the event start (the fact's true time).
 *
 * DoS mitigation (T-02-13, SECURITY.md malformed-ICS): recurring events are expanded ONLY within a
 * bounded 90-day forward window from `ctx.nowMs`, AND a hard per-event occurrence cap
 * (`MAX_OCCURRENCES`), AND a hard per-event iterator-step cap (`MAX_ITERATIONS`) that counts EVERY
 * `iterator.next()` call — including occurrences skipped because they fall before the window. The
 * step cap is what bounds the iteration-bomb case: a hostile `DTSTART:19700101T000000Z` +
 * `RRULE:FREQ=MINUTELY` would otherwise force millions of pre-window iterator steps before either
 * of the other two caps could fire (the occurrence cap counts only EMITTED signals, and the
 * window-end break never trips while occurrences are still before the window). The iterator is
 * stopped at the first of the three caps, so CPU and memory stay bounded on the main thread.
 *
 * `upstreamId` = event UID (plus the occurrence recurrence-id for expanded instances) — stable and
 * idempotent. EXDATE exclusions are honored by ical.js's own iterator. Malformed ICS, an empty
 * calendar, or a rate-limited (`{ error }`) body all yield `[]` — never a throw.
 */

import type { Signal } from '@widgethub/core';
import { STREAM_KEYS } from '@widgethub/core';
import ICAL from 'ical.js';
import { buildSignal } from '../signal-builder.js';
import type { NormalizeCtx, Normalizer } from '../types.js';
import { ICS_MANIFEST } from './manifest.js';

const CONNECTOR = ICS_MANIFEST.connector;
const VERSION = ICS_MANIFEST.connectorVersion;

/** DoS cap #1: recurring events are expanded only this far forward from `ctx.nowMs`. */
const FORWARD_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
/** DoS cap #2: a hard per-event occurrence ceiling, whichever is hit first. */
const MAX_OCCURRENCES = 500;
/**
 * DoS cap #3 (CR-01, T-02-13): a hard per-event iterator-step ceiling counting EVERY
 * `iterator.next()` call, including pre-window occurrences that are skipped without being emitted.
 * This is what bounds a past-dated iteration bomb (e.g. `DTSTART:19700101` + `FREQ=MINUTELY`):
 * without it the iterator must step through every occurrence from DTSTART to the window start —
 * millions of `ICAL.Time` allocations — before either of the other caps can trip. 5000 steps is
 * ample for legitimate calendars (a daily rule reaches a 90-day window from >13 years back).
 */
const MAX_ITERATIONS = 5000;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Resolve the raw VCALENDAR string from a bare string, a `{ body }` envelope, or an error body. */
const bodyOf = (payload: unknown): string | null => {
  if (typeof payload === 'string') return payload;
  if (isRecord(payload)) {
    if (payload['error'] === true) return null;
    const body = payload['body'];
    if (typeof body === 'string') return body;
  }
  return null;
};

export const normalizeIcs: Normalizer = (payload: unknown, ctx: NormalizeCtx): Signal[] => {
  const body = bodyOf(payload);
  if (body === null || body.trim().length === 0) {
    return [];
  }

  let vevents: ICAL.Component[];
  try {
    const comp = new ICAL.Component(ICAL.parse(body));
    vevents = comp.getAllSubcomponents('vevent');
  } catch {
    // Malformed ICS → no signals, never a throw.
    return [];
  }

  const out: Signal[] = [];
  const windowEndMs = ctx.nowMs + FORWARD_WINDOW_MS;
  for (const vevent of vevents) {
    try {
      collectEvent(vevent, ctx, windowEndMs, out);
    } catch {
      // A single degenerate event must not sink the rest of the calendar.
    }
  }
  return out;
};

const collectEvent = (
  vevent: ICAL.Component,
  ctx: NormalizeCtx,
  windowEndMs: number,
  out: Signal[],
): void => {
  const event = new ICAL.Event(vevent);
  const uid = event.uid || ctx.contentHash(['ics.noUid', vevent.toString()]);

  if (!event.isRecurring()) {
    const startMs = event.startDate.toJSDate().getTime();
    const endMs = event.endDate.toJSDate().getTime();
    out.push(buildEventSignal(uid, startMs, endMs, event.summary, null, ctx));
    return;
  }

  // Recurring: expand within [now-90d, now+90d], hard-capped at MAX_OCCURRENCES emitted
  // occurrences AND MAX_ITERATIONS total iterator steps (the step cap counts skipped pre-window
  // occurrences too — the iteration-bomb bound, CR-01/T-02-13).
  const iterator = event.iterator();
  let occurrences = 0;
  let steps = 0;
  // ical.js's next() returns an ICAL.Time or null when the series is exhausted.
  let next = iterator.next();
  while (next && occurrences < MAX_OCCURRENCES && ++steps <= MAX_ITERATIONS) {
    const occStartMs = next.toJSDate().getTime();
    // Past occurrences before the window are skipped; once we pass the window end, stop — a
    // hostile unbounded RRULE can never run past this bound (T-02-13).
    if (occStartMs > windowEndMs) {
      break;
    }
    if (occStartMs >= ctx.nowMs - FORWARD_WINDOW_MS) {
      const details = event.getOccurrenceDetails(next);
      const startMs = details.startDate.toJSDate().getTime();
      const endMs = details.endDate.toJSDate().getTime();
      const recurrenceId = details.recurrenceId.toJSDate().toISOString();
      out.push(buildEventSignal(uid, startMs, endMs, event.summary, recurrenceId, ctx));
      occurrences++;
    }
    next = iterator.next();
  }
};

const buildEventSignal = (
  uid: string,
  startMs: number,
  endMs: number,
  summary: string,
  recurrenceId: string | null,
  ctx: NormalizeCtx,
): Signal => {
  const upstreamId = recurrenceId ? `${uid}#${recurrenceId}` : uid;
  return buildSignal(
    {
      streamKey: STREAM_KEYS.calendarEvents,
      observedAtMs: startMs,
      value: {
        kind: 'interval',
        startsAt: new Date(startMs).toISOString(),
        endsAt: new Date(endMs).toISOString(),
      },
      unit: null,
      dimensions: summary ? { summary } : {},
      upstreamId,
      confidence: 1,
      ttlSeconds: ICS_MANIFEST.ttlSeconds,
      connector: CONNECTOR,
      connectorVersion: VERSION,
    },
    ctx,
  );
};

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
 * (`MAX_OCCURRENCES`). A hostile unbounded recurrence (`RRULE:FREQ=MINUTELY` with no COUNT/UNTIL)
 * therefore cannot explode memory or CPU — the iterator is stopped at the first of the two caps.
 *
 * `upstreamId` = event UID (plus the occurrence recurrence-id for expanded instances) — stable and
 * idempotent. EXDATE exclusions are honored by ical.js's own iterator. Malformed ICS, an empty
 * calendar, or a rate-limited (`{ error }`) body all yield `[]` — never a throw.
 */

import type { Signal } from '@widgethub/core';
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

  // Recurring: expand within [now, now+90d], hard-capped at MAX_OCCURRENCES.
  const iterator = event.iterator();
  let occurrences = 0;
  // ical.js's next() returns an ICAL.Time or null when the series is exhausted.
  let next = iterator.next();
  while (next && occurrences < MAX_OCCURRENCES) {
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
      streamKey: 'calendar.events',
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

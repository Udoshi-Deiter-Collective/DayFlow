/**
 * nager.date public-holidays normalizer → Signal[] (CONN-01, CONN-02; D-13 day-0 holiday default).
 *
 * D-13: nager.date JSON is the day-0 holiday default because NO public-holiday ICS endpoint is
 * browser-CORS-readable (verified 2026-12-15, perishable). The ICS connector ships for user-supplied
 * calendar URLs, not this default.
 *
 * Pure `payload → Signal[]`. The payload is the already-fetched nager.date array:
 * `[{ date, localName, name, countryCode, fixed, global, types, ... }]`. Each holiday → a `bool`
 * signal "holiday on this date" with `observedAt` = the holiday date at 00:00 UTC (the fact's true
 * time, not fetch time) and dimensions { country, name }. `upstreamId` = contentHash([countryCode,
 * date, name]) (stable, deterministic). An empty array, a non-array, or a rate-limited (`{ error }`)
 * body all yield `[]` — never a throw.
 */

import type { Signal } from '@widgethub/core';
import { STREAM_KEYS } from '@widgethub/core';
import { buildSignal, parseIsoMs } from '../signal-builder.js';
import type { NormalizeCtx, Normalizer } from '../types.js';
import { HOLIDAYS_MANIFEST } from './manifest.js';

const CONNECTOR = HOLIDAYS_MANIFEST.connector;
const VERSION = HOLIDAYS_MANIFEST.connectorVersion;

/** Defence-in-depth cap: a year of holidays for one country is well under this. */
const MAX_HOLIDAYS = 1000;

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Resolve the holiday array from the payload (a bare array, or an error body → null). */
const holidaysOf = (payload: unknown): unknown[] | null => {
  if (Array.isArray(payload)) return payload;
  if (isRecord(payload) && payload['error'] === true) return null;
  return null;
};

export const normalizeHolidays: Normalizer = (payload: unknown, ctx: NormalizeCtx): Signal[] => {
  const holidays = holidaysOf(payload);
  if (holidays === null) {
    return [];
  }

  const out: Signal[] = [];
  for (const h of holidays.slice(0, MAX_HOLIDAYS)) {
    if (!isRecord(h)) {
      continue;
    }
    const dateStr = typeof h['date'] === 'string' ? h['date'] : '';
    // nager.date `date` is `YYYY-MM-DD`; anchor at 00:00 UTC so it is timezone-stable.
    const observedAtMs = parseIsoMs(`${dateStr}T00:00:00Z`);
    if (observedAtMs === null) {
      continue;
    }
    const countryCode = typeof h['countryCode'] === 'string' ? h['countryCode'] : '';
    const name = typeof h['name'] === 'string' ? h['name'] : '';
    const localName = typeof h['localName'] === 'string' ? h['localName'] : name;

    out.push(
      buildSignal(
        {
          streamKey: STREAM_KEYS.calendarHoliday,
          observedAtMs,
          value: { kind: 'bool', v: true },
          unit: null,
          dimensions: { country: countryCode, name, localName },
          upstreamId: ctx.contentHash([STREAM_KEYS.calendarHoliday, countryCode, dateStr, name]),
          confidence: 1,
          ttlSeconds: HOLIDAYS_MANIFEST.ttlSeconds,
          connector: CONNECTOR,
          connectorVersion: VERSION,
        },
        ctx,
      ),
    );
  }
  return out;
};

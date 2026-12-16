import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { certifyConnector } from '../certification.js';
import { FIXTURE_NAMES, loadFixtureJson, makeCtx, TEST_NOW_MS } from '../harness.test-util.js';
import { ICS_MANIFEST } from './manifest.js';
import { normalizeIcs } from './normalize.js';

const FIXTURES = fileURLToPath(new URL('./__fixtures__', import.meta.url));

describe('ics — six-fixture failure matrix', () => {
  for (const name of FIXTURE_NAMES) {
    it(`does not throw on the ${name} fixture`, () => {
      const payload = loadFixtureJson(FIXTURES, name);
      expect(() => normalizeIcs(payload, makeCtx())).not.toThrow();
      expect(Array.isArray(normalizeIcs(payload, makeCtx()))).toBe(true);
    });
  }

  it('empty calendar, malformed ICS, and rate-limited body yield zero signals', () => {
    for (const name of ['empty', 'malformed', 'rate-limited'] as const) {
      expect(normalizeIcs(loadFixtureJson(FIXTURES, name), makeCtx())).toHaveLength(0);
    }
  });
});

describe('ics — VEVENT → interval signals', () => {
  const ok = (): ReturnType<typeof normalizeIcs> =>
    normalizeIcs(loadFixtureJson(FIXTURES, 'ok'), makeCtx());

  it('emits interval signals with startsAt < endsAt', () => {
    const signals = ok();
    expect(signals.length).toBeGreaterThan(0);
    for (const s of signals) {
      expect(s.streamKey).toBe('calendar.events');
      expect(s.value.kind).toBe('interval');
      if (s.value.kind === 'interval') {
        expect(Date.parse(s.value.startsAt)).toBeLessThan(Date.parse(s.value.endsAt));
      }
    }
  });

  it('observedAt is the event start time', () => {
    const solo = ok().find((s) => s.provenance.upstreamId === 'solo-20261216@widgethub.test');
    expect(solo?.observedAt).toBe(new Date(Date.UTC(2026, 11, 16, 15, 0, 0)).toISOString());
  });

  it('a recurring event uses UID + recurrence-id as a stable upstream_id', () => {
    const recurring = ok().filter((s) => (s.provenance.upstreamId ?? '').startsWith('standup@'));
    expect(recurring.length).toBeGreaterThan(0);
    for (const s of recurring) {
      expect(s.provenance.upstreamId).toMatch(/^standup@widgethub\.test#/);
    }
  });

  it('upstream_id is stable across two runs on the same payload (idempotent)', () => {
    const a = ok();
    const b = normalizeIcs(loadFixtureJson(FIXTURES, 'ok'), makeCtx());
    expect(a.map((s) => s.provenance.upstreamId)).toEqual(b.map((s) => s.provenance.upstreamId));
  });
});

describe('ics — bounded RRULE expansion (T-02-13 DoS mitigation)', () => {
  it('an unbounded daily RRULE is capped at the 90-day forward window, not expanded forever', () => {
    // skewed-clock has RRULE:FREQ=DAILY with no COUNT/UNTIL. Without the cap this never terminates.
    const signals = normalizeIcs(loadFixtureJson(FIXTURES, 'skewed-clock'), makeCtx());
    expect(signals.length).toBeGreaterThan(0);
    // 90 days of daily occurrences ≈ 90; must be comfortably under the 500 hard cap and the window.
    expect(signals.length).toBeLessThanOrEqual(95);
    const windowEndMs = TEST_NOW_MS + 90 * 24 * 60 * 60 * 1000;
    for (const s of signals) {
      expect(Date.parse(s.observedAt)).toBeLessThanOrEqual(windowEndMs);
    }
  });

  it('a weekly RRULE over the window produces a bounded occurrence count', () => {
    const weekly = normalizeIcs(loadFixtureJson(FIXTURES, 'ok'), makeCtx()).filter((s) =>
      (s.provenance.upstreamId ?? '').startsWith('standup@'),
    );
    // ~13 weeks in a 90-day window; bounded, never unbounded.
    expect(weekly.length).toBeGreaterThan(5);
    expect(weekly.length).toBeLessThanOrEqual(15);
  });

  it(
    'a decades-old DTSTART + FREQ=MINUTELY (iteration bomb) does bounded work (CR-01)',
    () => {
      // DTSTART:19700101T000000Z + RRULE:FREQ=MINUTELY — tens of millions of pre-window
      // occurrences. Without the MAX_ITERATIONS step cap the iterator must visit every one before
      // the window-end break or the occurrence cap can fire, hanging the main thread for minutes;
      // this test would then fail by timeout. With the cap it completes in milliseconds.
      const payload: unknown = JSON.parse(
        readFileSync(`${FIXTURES}/iteration-bomb.json`, 'utf8'),
      );
      const signals = normalizeIcs(payload, makeCtx());
      expect(Array.isArray(signals)).toBe(true);
      // Every emission stays inside the hard occurrence cap; the step cap means the hostile
      // pre-window span is abandoned long before the emission window is ever reached.
      expect(signals.length).toBeLessThanOrEqual(500);
    },
    2000,
  );
});

describe('ics — non-recurring past event + certification', () => {
  it('a past (2024) non-recurring event is still emitted, observedAt preserved honestly', () => {
    const signals = normalizeIcs(loadFixtureJson(FIXTURES, 'late-arrival'), makeCtx());
    expect(signals).toHaveLength(1);
    expect(Date.parse(signals[0]?.observedAt ?? '')).toBeLessThan(TEST_NOW_MS);
  });

  it('declares empty defaultEndpoints (D-13: user-supplied URLs only)', () => {
    expect(ICS_MANIFEST.defaultEndpoints).toEqual([]);
  });

  it('self-certifies: certifyConnector(manifest).failed is empty', () => {
    expect(certifyConnector(ICS_MANIFEST).failed).toEqual([]);
  });
});

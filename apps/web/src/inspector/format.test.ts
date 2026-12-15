/**
 * Unit coverage for the pure inspector format helpers (D-03) and the hash-match verdict comparison
 * (the pure half of SIG-01/D-04 — the DOM side is the Task-3 Playwright spec).
 *
 * RTL is not a dependency of apps/web and adding it is a shared single-writer change the plan
 * forbids here, so component interaction (render the table, reject an http:// URL inline) is covered
 * by the Playwright inspector block in a11y.spec.ts (Task 3). These unit tests own the pure logic:
 * every SignalValue kind, past/future ages, the money integer-minor division, and the verdict.
 */

import type { SignalValue } from '@widgethub/core';
import { describe, expect, it } from 'vitest';
import { formatAge, formatConfidence, formatValue } from './format.js';
import { rebuildVerdict } from './verdict.js';

describe('format — formatAge', () => {
  const now = 1_700_000_000_000;

  it('renders sub-second as "just now"', () => {
    expect(formatAge(now - 500, now)).toBe('just now');
    expect(formatAge(now, now)).toBe('just now');
  });

  it('renders seconds / minutes / hours / days in the past', () => {
    expect(formatAge(now - 2_000, now)).toBe('2 seconds ago');
    expect(formatAge(now - 2 * 60_000, now)).toBe('2 minutes ago');
    expect(formatAge(now - 3 * 3_600_000, now)).toBe('3 hours ago');
    expect(formatAge(now - 2 * 86_400_000, now)).toBe('2 days ago');
  });

  it('singularises a value of 1', () => {
    expect(formatAge(now - 1_000, now)).toBe('1 second ago');
    expect(formatAge(now - 60_000, now)).toBe('1 minute ago');
    expect(formatAge(now - 3_600_000, now)).toBe('1 hour ago');
    expect(formatAge(now - 86_400_000, now)).toBe('1 day ago');
  });

  it('renders a future instant as "in <n>"', () => {
    expect(formatAge(now + 4 * 3_600_000, now)).toBe('in 4 hours');
    expect(formatAge(now + 60_000, now)).toBe('in 1 minute');
    expect(formatAge(now + 2 * 86_400_000, now)).toBe('in 2 days');
  });
});

describe('format — formatValue (every SignalValue kind)', () => {
  it('scalar renders the number, with the unit when present', () => {
    const v: SignalValue = { kind: 'scalar', n: 12.5 };
    expect(formatValue(v)).toBe('12.5');
    expect(formatValue(v, '°C')).toBe('12.5 °C');
    expect(formatValue(v, null)).toBe('12.5');
  });

  it('money divides integer MINOR units by 100 for display (never float on the stored value)', () => {
    expect(formatValue({ kind: 'money', minor: 12_345, currency: 'USD' })).toBe('123.45 USD');
    expect(formatValue({ kind: 'money', minor: 7, currency: 'GBP' })).toBe('0.07 GBP');
    expect(formatValue({ kind: 'money', minor: 100, currency: 'EUR' })).toBe('1.00 EUR');
    expect(formatValue({ kind: 'money', minor: -2_550, currency: 'USD' })).toBe('-25.50 USD');
  });

  it('duration renders ms', () => {
    expect(formatValue({ kind: 'duration', ms: 4200 })).toBe('4200 ms');
  });

  it('enum renders the chosen value', () => {
    expect(formatValue({ kind: 'enum', v: 'clear', domain: ['clear', 'cloud'] })).toBe('clear');
  });

  it('bool renders yes/no', () => {
    expect(formatValue({ kind: 'bool', v: true })).toBe('yes');
    expect(formatValue({ kind: 'bool', v: false })).toBe('no');
  });

  it('interval renders start – end', () => {
    expect(
      formatValue({ kind: 'interval', startsAt: '2026-12-15T09:00Z', endsAt: '2026-12-15T10:00Z' }),
    ).toBe('2026-12-15T09:00Z – 2026-12-15T10:00Z');
  });

  it('geo renders lat, lon to 4 dp', () => {
    expect(formatValue({ kind: 'geo', lat: 51.50735, lon: -0.12776 })).toBe('51.5074, -0.1278');
  });

  it('text renders content, truncating long strings and flagging an already-truncated value', () => {
    expect(formatValue({ kind: 'text', v: 'a short headline', truncated: false })).toBe(
      'a short headline',
    );
    const long = 'x'.repeat(120);
    const out = formatValue({ kind: 'text', v: long, truncated: false });
    expect(out.length).toBeLessThanOrEqual(81); // 80 chars + ellipsis
    expect(out.endsWith('…')).toBe(true);
    expect(formatValue({ kind: 'text', v: 'clipped', truncated: true })).toBe('clipped…');
  });

  it('ref renders the title', () => {
    expect(formatValue({ kind: 'ref', uri: 'https://x/y', title: 'NASA update' })).toBe(
      'NASA update',
    );
  });
});

describe('format — formatConfidence', () => {
  it('renders a whole percent, clamped to [0, 100]', () => {
    expect(formatConfidence(1)).toBe('100%');
    expect(formatConfidence(0.7)).toBe('70%');
    expect(formatConfidence(0.125)).toBe('13%'); // rounds
    expect(formatConfidence(0)).toBe('0%');
    expect(formatConfidence(1.4)).toBe('100%'); // clamp high
    expect(formatConfidence(-0.2)).toBe('0%'); // clamp low
  });
});

describe('verdict — rebuildVerdict (the pure SIG-01 hash comparison)', () => {
  it('MATCH when the pre- and post-rebuild digests are equal (byte-identical derivation)', () => {
    const v = rebuildVerdict('abc123', 'abc123');
    expect(v.match).toBe(true);
    expect(v.before).toBe('abc123');
    expect(v.after).toBe('abc123');
  });

  it('MISMATCH when the digests differ (a byte-identity regression)', () => {
    const v = rebuildVerdict('abc123', 'def456');
    expect(v.match).toBe(false);
  });
});

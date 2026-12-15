import { describe, expect, it } from 'vitest';
import type { Signal, SignalValue } from './envelope.js';
import { isSignal, isSignalValue } from './guards.js';

/** A valid, minimal Signal used as the base for mutation tests. */
const validSignal = (): Signal => ({
  id: '01HZ0000000000000000000000',
  sourceId: 'src-1',
  streamKey: 'weather.temp',
  observedAt: '2026-06-21T04:43:00+00:00',
  ingestedAt: '2026-06-21T05:00:00+00:00',
  value: { kind: 'scalar', n: 21.5 },
  unit: 'count',
  dimensions: { city: 'london' },
  provenance: { connector: 'open-meteo', connectorVersion: '1', fetchedVia: 'device' },
  confidence: 1,
  ttlSeconds: null,
  schemaVersion: 1,
});

describe('isSignalValue — the nine kinds', () => {
  const cases: SignalValue[] = [
    { kind: 'scalar', n: 1 },
    { kind: 'money', minor: 1050, currency: 'USD' },
    { kind: 'duration', ms: 3600000 },
    { kind: 'enum', v: 'full', domain: ['new', 'full'] },
    { kind: 'bool', v: true },
    { kind: 'interval', startsAt: '2026-01-01T00:00:00Z', endsAt: '2026-01-02T00:00:00Z' },
    { kind: 'geo', lat: 51.5, lon: -0.12 },
    { kind: 'text', v: 'hi', truncated: false },
    { kind: 'ref', uri: 'https://x', title: 't' },
  ];
  for (const c of cases) {
    it(`accepts a well-formed ${c.kind}`, () => {
      expect(isSignalValue(c)).toBe(true);
    });
  }

  it('rejects an unknown kind', () => {
    expect(isSignalValue({ kind: 'pie', n: 1 })).toBe(false);
  });

  it('rejects money with a non-integer minor (float money is a defect class)', () => {
    expect(isSignalValue({ kind: 'money', minor: 10.5, currency: 'USD' })).toBe(false);
  });

  it('rejects money with a missing/empty currency', () => {
    expect(isSignalValue({ kind: 'money', minor: 1050, currency: '' })).toBe(false);
    expect(isSignalValue({ kind: 'money', minor: 1050 })).toBe(false);
  });

  it('rejects scalar with a non-finite number', () => {
    expect(isSignalValue({ kind: 'scalar', n: Number.NaN })).toBe(false);
    expect(isSignalValue({ kind: 'scalar', n: Number.POSITIVE_INFINITY })).toBe(false);
  });

  it('rejects enum whose domain is not a string[]', () => {
    expect(isSignalValue({ kind: 'enum', v: 'a', domain: [1, 2] })).toBe(false);
  });

  it('accepts geo with an optional accuracyM and rejects a bad one', () => {
    expect(isSignalValue({ kind: 'geo', lat: 1, lon: 2, accuracyM: 5 })).toBe(true);
    expect(isSignalValue({ kind: 'geo', lat: 1, lon: 2, accuracyM: 'x' })).toBe(false);
  });

  it('rejects null and primitives', () => {
    expect(isSignalValue(null)).toBe(false);
    expect(isSignalValue(42)).toBe(false);
    expect(isSignalValue('scalar')).toBe(false);
  });
});

describe('isSignal — the full envelope', () => {
  it('accepts a well-formed signal', () => {
    expect(isSignal(validSignal())).toBe(true);
  });

  it('rejects a missing required field', () => {
    const s = validSignal() as unknown as Record<string, unknown>;
    delete s['streamKey'];
    expect(isSignal(s)).toBe(false);
  });

  it('rejects confidence outside [0,1]', () => {
    expect(isSignal({ ...validSignal(), confidence: 1.5 })).toBe(false);
    expect(isSignal({ ...validSignal(), confidence: -0.1 })).toBe(false);
  });

  it('accepts confidence at the inclusive bounds 0 and 1', () => {
    expect(isSignal({ ...validSignal(), confidence: 0 })).toBe(true);
    expect(isSignal({ ...validSignal(), confidence: 1 })).toBe(true);
  });

  it('rejects dimensions containing a non-string value', () => {
    expect(isSignal({ ...validSignal(), dimensions: { city: 'london', pop: 9 } })).toBe(false);
  });

  it('accepts ttlSeconds null and a number, rejects a string', () => {
    expect(isSignal({ ...validSignal(), ttlSeconds: 604800 })).toBe(true);
    expect(isSignal({ ...validSignal(), ttlSeconds: null })).toBe(true);
    expect(isSignal({ ...validSignal(), ttlSeconds: '7d' })).toBe(false);
  });

  it('rejects an unknown provenance.fetchedVia', () => {
    const s = validSignal();
    expect(isSignal({ ...s, provenance: { ...s.provenance, fetchedVia: 'carrier-pigeon' } })).toBe(
      false,
    );
  });

  it('accepts an optional provenance.upstreamId and rejects a non-string one', () => {
    const s = validSignal();
    expect(isSignal({ ...s, provenance: { ...s.provenance, upstreamId: 'abc' } })).toBe(true);
    expect(isSignal({ ...s, provenance: { ...s.provenance, upstreamId: 42 } })).toBe(false);
  });

  it('rejects a value whose kind is invalid', () => {
    expect(
      isSignal({ ...validSignal(), value: { kind: 'money', minor: 1.5, currency: 'USD' } }),
    ).toBe(false);
  });

  it('rejects null and primitives', () => {
    expect(isSignal(null)).toBe(false);
    expect(isSignal('signal')).toBe(false);
  });
});

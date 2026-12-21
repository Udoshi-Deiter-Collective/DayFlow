import { describe, expect, it } from 'vitest';
import {
  decodeTuningCode,
  normalizeDropCap,
  defaultTuning,
  encodeTuningCode,
  normalizeTuning,
  TUNING_PRESETS,
} from './tuningCodec';

describe('DF-TUNE-v1 tuning codec', () => {
  it('encodes and decodes default and custom configurations in the Alpha token grammar', () => {
    const base = defaultTuning();
    const encoded = encodeTuningCode(base);
    // The default cap moved from the 5.1 step 4 to the core step 5 (D-23).
    expect(encoded).toBe(
      'DF-TUNE-v1::PRE-ORIENT::DEP-BRIEF::HL-72H::DIV-50::CAP-5::MG-0::ESS-0::STL-0',
    );

    const withTicker = normalizeTuning({
      ...TUNING_PRESETS.focus,
      preset: 'focus',
      tickerEnabled: true,
      tickerSpeed: 'steady',
      tickerStreams: ['markets', 'headlines'],
    });
    const code = encodeTuningCode(withTicker);
    expect(code).toContain('TKR-1::TSPD-STEADY::TSTR-MH');

    const decoded = decodeTuningCode(code);
    expect(decoded).toMatchObject({
      preset: 'focus',
      depth: 'orient',
      halfLife: 108,
      diversity: 40,
      dropCap: 3,
      mindfulGate: true,
      stillMotion: true,
      tickerEnabled: true,
      tickerSpeed: 'steady',
      tickerStreams: ['markets', 'headlines'],
    });
  });

  it('rejects malformed codes and strips expired mutes', () => {
    expect(decodeTuningCode('NOT-A-CODE')).toBeNull();
    expect(decodeTuningCode('DF-TUNE-v1::UNKNOWN-TOKEN')).toBeNull();

    const normalized = normalizeTuning(
      {
        halfLife: 999,
        diversity: -5,
        mutedTopics: { expired: 1000, active: 9000 },
      },
      5000,
    );
    expect(normalized.halfLife).toBe(168);
    expect(normalized.diversity).toBe(0);
    expect(normalized.mutedTopics).toEqual({ active: 9000 });
  });

  it('reads 5.1 drop caps onto the core steps (4 → 5, 99 → all)', () => {
    expect(normalizeTuning({ dropCap: 4 }).dropCap).toBe(5);
    expect(normalizeTuning({ dropCap: 99 }).dropCap).toBe('all');
    expect(normalizeTuning({ dropCap: 3 }).dropCap).toBe(3);
    expect(normalizeTuning({ dropCap: 10 }).dropCap).toBe(10);
    expect(normalizeTuning({ dropCap: 'all' }).dropCap).toBe('all');
    expect(normalizeTuning({ dropCap: 7 }).dropCap).toBe(5);
    expect(normalizeDropCap('nope', 3)).toBe(3);
    expect(TUNING_PRESETS.orient.dropCap).toBe(5);
  });

  it('reads legacy CAP-4 / CAP-ALL codes and round-trips CAP-10', () => {
    expect(decodeTuningCode('DF-TUNE-v1::CAP-4')).toMatchObject({ dropCap: 5 });
    expect(decodeTuningCode('DF-TUNE-v1::CAP-ALL')).toMatchObject({ dropCap: 'all' });
    const ten = normalizeTuning({ dropCap: 10 });
    expect(encodeTuningCode(ten)).toContain('::CAP-10::');
    expect(decodeTuningCode(encodeTuningCode(ten))).toMatchObject({ dropCap: 10 });
    const all = normalizeTuning({ dropCap: 'all' });
    expect(encodeTuningCode(all)).toContain('::CAP-ALL::');
  });
});

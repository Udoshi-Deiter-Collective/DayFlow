import { describe, expect, it } from 'vitest';
import {
  decodeTuningCode,
  defaultTuning,
  encodeTuningCode,
  normalizeTuning,
  TUNING_PRESETS,
} from './tuningCodec';

describe('DF-TUNE-v1 tuning codec', () => {
  it('encodes and decodes default and custom configurations byte-identically with Alpha', () => {
    const base = defaultTuning();
    const encoded = encodeTuningCode(base);
    expect(encoded).toBe(
      'DF-TUNE-v1::PRE-ORIENT::DEP-BRIEF::HL-72H::DIV-50::CAP-4::MG-0::ESS-0::STL-0',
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
});

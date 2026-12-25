import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DF_TUNE_V1_MAX_LEN,
  DF_TUNE_V1_PREFIX,
  decodeTuningCode,
  encodeTuningCode,
} from './codec.js';
import type { TuningProfile } from './types.js';

const profile = (overrides: Partial<TuningProfile> = {}): TuningProfile => ({
  schemaVersion: 1,
  profileId: 'p-secret-123',
  disclosureLevel: 'L2',
  activePreset: 'focus',
  salienceOffsets: { wD: -0.04, wH: 0.06, wA: 0.03, wV: 0, wF: 0, wN: -0.02, wQ: 0.02 },
  intake: {
    halfLifeHours: 48,
    diversityFloorPct: 30,
    indieBias: 60,
    dropCap: 10,
    calmHeadlines: true,
    scrollFriction: 'mindful_gate',
    intentionalGate: {
      enabled: true,
      gatedSourceIds: ['https://secret.example.com/feed', 'apikey-XYZ'],
      releaseCondition: 'focus_block_end',
    },
  },
  attention: {
    density: 'compact',
    bandwidth: 'deep_10m',
    horizonLens: 'intraday',
    sensory: 'still',
    interruptPreset: 'emergencies_only',
    refreshMultiplier: 2,
    attentionBudgetMin: 30,
    privacyCurtainActive: true,
    essentialOnlyActive: false,
    rapidKeyboardTriage: true,
  },
  chronotype: 'late',
  schedule: [],
  aiAutonomy: 'suggest',
  lockedKnobs: ['salienceOffsets'],
  updatedAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

describe('encodeTuningCode (allowlist, T-04-08)', () => {
  it('emits a DF-TUNE-v1-prefixed string', () => {
    expect(encodeTuningCode(profile()).startsWith(DF_TUNE_V1_PREFIX)).toBe(true);
  });

  it('strips gatedSourceIds and privacyCurtainActive from the output', () => {
    const code = encodeTuningCode(profile());
    expect(code).not.toContain('secret.example.com');
    expect(code).not.toContain('apikey-XYZ');
    expect(code).not.toContain('privacyCurtainActive');
  });

  it('never leaks the profileId or source URLs', () => {
    const code = encodeTuningCode(profile());
    expect(code).not.toContain('p-secret-123');
  });
});

describe('decodeTuningCode (round-trip + hardening, T-04-07)', () => {
  it('round-trips allowlisted preferences', () => {
    const result = decodeTuningCode(encodeTuningCode(profile()));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.profile.activePreset).toBe('focus');
      expect(result.profile.salienceOffsets).toEqual(profile().salienceOffsets);
      expect(result.profile.chronotype).toBe('late');
    }
  });

  it('resets stripped PII fields on decode (gatedSourceIds absent/empty, no privacy curtain)', () => {
    const result = decodeTuningCode(encodeTuningCode(profile()));
    expect(result.ok).toBe(true);
    if (result.ok) {
      const gate = result.profile.intake?.intentionalGate;
      expect(gate?.gatedSourceIds ?? []).toEqual([]);
      expect(result.profile.attention?.privacyCurtainActive ?? false).toBe(false);
    }
  });

  it('rejects a string without the DF-TUNE-v1 prefix without throwing', () => {
    const r = decodeTuningCode('not-a-code');
    expect(r.ok).toBe(false);
  });

  it('rejects an oversized string', () => {
    const big = DF_TUNE_V1_PREFIX + 'x'.repeat(DF_TUNE_V1_MAX_LEN);
    const r = decodeTuningCode(big);
    expect(r.ok).toBe(false);
  });

  it('rejects an unknown top-level field', () => {
    const payload = JSON.stringify({ activePreset: 'focus', evilField: 'x' });
    const r = decodeTuningCode(DF_TUNE_V1_PREFIX + payload);
    expect(r.ok).toBe(false);
  });

  it('clamps every numeric salience offset to ±0.08 on decode', () => {
    const payload = JSON.stringify({
      activePreset: 'custom',
      salienceOffsets: { wD: 5, wH: -3, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 },
    });
    const r = decodeTuningCode(DF_TUNE_V1_PREFIX + payload);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.profile.salienceOffsets?.wD).toBe(0.08);
      expect(r.profile.salienceOffsets?.wH).toBe(-0.08);
    }
  });

  it('property: never throws on arbitrary fuzzed input, always returns a typed result', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const r = decodeTuningCode(s);
        return typeof r.ok === 'boolean';
      }),
    );
  });

  it('property: arbitrary prefixed JSON-ish garbage never throws', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        const r = decodeTuningCode(DF_TUNE_V1_PREFIX + s);
        return typeof r.ok === 'boolean';
      }),
    );
  });

  it('rejects a non-object payload (array / primitive after the prefix)', () => {
    expect(decodeTuningCode(`${DF_TUNE_V1_PREFIX}[1,2,3]`).ok).toBe(false);
    expect(decodeTuningCode(`${DF_TUNE_V1_PREFIX}42`).ok).toBe(false);
    expect(decodeTuningCode(`${DF_TUNE_V1_PREFIX}"a string"`).ok).toBe(false);
  });

  it('rejects malformed JSON after the prefix without throwing', () => {
    expect(decodeTuningCode(`${DF_TUNE_V1_PREFIX}{not json`).ok).toBe(false);
  });

  it('defaults a non-object intake / attention sub-object rather than throwing (guard branches)', () => {
    const payload = JSON.stringify({ activePreset: 'focus', intake: 7, attention: 'nope' });
    const r = decodeTuningCode(DF_TUNE_V1_PREFIX + payload);
    expect(r.ok).toBe(true);
    if (r.ok) {
      // A non-object intake/attention is not staged (decode returns undefined → field absent).
      expect('intake' in r.profile).toBe(false);
      expect('attention' in r.profile).toBe(false);
    }
  });

  it('applies intake field defaults when the sub-object is present but fields are missing/invalid', () => {
    const payload = JSON.stringify({
      intake: { dropCap: 'garbage', scrollFriction: 42, intentionalGate: 'not-an-object' },
      attention: { density: 'bogus', refreshMultiplier: 99, attentionBudgetMin: 7 },
    });
    const r = decodeTuningCode(DF_TUNE_V1_PREFIX + payload);
    expect(r.ok).toBe(true);
    if (r.ok) {
      // Invalid dropCap/scrollFriction fall back to the documented defaults (5 / 'finite').
      expect(r.profile.intake?.dropCap).toBe(5);
      expect(r.profile.intake?.scrollFriction).toBe('finite');
      expect(r.profile.intake?.halfLifeHours).toBe(72);
      expect(r.profile.intake?.indieBias).toBe(50);
      expect(r.profile.intake?.intentionalGate.releaseCondition).toBe('manual_release');
      expect(r.profile.intake?.intentionalGate.enabled).toBe(false);
      // Out-of-domain attention enums + numbers fall back to their defaults.
      expect(r.profile.attention?.density).toBe('comfortable');
      expect(r.profile.attention?.refreshMultiplier).toBe(1);
      expect(r.profile.attention?.attentionBudgetMin).toBeNull();
    }
  });

  it('keeps valid in-domain intake/attention values through decode', () => {
    const payload = JSON.stringify({
      intake: {
        halfLifeHours: 24,
        diversityFloorPct: 40,
        indieBias: 70,
        dropCap: 10,
        calmHeadlines: true,
        scrollFriction: 'mindful_gate',
        intentionalGate: { enabled: true, releaseCondition: 'focus_block_end' },
      },
      attention: {
        density: 'ambient',
        bandwidth: 'deep_10m',
        horizonLens: 'long_horizon',
        sensory: 'texture_first',
        interruptPreset: 'keep_me_posted',
        refreshMultiplier: 2,
        attentionBudgetMin: 60,
        essentialOnlyActive: true,
        rapidKeyboardTriage: true,
      },
    });
    const r = decodeTuningCode(DF_TUNE_V1_PREFIX + payload);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.profile.intake?.dropCap).toBe(10);
      expect(r.profile.intake?.scrollFriction).toBe('mindful_gate');
      expect(r.profile.intake?.intentionalGate.enabled).toBe(true);
      expect(r.profile.intake?.intentionalGate.releaseCondition).toBe('focus_block_end');
      expect(r.profile.attention?.density).toBe('ambient');
      expect(r.profile.attention?.refreshMultiplier).toBe(2);
      expect(r.profile.attention?.attentionBudgetMin).toBe(60);
      expect(r.profile.attention?.essentialOnlyActive).toBe(true);
    }
  });

  it('ignores an out-of-domain activePreset / chronotype (not staged)', () => {
    const payload = JSON.stringify({ activePreset: 'not-a-preset', chronotype: 'nope' });
    const r = decodeTuningCode(DF_TUNE_V1_PREFIX + payload);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect('activePreset' in r.profile).toBe(false);
      expect('chronotype' in r.profile).toBe(false);
    }
  });

  it('property (T-04-08): a fuzzed profile with populated gatedSourceIds + privacy curtain never leaks those strings', () => {
    const secretArb = fc.array(
      fc.string({ minLength: 4, maxLength: 40 }).filter((s) => s.length >= 4),
      { minLength: 1, maxLength: 5 },
    );
    fc.assert(
      fc.property(secretArb, (secrets) => {
        const p = profile({
          intake: {
            ...profile().intake,
            intentionalGate: {
              enabled: true,
              gatedSourceIds: secrets,
              releaseCondition: 'manual_release',
            },
          },
          attention: { ...profile().attention, privacyCurtainActive: true },
        });
        // The same code as without them, so nothing of them is in it. Looking for the strings
        // themselves would fail on one that is part of a field's name, such as "otyp".
        const gate = { ...p.intake.intentionalGate, gatedSourceIds: [] };
        const without = {
          ...p,
          intake: { ...p.intake, intentionalGate: gate },
          attention: { ...p.attention, privacyCurtainActive: false },
        };
        expect(encodeTuningCode(p)).toBe(encodeTuningCode(without));
      }),
    );
  });
});

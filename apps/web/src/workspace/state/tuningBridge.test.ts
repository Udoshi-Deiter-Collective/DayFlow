import {
  BUILT_IN_PRESETS,
  DF_TUNE_V1_MAX_LEN,
  encodeTuningCode as encodeCoreTuningCode,
  type TuningProfile,
} from '@dayflow/core';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  CORE_BASE_PROFILE,
  coreToLegacyView,
  decodeAnyTuningCode,
  legacyToCore,
  legacyViewChanged,
  sanitizeProfile,
} from './tuningBridge';
import { defaultTuning, encodeTuningCode, normalizeTuning, type TuningConfig } from './tuningCodec';

const legacyArb = fc
  .record({
    uiMode: fc.constantFrom('simple', 'advanced'),
    preset: fc.constantFrom('orient', 'focus', 'essential', 'custom'),
    depth: fc.constantFrom('orient', 'brief', 'deep'),
    halfLife: fc.integer({ min: -10, max: 400 }),
    diversity: fc.integer({ min: -10, max: 90 }),
    dropCap: fc.constantFrom(3, 4, 5, 10, 99, 'all'),
    mindfulGate: fc.boolean(),
    essentialOnly: fc.boolean(),
    stillMotion: fc.boolean(),
    privacy: fc.boolean(),
    tickerEnabled: fc.boolean(),
  })
  .map((raw) => normalizeTuning(raw, 0));

const baseArb = fc
  .record({
    activePreset: fc.constantFrom(
      'orient',
      'focus',
      'markets',
      'culture',
      'essential',
      'custom',
    ) as fc.Arbitrary<TuningProfile['activePreset']>,
    sensory: fc.constantFrom('standard', 'still', 'texture_first') as fc.Arbitrary<
      TuningProfile['attention']['sensory']
    >,
    horizonLens: fc.constantFrom('intraday', 'baseline_30d', 'long_horizon') as fc.Arbitrary<
      TuningProfile['attention']['horizonLens']
    >,
  })
  .map(
    ({ activePreset, sensory, horizonLens }): TuningProfile => ({
      ...CORE_BASE_PROFILE,
      activePreset,
      attention: { ...CORE_BASE_PROFILE.attention, sensory, horizonLens },
    }),
  );

const OVERLAP_KEYS = [
  'depth',
  'halfLife',
  'diversity',
  'dropCap',
  'mindfulGate',
  'essentialOnly',
  'stillMotion',
  'privacy',
] as const satisfies readonly (keyof TuningConfig)[];

describe('legacyToCore', () => {
  it('maps the 5.1 default onto the Orient core profile', () => {
    const core = legacyToCore(defaultTuning(), CORE_BASE_PROFILE);
    expect(core).toEqual(CORE_BASE_PROFILE);
    expect(core.activePreset).toBe('orient');
    expect(core.salienceOffsets).toEqual(BUILT_IN_PRESETS.orient);
    expect(core.attention.bandwidth).toBe('brief_2m');
    expect(core.intake.halfLifeHours).toBe(72);
    expect(core.intake.diversityFloorPct).toBe(50);
    expect(core.intake.dropCap).toBe(5);
    expect(core.intake.intentionalGate.enabled).toBe(false);
    expect(core.attention.essentialOnlyActive).toBe(false);
    expect(core.attention.sensory).toBe('standard');
    expect(core.attention.privacyCurtainActive).toBe(false);
  });

  it('applies every mapping row', () => {
    const legacy = normalizeTuning({
      preset: 'focus',
      depth: 'deep',
      halfLife: 120,
      diversity: 30,
      dropCap: 4,
      mindfulGate: true,
      essentialOnly: true,
      stillMotion: true,
      privacy: true,
    });
    const core = legacyToCore(legacy, CORE_BASE_PROFILE);
    expect(core.activePreset).toBe('focus');
    expect(core.salienceOffsets).toEqual(BUILT_IN_PRESETS.focus);
    expect(core.attention.bandwidth).toBe('deep_10m');
    expect(core.intake.halfLifeHours).toBe(120);
    expect(core.intake.diversityFloorPct).toBe(30);
    expect(core.intake.dropCap).toBe(5);
    expect(core.intake.intentionalGate.enabled).toBe(true);
    expect(core.attention.essentialOnlyActive).toBe(true);
    expect(core.attention.sensory).toBe('still');
    expect(core.attention.privacyCurtainActive).toBe(true);

    expect(legacyToCore(normalizeTuning({ dropCap: 99 }), CORE_BASE_PROFILE).intake.dropCap).toBe(
      'all',
    );
    expect(
      legacyToCore(normalizeTuning({ depth: 'orient' }), CORE_BASE_PROFILE).attention,
    ).toMatchObject({ bandwidth: 'orient_30s' });
  });

  it('keeps texture-first sensory, core-only knobs, faucets and hand-tuned offsets', () => {
    const base: TuningProfile = {
      ...CORE_BASE_PROFILE,
      activePreset: 'custom',
      salienceOffsets: { ...BUILT_IN_PRESETS.orient, wH: 0.05 },
      intake: {
        ...CORE_BASE_PROFILE.intake,
        intentionalGate: {
          ...CORE_BASE_PROFILE.intake.intentionalGate,
          gatedSourceIds: ['desk:world'],
        },
      },
      attention: {
        ...CORE_BASE_PROFILE.attention,
        sensory: 'texture_first',
        horizonLens: 'long_horizon',
      },
    };
    const core = legacyToCore(normalizeTuning({ preset: 'custom', stillMotion: false }), base);
    expect(core.attention.sensory).toBe('texture_first');
    expect(core.attention.horizonLens).toBe('long_horizon');
    expect(core.intake.intentionalGate.gatedSourceIds).toEqual(['desk:world']);
    expect(core.salienceOffsets.wH).toBe(0.05);
    expect(core.activePreset).toBe('custom');
  });

  it('keeps a core-only preset (markets, culture) while the legacy view reads custom', () => {
    const base: TuningProfile = {
      ...CORE_BASE_PROFILE,
      activePreset: 'markets',
      salienceOffsets: BUILT_IN_PRESETS.markets,
    };
    const view = coreToLegacyView(base, defaultTuning());
    expect(view.preset).toBe('custom');
    const back = legacyToCore(view, base);
    expect(back.activePreset).toBe('markets');
    expect(back.salienceOffsets).toEqual(BUILT_IN_PRESETS.markets);
  });

  it('never mutates its inputs', () => {
    const legacy = normalizeTuning({ preset: 'essential', dropCap: 3 });
    const before = JSON.stringify(CORE_BASE_PROFILE);
    legacyToCore(legacy, CORE_BASE_PROFILE);
    expect(JSON.stringify(CORE_BASE_PROFILE)).toBe(before);
  });
});

describe('coreToLegacyView', () => {
  it('round-trips every overlapping legacy field (property)', () => {
    fc.assert(
      fc.property(legacyArb, baseArb, (legacy, base) => {
        const view = coreToLegacyView(legacyToCore(legacy, base), legacy);
        for (const key of OVERLAP_KEYS) expect(view[key]).toEqual(legacy[key]);
        expect(view.preset).toBe(legacy.preset);
        // Fields with no core counterpart come from the legacy config untouched.
        expect(view.uiMode).toBe(legacy.uiMode);
        expect(view.tickerEnabled).toBe(legacy.tickerEnabled);
        expect(view.ledger).toBe(legacy.ledger);
      }),
      { numRuns: 300 },
    );
  });

  it('reads still sensory as still motion and texture-first as not still', () => {
    const still = { ...CORE_BASE_PROFILE.attention, sensory: 'still' as const };
    const texture = { ...CORE_BASE_PROFILE.attention, sensory: 'texture_first' as const };
    expect(
      coreToLegacyView({ ...CORE_BASE_PROFILE, attention: still }, defaultTuning()).stillMotion,
    ).toBe(true);
    expect(
      coreToLegacyView({ ...CORE_BASE_PROFILE, attention: texture }, defaultTuning()).stillMotion,
    ).toBe(false);
  });
});

describe('decodeAnyTuningCode', () => {
  const base: TuningProfile = {
    ...CORE_BASE_PROFILE,
    intake: {
      ...CORE_BASE_PROFILE.intake,
      intentionalGate: {
        ...CORE_BASE_PROFILE.intake.intentionalGate,
        gatedSourceIds: ['desk:culture'],
      },
    },
    attention: { ...CORE_BASE_PROFILE.attention, privacyCurtainActive: true },
  };

  it('decodes a core DF-TUNE-v1:{json} code onto the base profile', () => {
    const shared: TuningProfile = {
      ...CORE_BASE_PROFILE,
      activePreset: 'markets',
      salienceOffsets: BUILT_IN_PRESETS.markets,
      attention: { ...CORE_BASE_PROFILE.attention, horizonLens: 'intraday', bandwidth: 'deep_10m' },
      intake: { ...CORE_BASE_PROFILE.intake, dropCap: 10 },
    };
    const result = decodeAnyTuningCode(encodeCoreTuningCode(shared), base);
    expect(result.kind).toBe('core');
    if (result.kind === 'invalid') throw new Error(result.reason);
    expect(result.profile.activePreset).toBe('markets');
    expect(result.profile.attention.horizonLens).toBe('intraday');
    expect(result.profile.attention.bandwidth).toBe('deep_10m');
    expect(result.profile.intake.dropCap).toBe(10);
    // A shared code never closes or opens my faucets, and never touches my curtain.
    expect(result.profile.intake.intentionalGate.gatedSourceIds).toEqual(['desk:culture']);
    expect(result.profile.attention.privacyCurtainActive).toBe(true);
    expect(result.profile.profileId).toBe(base.profileId);
  });

  it('decodes a legacy DF-TUNE-v1::TOKEN code through legacyToCore', () => {
    const legacy = normalizeTuning({ preset: 'focus', depth: 'orient', dropCap: 3, halfLife: 108 });
    const code = encodeTuningCode(legacy);
    const result = decodeAnyTuningCode(code, base);
    expect(result.kind).toBe('legacy');
    if (result.kind === 'invalid') throw new Error(result.reason);
    expect(result.profile.activePreset).toBe('focus');
    expect(result.profile.salienceOffsets).toEqual(BUILT_IN_PRESETS.focus);
    expect(result.profile.attention.bandwidth).toBe('orient_30s');
    expect(result.profile.intake.dropCap).toBe(3);
    expect(result.profile.intake.halfLifeHours).toBe(108);
    expect(result.profile.intake.intentionalGate.gatedSourceIds).toEqual(['desk:culture']);
  });

  it('reads a legacy code with only some tokens as a custom tweak of the base', () => {
    const result = decodeAnyTuningCode('DF-TUNE-v1::CAP-4', base);
    if (result.kind === 'invalid') throw new Error(result.reason);
    expect(result.kind).toBe('legacy');
    expect(result.profile.intake.dropCap).toBe(5);
    expect(result.profile.activePreset).toBe('custom');
  });

  it('rejects garbage, unknown fields and oversized codes', () => {
    expect(decodeAnyTuningCode('hello', base).kind).toBe('invalid');
    expect(decodeAnyTuningCode('', base).kind).toBe('invalid');
    expect(decodeAnyTuningCode('DF-TUNE-v1:{not json', base).kind).toBe('invalid');
    expect(decodeAnyTuningCode('DF-TUNE-v1:{"profileId":"x"}', base).kind).toBe('invalid');
    expect(decodeAnyTuningCode('DF-TUNE-v1::NOPE', base).kind).toBe('invalid');
    expect(decodeAnyTuningCode(`DF-TUNE-v1:${'x'.repeat(DF_TUNE_V1_MAX_LEN)}`, base).kind).toBe(
      'invalid',
    );
    expect(decodeAnyTuningCode(42 as unknown as string, base).kind).toBe('invalid');
  });

  it('clamps hostile ranges and offsets from a pasted code (T-05-18-01)', () => {
    const code =
      'DF-TUNE-v1:{"intake":{"halfLifeHours":9999,"diversityFloorPct":-4,"indieBias":500},' +
      '"salienceOffsets":{"wD":3,"wH":-3}}';
    const result = decodeAnyTuningCode(code, base);
    if (result.kind === 'invalid') throw new Error(result.reason);
    expect(result.profile.intake.halfLifeHours).toBe(168);
    expect(result.profile.intake.diversityFloorPct).toBe(0);
    expect(result.profile.intake.indieBias).toBe(100);
    expect(result.profile.salienceOffsets.wD).toBe(0.08);
    expect(result.profile.salienceOffsets.wH).toBe(-0.08);
  });
});

describe('sanitizeProfile', () => {
  it('clamps numeric intake ranges and bounds the faucet list', () => {
    const hostile = {
      ...CORE_BASE_PROFILE,
      intake: {
        ...CORE_BASE_PROFILE.intake,
        halfLifeHours: Number.NaN,
        intentionalGate: {
          ...CORE_BASE_PROFILE.intake.intentionalGate,
          gatedSourceIds: Array.from({ length: 200 }, (_, i) => `desk:${i}`),
        },
      },
    };
    const clean = sanitizeProfile(hostile);
    expect(clean.intake.halfLifeHours).toBe(72);
    expect(clean.intake.intentionalGate.gatedSourceIds.length).toBeLessThanOrEqual(64);
  });
});

describe('legacyViewChanged', () => {
  it('is false after a legacy write and true after a core-side change to a shared field', () => {
    const legacy = normalizeTuning({ preset: 'focus', dropCap: 3 });
    const core = legacyToCore(legacy, CORE_BASE_PROFILE);
    expect(legacyViewChanged(core, legacy)).toBe(false);
    // Core-only knobs never disturb the 5.1 view.
    const lens = { ...core, attention: { ...core.attention, horizonLens: 'intraday' as const } };
    expect(legacyViewChanged(lens, legacy)).toBe(false);
    const cap = { ...core, intake: { ...core.intake, dropCap: 10 as const } };
    expect(legacyViewChanged(cap, legacy)).toBe(true);
    const curtain = { ...core, attention: { ...core.attention, privacyCurtainActive: true } };
    expect(legacyViewChanged(curtain, legacy)).toBe(true);
  });
});

/**
 * The bridge between the 5.1 workspace `TuningConfig` and the Phase 4 core `TuningProfile` (D-23).
 * The core profile is the authority the engine consumes; the 5.1 config stays the view the Tune
 * dialog renders and the alpha-compatible localStorage copy. Every function here is pure and returns
 * new objects.
 *
 * Fields that exist only on one side are carried through untouched: ticker, UI mode and topic mutes
 * on the legacy side; the Time-Horizon Lens, Source Faucets, hand-tuned offsets and the
 * texture-first sensory mode on the core side.
 */

import {
  type BandwidthDepth,
  BUILT_IN_PRESETS,
  type TuningPresetId as CorePresetId,
  clampOffset,
  DF_TUNE_V1_MAX_LEN,
  DF_TUNE_V1_PREFIX,
  decodeTuningCode as decodeCoreTuningCode,
  type TuningProfile,
} from '@dayflow/core';
import {
  decodeTuningCode,
  defaultTuning,
  normalizeTuning,
  type ReadingDepth,
  type TuningConfig,
  type TuningPresetId,
} from './tuningCodec';

export const CORE_PROFILE_ID = 'workspace-default';

/** Hard bounds on what a stored or pasted profile may carry (T-05-18-01/02). */
const MAX_GATED_SOURCES = 64;
const MAX_SOURCE_ID_LEN = 128;

const DEPTH_TO_BANDWIDTH: Readonly<Record<ReadingDepth, BandwidthDepth>> = {
  orient: 'orient_30s',
  brief: 'brief_2m',
  deep: 'deep_10m',
};

const BANDWIDTH_TO_DEPTH: Readonly<Record<BandwidthDepth, ReadingDepth>> = {
  orient_30s: 'orient',
  brief_2m: 'brief',
  deep_10m: 'deep',
};

type LegacyPreset = Exclude<TuningPresetId, 'custom'>;

const isLegacyPreset = (p: CorePresetId): p is LegacyPreset =>
  p === 'orient' || p === 'focus' || p === 'essential';

const clamp = (value: number, min: number, max: number, fallback: number): number =>
  Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;

/**
 * The Orient profile on the 5.1 defaults: `legacyToCore(defaultTuning(), CORE_BASE_PROFILE)` is this
 * profile. The stamp is fixed because a profile is data; the store stamps real changes.
 */
export const CORE_BASE_PROFILE: TuningProfile = {
  schemaVersion: 1,
  profileId: CORE_PROFILE_ID,
  disclosureLevel: 'L1',
  activePreset: 'orient',
  salienceOffsets: BUILT_IN_PRESETS.orient,
  intake: {
    halfLifeHours: 72,
    diversityFloorPct: 50,
    indieBias: 50,
    dropCap: 5,
    calmHeadlines: false,
    scrollFriction: 'finite',
    intentionalGate: { enabled: false, gatedSourceIds: [], releaseCondition: 'manual_release' },
  },
  attention: {
    density: 'comfortable',
    bandwidth: 'brief_2m',
    horizonLens: 'baseline_30d',
    sensory: 'standard',
    interruptPreset: 'important',
    refreshMultiplier: 1,
    attentionBudgetMin: null,
    privacyCurtainActive: false,
    essentialOnlyActive: false,
    rapidKeyboardTriage: false,
  },
  chronotype: 'midday',
  schedule: [],
  aiAutonomy: 'off',
  lockedKnobs: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

/**
 * Which core preset a legacy config means. A legacy "custom" over a core-only preset (markets,
 * culture) keeps that preset, because the 5.1 view has no way to name it.
 */
const presetFor = (legacy: TuningConfig, base: TuningProfile): CorePresetId => {
  if (legacy.preset !== 'custom') return legacy.preset;
  return isLegacyPreset(base.activePreset) ? 'custom' : base.activePreset;
};

/** Apply a legacy config's overlapping fields onto a core profile. */
export const legacyToCore = (legacy: TuningConfig, base: TuningProfile): TuningProfile => {
  const activePreset = presetFor(legacy, base);
  const salienceOffsets =
    activePreset === 'custom' ? base.salienceOffsets : BUILT_IN_PRESETS[activePreset];
  const sensory = legacy.stillMotion
    ? 'still'
    : base.attention.sensory === 'texture_first'
      ? 'texture_first'
      : 'standard';
  return {
    ...base,
    activePreset,
    salienceOffsets,
    intake: {
      ...base.intake,
      halfLifeHours: clamp(legacy.halfLife, 24, 168, base.intake.halfLifeHours),
      diversityFloorPct: clamp(legacy.diversity, 0, 50, base.intake.diversityFloorPct),
      dropCap: legacy.dropCap,
      intentionalGate: { ...base.intake.intentionalGate, enabled: legacy.mindfulGate },
    },
    attention: {
      ...base.attention,
      bandwidth: DEPTH_TO_BANDWIDTH[legacy.depth],
      sensory,
      privacyCurtainActive: legacy.privacy,
      essentialOnlyActive: legacy.essentialOnly,
    },
  };
};

/** The 5.1 view of a core profile: only the fields both sides share are replaced. */
export const coreToLegacyView = (core: TuningProfile, legacy: TuningConfig): TuningConfig => ({
  ...legacy,
  preset: isLegacyPreset(core.activePreset) ? core.activePreset : 'custom',
  depth: BANDWIDTH_TO_DEPTH[core.attention.bandwidth],
  halfLife: Math.round(clamp(core.intake.halfLifeHours, 24, 168, legacy.halfLife)),
  diversity: Math.round(clamp(core.intake.diversityFloorPct, 0, 50, legacy.diversity)),
  dropCap: core.intake.dropCap,
  mindfulGate: core.intake.intentionalGate.enabled,
  essentialOnly: core.attention.essentialOnlyActive,
  stillMotion: core.attention.sensory === 'still',
  privacy: core.attention.privacyCurtainActive,
});

/**
 * Bound what the core decoder leaves open: intake ranges, offsets and the faucet list. Applied to
 * every profile that arrives from a code or from storage (T-05-18-01/02).
 */
export const sanitizeProfile = (profile: TuningProfile): TuningProfile => {
  const { intake, salienceOffsets: o } = profile;
  const gated = intake.intentionalGate.gatedSourceIds
    .filter((id): id is string => typeof id === 'string' && id.length <= MAX_SOURCE_ID_LEN)
    .slice(0, MAX_GATED_SOURCES);
  return {
    ...profile,
    salienceOffsets: {
      wD: clampOffset(o.wD),
      wH: clampOffset(o.wH),
      wA: clampOffset(o.wA),
      wV: clampOffset(o.wV),
      wF: clampOffset(o.wF),
      wN: clampOffset(o.wN),
      wQ: clampOffset(o.wQ),
    },
    intake: {
      ...intake,
      halfLifeHours: clamp(intake.halfLifeHours, 24, 168, 72),
      diversityFloorPct: clamp(intake.diversityFloorPct, 0, 50, 0),
      indieBias: clamp(intake.indieBias, 0, 100, 50),
      intentionalGate: { ...intake.intentionalGate, gatedSourceIds: gated },
    },
  };
};

export type AnyTuningDecode =
  | { readonly kind: 'core' | 'legacy'; readonly profile: TuningProfile }
  | { readonly kind: 'invalid'; readonly reason: string };

const LEGACY_PREFIX = 'DF-TUNE-V1::';

/**
 * Decode either code format onto `base`. A shared code carries preferences only, so the user's own
 * faucets and Privacy Curtain always come from `base`, never from the code.
 */
export const decodeAnyTuningCode = (raw: string, base: TuningProfile): AnyTuningDecode => {
  if (typeof raw !== 'string') return { kind: 'invalid', reason: 'not a string' };
  const code = raw.trim();
  if (code.length > DF_TUNE_V1_MAX_LEN) {
    return { kind: 'invalid', reason: 'code exceeds maximum length' };
  }

  if (code.toUpperCase().startsWith(LEGACY_PREFIX)) {
    const patch = decodeTuningCode(code);
    if (!patch) return { kind: 'invalid', reason: 'no recognised DF-TUNE-v1 tokens' };
    const view = coreToLegacyView(base, defaultTuning());
    // `now = 0`: mutes are not part of a code, so the expiry filter has nothing to compare.
    const legacy = normalizeTuning({ ...view, ...patch }, 0);
    return { kind: 'legacy', profile: sanitizeProfile(legacyToCore(legacy, base)) };
  }

  if (!code.startsWith(DF_TUNE_V1_PREFIX)) {
    return { kind: 'invalid', reason: 'missing DF-TUNE-v1 prefix' };
  }
  const decoded = decodeCoreTuningCode(code);
  if (!decoded.ok) return { kind: 'invalid', reason: decoded.reason };
  const part = decoded.profile;
  const merged: TuningProfile = {
    ...base,
    ...(part.activePreset !== undefined ? { activePreset: part.activePreset } : {}),
    ...(part.salienceOffsets !== undefined ? { salienceOffsets: part.salienceOffsets } : {}),
    ...(part.chronotype !== undefined ? { chronotype: part.chronotype } : {}),
    intake:
      part.intake !== undefined
        ? {
            ...part.intake,
            intentionalGate: {
              ...part.intake.intentionalGate,
              gatedSourceIds: base.intake.intentionalGate.gatedSourceIds,
            },
          }
        : base.intake,
    attention:
      part.attention !== undefined
        ? { ...part.attention, privacyCurtainActive: base.attention.privacyCurtainActive }
        : base.attention,
  };
  return { kind: 'core', profile: sanitizeProfile(merged) };
};

/** True when the core profile no longer matches the legacy view on any shared field. */
export const legacyViewChanged = (core: TuningProfile, legacy: TuningConfig): boolean => {
  const view = coreToLegacyView(core, legacy);
  return (
    view.preset !== legacy.preset ||
    view.depth !== legacy.depth ||
    view.halfLife !== legacy.halfLife ||
    view.diversity !== legacy.diversity ||
    view.dropCap !== legacy.dropCap ||
    view.mindfulGate !== legacy.mindfulGate ||
    view.essentialOnly !== legacy.essentialOnly ||
    view.stillMotion !== legacy.stillMotion ||
    view.privacy !== legacy.privacy
  );
};

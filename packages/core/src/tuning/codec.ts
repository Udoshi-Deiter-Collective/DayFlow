/**
 * The shareable DF-TUNE-v1 profile codec (TUNE-01 / D-10). A code is the ONLY tuning artifact that
 * leaves the device, so it is the privacy and tamper boundary of this phase:
 *
 *   - ENCODE (T-04-08, information disclosure): a strict ALLOWLIST. Only `activePreset`,
 *     `salienceOffsets` (clamped ±0.08), `intake` MINUS `intentionalGate.gatedSourceIds`, `attention`
 *     MINUS `privacyCurtainActive`, and `chronotype` are emitted. Source IDs, URLs, keys, signals,
 *     the profileId, gated-source lists, and the privacy-curtain flag NEVER enter the string.
 *   - DECODE (T-04-07, tampering/DoS): a pasted code is UNTRUSTED. The decoder caps length, requires
 *     the version prefix, parses inside try/catch into `unknown`, validates with hand-rolled guards,
 *     rejects unknown top-level fields, clamps every numeric offset to ±0.08, and returns a typed
 *     `{ ok:false, reason }` on any failure — it never throws.
 *
 * Payload format DECISION: `DF-TUNE-v1:` + `canonicalJson(allowlisted)`. No base64 — the base64 DOM
 * globals are banned in core (ADR-0001), and the requirement is PII-strip + determinism, not
 * opacity. `canonicalJson` (signals/hash.ts) gives a stable, key-sorted payload string.
 *
 * Pure, zero-dep; no ambient clock or entropy (ENG-06).
 */

import { canonicalJson } from '../signals/hash.js';
import { clampOffset } from './resolve.js';
import type {
  BandwidthDepth,
  DensityMode,
  HorizonLens,
  IntakeTuning,
  InterruptPreset,
  SalienceWeightOffsets,
  ScrollFrictionMode,
  SensoryMode,
  TuningPresetId,
  TuningProfile,
} from './types.js';

export const DF_TUNE_V1_PREFIX = 'DF-TUNE-v1:';
export const DF_TUNE_V1_MAX_LEN = 4096;

const OFFSET_KEYS: readonly (keyof SalienceWeightOffsets)[] = [
  'wD',
  'wH',
  'wA',
  'wV',
  'wF',
  'wN',
  'wQ',
];

/** The allowlisted shape that is serialized into a code. Note: NO gatedSourceIds, NO privacyCurtain. */
interface AllowlistedPayload {
  readonly activePreset: TuningPresetId;
  readonly salienceOffsets: SalienceWeightOffsets;
  readonly intake: Omit<IntakeTuning, 'intentionalGate'> & {
    readonly intentionalGate: {
      readonly enabled: boolean;
      readonly releaseCondition: 'focus_block_end' | 'manual_release';
    };
  };
  readonly attention: Omit<import('./types.js').AttentionTuning, 'privacyCurtainActive'>;
  readonly chronotype: import('./types.js').ChronotypeId;
}

const ALLOWED_TOP_LEVEL_KEYS = new Set<string>([
  'activePreset',
  'salienceOffsets',
  'intake',
  'attention',
  'chronotype',
]);

/**
 * Encode a profile to a DF-TUNE-v1 code. Builds the allowlisted plain object (clamping every offset,
 * dropping `gatedSourceIds` and `privacyCurtainActive`), serializes deterministically, and prefixes.
 */
export const encodeTuningCode = (profile: TuningProfile): string => {
  const clampedOffsets: SalienceWeightOffsets = {
    wD: clampOffset(profile.salienceOffsets.wD),
    wH: clampOffset(profile.salienceOffsets.wH),
    wA: clampOffset(profile.salienceOffsets.wA),
    wV: clampOffset(profile.salienceOffsets.wV),
    wF: clampOffset(profile.salienceOffsets.wF),
    wN: clampOffset(profile.salienceOffsets.wN),
    wQ: clampOffset(profile.salienceOffsets.wQ),
  };

  const payload: AllowlistedPayload = {
    activePreset: profile.activePreset,
    salienceOffsets: clampedOffsets,
    intake: {
      halfLifeHours: profile.intake.halfLifeHours,
      diversityFloorPct: profile.intake.diversityFloorPct,
      indieBias: profile.intake.indieBias,
      dropCap: profile.intake.dropCap,
      calmHeadlines: profile.intake.calmHeadlines,
      scrollFriction: profile.intake.scrollFriction,
      // gatedSourceIds is STRIPPED — only the non-PII gate shape survives.
      intentionalGate: {
        enabled: profile.intake.intentionalGate.enabled,
        releaseCondition: profile.intake.intentionalGate.releaseCondition,
      },
    },
    attention: {
      density: profile.attention.density,
      bandwidth: profile.attention.bandwidth,
      horizonLens: profile.attention.horizonLens,
      sensory: profile.attention.sensory,
      interruptPreset: profile.attention.interruptPreset,
      refreshMultiplier: profile.attention.refreshMultiplier,
      attentionBudgetMin: profile.attention.attentionBudgetMin,
      // privacyCurtainActive is STRIPPED.
      essentialOnlyActive: profile.attention.essentialOnlyActive,
      rapidKeyboardTriage: profile.attention.rapidKeyboardTriage,
    },
    chronotype: profile.chronotype,
  };

  return DF_TUNE_V1_PREFIX + canonicalJson(payload);
};

/** The decode outcome — a typed result so the decoder never throws (T-04-07). */
export type DecodeResult =
  | { readonly ok: true; readonly profile: Partial<TuningProfile> }
  | { readonly ok: false; readonly reason: string };

// --- Hand-rolled guards (signals/guards.ts idiom; no schema library in core, ADR-0001) ---------

const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

const isFiniteNumber = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

const PRESET_IDS = new Set<string>([
  'orient',
  'focus',
  'markets',
  'culture',
  'essential',
  'custom',
]);
const DENSITY = new Set<string>(['comfortable', 'compact', 'ambient']);
const BANDWIDTH = new Set<string>(['orient_30s', 'brief_2m', 'deep_10m']);
const HORIZON = new Set<string>(['intraday', 'baseline_30d', 'long_horizon']);
const SENSORY = new Set<string>(['standard', 'still', 'texture_first']);
const INTERRUPT = new Set<string>(['emergencies_only', 'important', 'keep_me_posted']);
const SCROLL = new Set<string>(['finite', 'mindful_gate']);
const CHRONOTYPE = new Set<string>(['early', 'midday', 'late', 'manual']);
const RELEASE = new Set<string>(['focus_block_end', 'manual_release']);
const DROP_CAP = new Set<unknown>([3, 5, 10, 'all']);
const REFRESH = new Set<unknown>([0.5, 1, 2, 'manual']);
const BUDGET = new Set<unknown>([15, 30, 60, null]);

/** Clamp an unknown numeric-ish offset value to ±0.08; missing/invalid → 0. */
const clampNumeric = (x: unknown): number => (isFiniteNumber(x) ? clampOffset(x) : 0);

/** Narrow+clamp the salience offsets sub-object. Missing terms default to 0. */
const decodeOffsets = (x: unknown): SalienceWeightOffsets => {
  const src = isRecord(x) ? x : {};
  const out = {} as Record<keyof SalienceWeightOffsets, number>;
  for (const key of OFFSET_KEYS) {
    out[key] = clampNumeric(src[key]);
  }
  return out;
};

/** Narrow the allowlisted intake sub-object; gatedSourceIds is NEVER read back. */
const decodeIntake = (x: unknown): Partial<TuningProfile>['intake'] | undefined => {
  if (!isRecord(x)) {
    return undefined;
  }
  const gate = isRecord(x['intentionalGate']) ? x['intentionalGate'] : {};
  const release =
    typeof gate['releaseCondition'] === 'string' && RELEASE.has(gate['releaseCondition'])
      ? (gate['releaseCondition'] as 'focus_block_end' | 'manual_release')
      : 'manual_release';
  return {
    halfLifeHours: isFiniteNumber(x['halfLifeHours']) ? x['halfLifeHours'] : 72,
    diversityFloorPct: isFiniteNumber(x['diversityFloorPct']) ? x['diversityFloorPct'] : 0,
    indieBias: isFiniteNumber(x['indieBias']) ? x['indieBias'] : 50,
    dropCap: DROP_CAP.has(x['dropCap']) ? (x['dropCap'] as 3 | 5 | 10 | 'all') : 5,
    calmHeadlines: x['calmHeadlines'] === true,
    scrollFriction:
      typeof x['scrollFriction'] === 'string' && SCROLL.has(x['scrollFriction'])
        ? (x['scrollFriction'] as ScrollFrictionMode)
        : 'finite',
    // gatedSourceIds is RESET to empty — PII never survives a decode (T-04-08).
    intentionalGate: {
      enabled: gate['enabled'] === true,
      gatedSourceIds: [],
      releaseCondition: release,
    },
  };
};

/** Narrow the allowlisted attention sub-object; privacyCurtainActive is RESET to false. */
const decodeAttention = (x: unknown): Partial<TuningProfile>['attention'] | undefined => {
  if (!isRecord(x)) {
    return undefined;
  }
  const pick = <T extends string>(v: unknown, set: Set<string>, fallback: T): T =>
    typeof v === 'string' && set.has(v) ? (v as T) : fallback;
  return {
    density: pick<DensityMode>(x['density'], DENSITY, 'comfortable'),
    bandwidth: pick<BandwidthDepth>(x['bandwidth'], BANDWIDTH, 'brief_2m'),
    horizonLens: pick<HorizonLens>(x['horizonLens'], HORIZON, 'baseline_30d'),
    sensory: pick<SensoryMode>(x['sensory'], SENSORY, 'standard'),
    interruptPreset: pick<InterruptPreset>(x['interruptPreset'], INTERRUPT, 'important'),
    refreshMultiplier: REFRESH.has(x['refreshMultiplier'])
      ? (x['refreshMultiplier'] as 0.5 | 1 | 2 | 'manual')
      : 1,
    attentionBudgetMin: BUDGET.has(x['attentionBudgetMin'])
      ? (x['attentionBudgetMin'] as 15 | 30 | 60 | null)
      : null,
    // privacyCurtainActive is RESET — a shared code never carries another person's curtain state.
    privacyCurtainActive: false,
    essentialOnlyActive: x['essentialOnlyActive'] === true,
    rapidKeyboardTriage: x['rapidKeyboardTriage'] === true,
  };
};

/**
 * Decode an untrusted DF-TUNE-v1 code into an allowlisted `Partial<TuningProfile>`. Never throws:
 * every failure path returns `{ ok:false, reason }`.
 */
export const decodeTuningCode = (code: string): DecodeResult => {
  if (typeof code !== 'string') {
    return { ok: false, reason: 'not a string' };
  }
  if (code.length > DF_TUNE_V1_MAX_LEN) {
    return { ok: false, reason: 'code exceeds maximum length' };
  }
  if (!code.startsWith(DF_TUNE_V1_PREFIX)) {
    return { ok: false, reason: 'missing DF-TUNE-v1 prefix' };
  }

  const body = code.slice(DF_TUNE_V1_PREFIX.length);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return { ok: false, reason: 'payload is not valid JSON' };
  }
  if (!isRecord(parsed)) {
    return { ok: false, reason: 'payload is not an object' };
  }

  // Reject any top-level field outside the allowlist (tamper resistance).
  for (const key of Object.keys(parsed)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      return { ok: false, reason: `unknown field: ${key}` };
    }
  }

  // Assemble into a mutable staging object then cast; `Partial<TuningProfile>` is readonly, so an
  // incremental build must happen on a writable accumulator. Fields are present-or-absent, never
  // `| undefined`, so the result satisfies exactOptionalPropertyTypes.
  const staged: {
    activePreset?: TuningPresetId;
    salienceOffsets?: SalienceWeightOffsets;
    intake?: TuningProfile['intake'];
    attention?: TuningProfile['attention'];
    chronotype?: TuningProfile['chronotype'];
  } = {};

  if (typeof parsed['activePreset'] === 'string' && PRESET_IDS.has(parsed['activePreset'])) {
    staged.activePreset = parsed['activePreset'] as TuningPresetId;
  }
  if ('salienceOffsets' in parsed) {
    staged.salienceOffsets = decodeOffsets(parsed['salienceOffsets']);
  }
  if ('intake' in parsed) {
    const intake = decodeIntake(parsed['intake']);
    if (intake) {
      staged.intake = intake as TuningProfile['intake'];
    }
  }
  if ('attention' in parsed) {
    const attention = decodeAttention(parsed['attention']);
    if (attention) {
      staged.attention = attention as TuningProfile['attention'];
    }
  }
  if (typeof parsed['chronotype'] === 'string' && CHRONOTYPE.has(parsed['chronotype'])) {
    staged.chronotype = parsed['chronotype'] as TuningProfile['chronotype'];
  }

  return { ok: true, profile: staged };
};

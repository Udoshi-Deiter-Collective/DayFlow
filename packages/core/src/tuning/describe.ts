/**
 * Plain-language description of a TuningProfile (Phase 4 D-11 known gap; TUNE-03). Pure, zero-dep.
 *
 * Feeds the Simple tune cards and the Why overlay's tuning notes. L1 users never see raw weight
 * names (USER-TUNING plan §5.1), so every term is rendered through a fixed phrase table, and every
 * offset is described AFTER `clampOffset` — the user reads the value the engine actually applies,
 * not the intent they typed (T-04-09). Gated sources are summarised as a count only; source ids are
 * never printed (T-05-06-03). Same profile in → identical description out.
 */

import { clampOffset } from './resolve.js';
import type {
  BandwidthDepth,
  ChronotypeWindow,
  HorizonLens,
  SalienceWeightOffsets,
  SensoryMode,
  TuningPresetId,
  TuningProfile,
} from './types.js';

export type TuningCardId =
  'preset' | 'bandwidth' | 'horizon' | 'sensory' | 'intake' | 'offsets' | 'schedule' | 'privacy';

export interface TuningCard {
  readonly id: TuningCardId;
  readonly title: string;
  readonly body: string;
}

export interface TuningDescription {
  readonly summary: string;
  readonly cards: readonly TuningCard[];
}

const PRESET_SUMMARY: Readonly<Record<TuningPresetId, string>> = {
  orient: 'Balanced: you see a broad picture of your day.',
  focus: 'Focused: upcoming deadlines come first.',
  markets: 'Markets: movement and surprises come first.',
  culture: 'Discovery: new and favourite things come first.',
  essential: 'Essential only: just what needs you.',
  custom: 'Custom: your own balance.',
};

const PRESET_LABEL: Readonly<Record<TuningPresetId, string>> = {
  orient: 'Orient',
  focus: 'Focus',
  markets: 'Markets',
  culture: 'Discovery',
  essential: 'Essential',
  custom: 'Custom',
};

const BANDWIDTH_PHRASE: Readonly<Record<BandwidthDepth, string>> = {
  orient_30s: 'About 30 seconds a visit',
  brief_2m: 'About 2 minutes',
  deep_10m: 'About 10 minutes',
};

const HORIZON_PHRASE: Readonly<Record<HorizonLens, string>> = {
  intraday: 'Compares today with the past week',
  baseline_30d: 'Compares with your last month',
  long_horizon: 'Looks across the last three months',
};

const SENSORY_PHRASE: Readonly<Record<SensoryMode, string>> = {
  standard: 'Layout updates gently when things change',
  still: 'Your layout stays still: changes wait 10 ticks and at most 1 move an hour',
  texture_first: 'Fewer animations, more texture',
};

/** Offset terms in the fixed salience order (D,H,A,V,F,N,Q) with their plain-language phrase. */
const OFFSET_PHRASES: readonly (readonly [keyof SalienceWeightOffsets, string])[] = [
  ['wD', 'surprises'],
  ['wH', 'upcoming deadlines'],
  ['wA', 'things you can act on'],
  ['wV', 'fast-changing things'],
  ['wF', 'things you often open'],
  ['wN', 'new things'],
  ['wQ', 'quiet things recede'],
];

const NO_OFFSETS = 'No adjustments from the preset.';

/** Round to cents so the printed value and the zero test agree (no "+0.00" lines). */
const toCents = (x: number): number => Math.round(x * 100) / 100 + 0;

const describeOffsets = (offsets: SalienceWeightOffsets): string => {
  const parts: string[] = [];
  for (const [key, phrase] of OFFSET_PHRASES) {
    const v = toCents(clampOffset(offsets[key]));
    if (v !== 0) {
      const direction = v > 0 ? 'more' : 'fewer';
      const signed = v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2);
      parts.push(`${direction} ${phrase} (${signed})`);
    }
  }
  return parts.length === 0 ? NO_OFFSETS : `Leaning toward ${parts.join(', ')}.`;
};

const describeIntake = (intake: TuningProfile['intake']): string => {
  const fade = `Stories fade after about ${intake.halfLifeHours} hours.`;
  const cap =
    intake.dropCap === 'all' ? 'Show every item.' : `Show up to ${intake.dropCap} items per list.`;
  // A gated source is paused whether or not the mindful gate is on: Source Faucets close sources
  // through `gatedSourceIds` with the gate itself off (05-18), and the engine honours the list.
  const gated = intake.intentionalGate.gatedSourceIds.length;
  const paused = gated === 0 ? '' : ` ${gated} ${gated === 1 ? 'source' : 'sources'} paused.`;
  return `${fade} ${cap}${paused}`;
};

const hh = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

const describeSchedule = (schedule: readonly ChronotypeWindow[]): string =>
  `${schedule
    .map(
      (w) =>
        `${w.label} ${hh(w.startHourLocal)}–${hh(w.endHourLocal)} (${PRESET_LABEL[w.presetId]})`,
    )
    .join('; ')}.`;

/** Describe any profile in plain language, deterministically, with clamped offsets. */
export const describeTuningProfile = (profile: TuningProfile): TuningDescription => {
  const { attention, intake } = profile;
  const summary = PRESET_SUMMARY[profile.activePreset];
  const essential = attention.essentialOnlyActive ? ' Essential-only mode is on.' : '';

  const core: readonly TuningCard[] = [
    {
      id: 'preset',
      title: `${PRESET_LABEL[profile.activePreset]} preset`,
      body: `${summary}${essential}`,
    },
    { id: 'bandwidth', title: 'Visit length', body: `${BANDWIDTH_PHRASE[attention.bandwidth]}.` },
    { id: 'horizon', title: 'Time horizon', body: `${HORIZON_PHRASE[attention.horizonLens]}.` },
    { id: 'sensory', title: 'Motion', body: `${SENSORY_PHRASE[attention.sensory]}.` },
    { id: 'intake', title: 'Stories', body: describeIntake(intake) },
    { id: 'offsets', title: 'Emphasis', body: describeOffsets(profile.salienceOffsets) },
  ];

  const schedule: readonly TuningCard[] =
    profile.schedule.length === 0
      ? []
      : [{ id: 'schedule', title: 'Daily schedule', body: describeSchedule(profile.schedule) }];

  const privacy: readonly TuningCard[] = attention.privacyCurtainActive
    ? [
        {
          id: 'privacy',
          title: 'Privacy curtain',
          body: 'Personal details are hidden until you lift the curtain.',
        },
      ]
    : [];

  return { summary, cards: [...core, ...schedule, ...privacy] };
};

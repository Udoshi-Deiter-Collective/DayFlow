/**
 * User-tuning contract (TUNE-01). The serializable `TuningProfile` and its bounded offsets are the
 * substrate Phase 5's Tuning Drawer/Studio drives and Phase 4's resolver/calibrator consume. Pure,
 * zero runtime deps (ADR-0001); strict `exactOptionalPropertyTypes` — optional members are a bare
 * `?:`, built by conditional spread at call sites, never `| undefined`.
 *
 * The one hard invariant encoded here: every `SalienceWeightOffsets` term is clamped to [-0.08,
 * +0.08] by the resolver (PRD §7.2) so no tuning, locally-calibrated, or pasted-code offset can
 * drift the engine into a degenerate, filter-bubble state (T-04-09). The offsets stored on a profile
 * are the USER'S intent; `resolveSalienceWeights` is the sole authority that bounds them.
 *
 * Transcribed verbatim from docs/antigravity/USER-TUNING-AND-AI-ADAPTATION-PLAN.md §4.1/4.2/4.3.
 * Recipe/trigger types (plan §4.2, doc's recipes.ts) live here per the 04-03 plan's single-types-file
 * directive, not in a separate module.
 */

export type DisclosureLevel = 'L0' | 'L1' | 'L2' | 'L3';
export type TuningPresetId = 'orient' | 'focus' | 'markets' | 'culture' | 'essential' | 'custom';
export type BandwidthDepth = 'orient_30s' | 'brief_2m' | 'deep_10m';
export type DensityMode = 'comfortable' | 'compact' | 'ambient';
export type HorizonLens = 'intraday' | 'baseline_30d' | 'long_horizon';
export type SensoryMode = 'standard' | 'still' | 'texture_first';
export type InterruptPreset = 'emergencies_only' | 'important' | 'keep_me_posted';
export type ScrollFrictionMode = 'finite' | 'mindful_gate';
export type AiAutonomyMode = 'off' | 'suggest' | 'auto_guarded';
export type ChronotypeId = 'early' | 'midday' | 'late' | 'manual';

/** Bounded salience weight offsets — PRD §7.2 enforces |delta| <= 0.08 on every term. */
export interface SalienceWeightOffsets {
  readonly wD: number; // Deviation     (global 0.30, clamped [-0.08, +0.08])
  readonly wH: number; // Horizon       (global 0.26, clamped [-0.08, +0.08])
  readonly wA: number; // Actionability (global 0.14, clamped [-0.08, +0.08])
  readonly wV: number; // Volatility    (global 0.10, clamped [-0.08, +0.08])
  readonly wF: number; // Affinity      (global 0.12, clamped [-0.08, +0.08])
  readonly wN: number; // Novelty       (global 0.08, clamped [-0.08, +0.08])
  readonly wQ: number; // Quietude      (global 0.18, clamped [-0.08, +0.08])
}

/** Knobs explicitly locked by the user — background tuning (Loop 1 & Loop 2) MUST NEVER mutate these. */
export type LockableKnobKey =
  | 'salienceOffsets'
  | 'bandwidth'
  | 'density'
  | 'sensory'
  | 'interruptPreset'
  | 'halfLifeHours'
  | 'diversityFloorPct'
  | 'indieBias'
  | 'dropCap'
  | 'attentionBudgetMin'
  | 'horizonLens'
  | 'chronotype';

export interface IntakeTuning {
  readonly halfLifeHours: number; // 24..168 (default 72 — feeds Quietude denominator)
  readonly diversityFloorPct: number; // 0..50   (distinct publisher / counter-perspective share)
  readonly indieBias: number; // 0..100  (0 = institutional, 50 = balanced, 100 = independent)
  readonly dropCap: 3 | 5 | 10 | 'all'; // max visible rows per collection/list widget
  readonly calmHeadlines: boolean; // deterministic cleanup (M1) / grounded AI rewrite (M3)
  readonly scrollFriction: ScrollFrictionMode;
  readonly intentionalGate: {
    readonly enabled: boolean;
    readonly gatedSourceIds: readonly string[];
    readonly releaseCondition: 'focus_block_end' | 'manual_release';
  };
}

export interface AttentionTuning {
  readonly density: DensityMode;
  readonly bandwidth: BandwidthDepth;
  readonly horizonLens: HorizonLens;
  readonly sensory: SensoryMode;
  readonly interruptPreset: InterruptPreset;
  readonly refreshMultiplier: 0.5 | 1 | 2 | 'manual';
  readonly attentionBudgetMin: 15 | 30 | 60 | null; // null = no daily cap
  readonly privacyCurtainActive: boolean;
  readonly essentialOnlyActive: boolean;
  readonly rapidKeyboardTriage: boolean;
}

export interface ChronotypeWindow {
  readonly id: string;
  readonly label: string;
  readonly startHourLocal: number; // 0..23 in user's IANA timezone
  readonly endHourLocal: number; // 0..23
  readonly presetId: TuningPresetId;
}

export interface TuningProfile {
  readonly schemaVersion: 1;
  readonly profileId: string;
  readonly disclosureLevel: DisclosureLevel;
  readonly activePreset: TuningPresetId;
  readonly salienceOffsets: SalienceWeightOffsets;
  readonly intake: IntakeTuning;
  readonly attention: AttentionTuning;
  readonly chronotype: ChronotypeId;
  readonly schedule: readonly ChronotypeWindow[];
  readonly aiAutonomy: AiAutonomyMode;
  readonly lockedKnobs: readonly LockableKnobKey[];
  readonly updatedAt: string; // ISO 8601 from injected Clock
}

// --- Cross-domain recipes & context-doorway triggers (plan §4.2) ------------------------------

export type RecipeCondition =
  | {
      readonly kind: 'weather_calendar_overlap';
      readonly precipProbMin: number;
      readonly windowHours: number;
    }
  | {
      readonly kind: 'metric_anomaly_cross_link';
      readonly streamKey: string;
      readonly minSigma: number;
      readonly promoteTag: string;
    }
  | { readonly kind: 'focus_window_active'; readonly calendarKeyword?: string };

export type RecipeAction =
  | {
      readonly kind: 'promote_synthesis_card';
      readonly targetStreamKeys: readonly string[];
      readonly priorityBoost: number;
    } // bounded <= 0.15
  | {
      readonly kind: 'apply_tuning_overlay';
      readonly overlay: Partial<
        Pick<AttentionTuning, 'density' | 'bandwidth' | 'interruptPreset' | 'privacyCurtainActive'>
      >;
    }
  | { readonly kind: 'shelve_source_group'; readonly sourceIds: readonly string[] };

export interface CrossDomainRecipe {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly condition: RecipeCondition;
  readonly action: RecipeAction;
  readonly requiresConfirmation: boolean; // MUST be true for any external deep-link / calendar suggestion
}

export type ContextTriggerKind =
  | 'time_of_day' // M1 Web — e.g. 22:00 Wind-Down
  | 'attention_budget_hit' // M1 Web — daily browsing budget reached
  | 'idle_return' // M1 Web — returning after > 4h away
  | 'os_focus_mode' // M2 Desktop / M3 Mobile
  | 'network_ssid'; // M2 Desktop (e.g. public Wi-Fi -> Privacy Curtain ON)

export interface ContextDoorwayTrigger {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly triggerKind: ContextTriggerKind;
  readonly params: Readonly<Record<string, string | number | boolean>>;
  readonly action: RecipeAction;
}

// --- Ledger types (plan §4.3) -----------------------------------------------------------------

export type TuningActor =
  | 'user'
  | 'preset'
  | 'chronotype_schedule'
  | 'doorway_trigger'
  | 'deterministic_calibrator'
  | 'ai_proposal_accepted'
  | 'ai_auto_guarded';

export interface TuningChangeDiff {
  readonly path: string; // e.g. "salienceOffsets.wH" or "attention.bandwidth"
  readonly before: unknown;
  readonly after: unknown;
}

export interface TuningLedgerEntry {
  readonly id: string; // ULID via injected Clock/Rng
  readonly createdAt: string; // ISO 8601
  readonly actor: TuningActor;
  readonly reason: string; // plain language, <= 140 chars
  readonly evidenceSummary?: string;
  readonly proposalId?: string;
  readonly diffs: readonly TuningChangeDiff[];
  readonly revertedByEntryId?: string;
}

// --- Built-in presets (D-02) ------------------------------------------------------------------

/**
 * The five built-in preset offset vectors, each already within the ±0.08 band. These are the
 * starting points the L0 Quick-Mode switcher and the chronotype schedule apply; `custom` is the
 * sentinel for a hand-tuned profile and therefore carries no fixed offset vector.
 *
 *   - orient    — neutral, broad situational awareness (the day-0 default).
 *   - focus     — surface upcoming deadlines (+Horizon, −Deviation surprise pull).
 *   - markets   — surface movement (+Volatility, +Deviation).
 *   - culture   — surface the new (+Novelty, +Affinity).
 *   - essential — recede to calm (+Quietude, −Novelty).
 */
export const BUILT_IN_PRESETS: Readonly<
  Record<Exclude<TuningPresetId, 'custom'>, SalienceWeightOffsets>
> = {
  orient: { wD: 0, wH: 0, wA: 0, wV: 0, wF: 0, wN: 0, wQ: 0 },
  focus: { wD: -0.04, wH: 0.06, wA: 0.03, wV: 0, wF: 0, wN: -0.02, wQ: 0.02 },
  markets: { wD: 0.05, wH: 0.01, wA: 0.02, wV: 0.08, wF: 0, wN: 0.01, wQ: -0.03 },
  culture: { wD: 0, wH: -0.02, wA: 0, wV: 0.01, wF: 0.05, wN: 0.07, wQ: -0.02 },
  essential: { wD: -0.02, wH: 0.02, wA: 0.04, wV: -0.03, wF: -0.02, wN: -0.05, wQ: 0.06 },
};

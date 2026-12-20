/**
 * Salience scoring contract (ENG-01 / ENGINE.md Stage 3 + Stage 5). Type-only — zero runtime logic
 * beyond `const` enumerations. This is the single source of truth every downstream Phase-4 plan
 * consumes: the seven term names and their FIXED f64 summation order, the default v1 weight profile
 * (D-02), the per-widget scoring-input shape, the five size tiers, and the override constants.
 *
 * Determinism (DF-014 / ENG-06): the score is a pure function of these inputs; no ambient clock or
 * entropy appears in the scoring contract. Quietude (Q) is a NEGATIVE term — its contribution is
 * `-weight * value`, subtracted from the running sum.
 *
 * exactOptionalPropertyTypes is on (tsconfig.base.json): optional members use a bare `?:` and are
 * present-or-absent, NEVER `| undefined`. Build optional fields by conditional spread at call sites.
 */

/**
 * The seven salience term discriminants. In fixed summation order:
 *   D Deviation, H Horizon, A Actionability, V Volatility, F Affinity, N Novelty, Q Quietude.
 * Q is the only negative term.
 */
export type ScoreTerm = 'D' | 'H' | 'A' | 'V' | 'F' | 'N' | 'Q';

/**
 * The fixed f64 summation order (D,H,A,V,F,N,−Q). Scoring MUST accumulate terms in this exact order
 * so floating-point addition is bit-reproducible across platforms (ENG-06). Q is listed last and its
 * contribution is subtracted, never added.
 */
export const SALIENCE_TERM_ORDER = ['D', 'H', 'A', 'V', 'F', 'N', 'Q'] as const;

/** The five size tiers, highest-salience-first. `shelved` is the calm bottom shelf. */
export type SizeTier = 'hero' | 'primary' | 'standard' | 'compact' | 'shelved';

/** The ENG-07 user-intent overrides that can change a widget's score after scoring (WR-02). */
export type OverrideKind = 'snooze' | 'mute' | 'pin';

/**
 * One term's contribution to a widget's score. `contribution` is already signed: for the six
 * positive terms it is `weight * value`; for Q it is `-weight * value` (the sign is baked in so the
 * Why overlay can render decompositions without re-deriving the sign rule).
 */
export interface ScoreDecomposition {
  readonly term: ScoreTerm;
  readonly weight: number;
  readonly value: number;
  readonly contribution: number;
}

/**
 * A fully scored widget: its final scalar score in [0,1]-ish space, the seven-term decomposition
 * (in SALIENCE_TERM_ORDER), and the tier the score maps to. The decomposition is the raw material
 * for the Why overlay (DF-009) — every placement explains itself from these real numbers.
 */
export interface WidgetScore {
  readonly widgetId: string;
  readonly score: number;
  readonly decomposition: readonly ScoreDecomposition[];
  readonly tier: SizeTier;
  /**
   * Present only when an ENG-07 override changed the score; the decomposition still sums to the
   * pre-override raw, WR-02. The Why overlay uses it to explain the gap between the two.
   */
  readonly overrideApplied?: OverrideKind;
}

/**
 * The v1 weight profile (D-02). Per-user tuning (TUNE-*) and the Loop-1 calibrator adjust these
 * within bounded clamps; the engine never ships without a profile, so this interface is the shape
 * all profiles satisfy.
 */
export interface SalienceProfile {
  readonly wD: number;
  readonly wH: number;
  readonly wA: number;
  readonly wV: number;
  readonly wF: number;
  readonly wN: number;
  readonly wQ: number;
}

/** The default v1 global weights (D-02). Copied verbatim from ENGINE.md Stage 3. */
export const V1_GLOBAL_WEIGHTS: SalienceProfile = {
  wD: 0.3,
  wH: 0.26,
  wA: 0.14,
  wV: 0.1,
  wF: 0.12,
  wN: 0.08,
  wQ: 0.18,
};

/**
 * Everything the scorer needs for one widget on one tick. `components` carries each term's already-
 * normalized [0,1] value in SALIENCE_TERM_ORDER semantics; the scorer multiplies by the profile
 * weights. The flags and override fields feed the tier-override rules (pin floors, mute/shelf,
 * snooze, anomaly promotion, alert-tier floors). Optional fields are present-or-absent per
 * exactOptionalPropertyTypes — construct them by conditional spread at call sites.
 */
export interface WidgetScoringInput {
  readonly widgetId: string;
  readonly components: {
    readonly D: number;
    readonly H: number;
    readonly A: number;
    readonly V: number;
    readonly F: number;
    readonly N: number;
    readonly Q: number;
  };
  readonly pinned: boolean;
  readonly muted: boolean;
  readonly snoozedUntil?: number;
  readonly pinnedTier?: SizeTier;
  readonly deviationSigma: number;
  readonly alertTier?: 'T0' | 'T1' | 'T2' | 'T3';
  /** Cold-start template position, lower first; a deterministic tiebreak only, D-33. */
  readonly templateRank?: number;
}

/**
 * The fixed override constants (ENGINE.md Stage 5): the minimum score floor a pinned widget is
 * clamped to per tier, the shelf ceiling below which a widget is calm-shelved, and the robust-z
 * magnitude at which a deviation forces anomaly promotion regardless of base score.
 */
export interface OverrideConstants {
  readonly PIN_FLOOR: Readonly<Record<SizeTier, number>>;
  readonly SHELF_CEILING: number;
  readonly ANOMALY_SIGMA: number;
}

/** The v1 override constants, verbatim from ENGINE.md Stage 5. */
export const OVERRIDES: OverrideConstants = {
  PIN_FLOOR: { hero: 0.82, primary: 0.58, standard: 0.34, compact: 0.16, shelved: 0 },
  SHELF_CEILING: 0.16,
  ANOMALY_SIGMA: 2.5,
};

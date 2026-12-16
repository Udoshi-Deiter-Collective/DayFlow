/**
 * Per-form input contracts (FORM-02 / D-12, Pitfall 5).
 *
 * The comparator requirement is STRUCTURAL, not a shared optional: `QuantitativeInput` carries a
 * REQUIRED `comparator` (no `?`, no `| undefined` — `exactOptionalPropertyTypes` would reject
 * `comparator: undefined` anyway). Quantitative forms extend it; non-quantitative forms (status
 * list, event-based horizon strip) define their own input types that do NOT extend it and therefore
 * require no comparator. There is no `comparator?` anywhere — making it optional on any base would
 * let a quantitative form omit it and defeat the release gate.
 */

import type { Unit } from '@widgethub/core';

/**
 * How "compared to what?" is answered (DESIGN_SYSTEM.md form-selection rules: every quantitative
 * form carries a comparator). Discriminated on `kind`:
 *   - target       — a single named goal value
 *   - baseline      — a personal-baseline [lo, hi] envelope (the product's visual signature)
 *   - priorPeriod   — the same measure in a named earlier period
 *   - normative     — an external normal/healthy [lo, hi] band
 */
export type ComparatorSpec =
  | { readonly kind: 'target'; readonly value: number; readonly label: string }
  | {
      readonly kind: 'baseline';
      readonly envelope: readonly [number, number];
      readonly label: string;
    }
  | { readonly kind: 'priorPeriod'; readonly value: number; readonly period: string }
  | {
      readonly kind: 'normative';
      readonly band: readonly [number, number];
      readonly label: string;
    };

/**
 * The base every quantitative form input extends. `comparator` is REQUIRED — this single line is
 * the FORM-02 enforcement at the type level.
 */
export interface QuantitativeInput {
  readonly comparator: ComparatorSpec; // REQUIRED — no `?`, no `| undefined` (exactOptionalPropertyTypes)
  readonly label: string;
  readonly unit?: Unit | null;
}

/** Stat tile — "what is this now, and is it moving?" value + signed delta vs. a named period. */
export interface StatTileInput extends QuantitativeInput {
  readonly value: number;
  readonly delta?: number;
  readonly sparkline?: readonly number[];
}

/** Bullet — "am I on pace against a target?" actual bar + target tick + qualitative bands. */
export interface BulletInput extends QuantitativeInput {
  readonly actual: number;
  readonly max: number;
  readonly bands: readonly {
    readonly upTo: number;
    readonly tone: 'good' | 'warning' | 'serious';
  }[];
}

/** Arc meter — "how full, in a bounded range?" fill carries severity; track is a lighter ramp step. */
export interface ArcMeterInput extends QuantitativeInput {
  readonly value: number;
  readonly min: number;
  readonly max: number;
}

/** Sparkline / sparkband — "what's the shape of the recent past?" */
export interface SparklineInput extends QuantitativeInput {
  readonly series: readonly number[];
  readonly band?: readonly [number, number];
}

/** Baseline band — "is today normal?" line vs. a shaded personal-baseline envelope. */
export interface BaselineBandInput extends QuantitativeInput {
  readonly series: readonly number[];
  readonly envelope: readonly { readonly lo: number; readonly hi: number }[];
}

/** Flow / stream — "where did the quantity go?" max 7 classes, then "Other". */
export interface FlowInput extends QuantitativeInput {
  readonly classes: readonly {
    readonly name: string;
    readonly amount: number;
    readonly slot: number;
  }[];
}

/** Heat grid — "what's the pattern across a cycle?" day × hour cells, one hue light→dark. */
export interface HeatGridInput extends QuantitativeInput {
  readonly cells: readonly {
    readonly row: number;
    readonly col: number;
    readonly intensity: number;
  }[];
  readonly rows: number;
  readonly cols: number;
}

/** Hero figure — the largest number on a board, always with a comparator. */
export interface HeroInput extends QuantitativeInput {
  readonly value: number;
}

/**
 * Status list — "what needs me?" ≤ 5 rows. NON-quantitative: it does NOT extend QuantitativeInput
 * and carries no comparator (state rides on a status dot + icon + text label, never a number).
 */
export interface StatusListInput {
  readonly rows: readonly {
    readonly status: 'good' | 'warning' | 'serious' | 'critical';
    readonly label: string;
    readonly value?: string;
    readonly action?: string;
  }[];
}

/**
 * Horizon strip — "what's coming, and when?" An event-based timeline. NON-quantitative: it does NOT
 * extend QuantitativeInput (a schedule has no single compared-to measure).
 */
export interface HorizonStripInput {
  readonly events: readonly {
    readonly startsAt: number;
    readonly endsAt: number;
    readonly label: string;
  }[];
  readonly nowMs: number;
}

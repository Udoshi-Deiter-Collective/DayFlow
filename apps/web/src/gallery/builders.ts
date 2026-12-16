/**
 * The builder/twin integration SEAM (wired at the Wave-2 merge).
 *
 * Plan 02's ten form builders and `tableTwin` were written in a parallel worktree, so this module
 * started as an empty typed registry (every form rendered a "builder pending" placeholder). After
 * both worktrees merged, each entry was wired to the real `@widgethub/forms` export. Two shape
 * adaptations happen here and ONLY here:
 *
 *   1. The package builders are `(input, tier, theme, display) => FormTree`; the gallery registry is
 *      `(input, tier, display) => FormTree`. Trees are token-colored data — themes resolve when the
 *      renderer emits CSS `var()` and every builder currently ignores its theme argument — so the
 *      registry binds the representative `BUILD_THEME`. If a builder ever consumes its theme, the
 *      Plan-04 theme-matrix screenshots will catch the frozen binding immediately.
 *   2. The package `TwinModel` carries plain-string rows and a nullable state note; the gallery's
 *      `GalleryTwinModel` wants `{ text }` cells and a non-null note. `toGalleryTwin` converts
 *      losslessly (no cell is marked `numeric` because `TwinModel` does not carry alignment).
 */

import type {
  ArcMeterInput,
  BaselineBandInput,
  BulletInput,
  DisplayState,
  FlowInput,
  FormId,
  FormTree,
  HeatGridInput,
  HeroInput,
  HorizonStripInput,
  SizeTier,
  SparklineInput,
  StatTileInput,
  StatusListInput,
  TwinModel,
} from '@widgethub/forms';
import {
  arcMeter,
  baselineBand,
  bullet,
  flow,
  heatGrid,
  hero,
  horizonStrip,
  sparkline,
  statTile,
  statusList,
  tableTwin,
} from '@widgethub/forms';

/** A builder turns a typed form input + size tier + display state into a serializable FormTree. */
export type FormBuilder<TInput> = (
  input: TInput,
  tier: SizeTier,
  display: DisplayState,
) => FormTree;

/** One cell of the lossless table twin (FORM-06/D-08). `numeric` right-aligns + tabular-nums. */
export interface GalleryTwinCell {
  readonly text: string;
  readonly numeric?: boolean;
}

/** The gallery's lossless table-twin model: everything the SVG encodes, as text (D-08). */
export interface GalleryTwinModel {
  readonly caption: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly GalleryTwinCell[])[];
  /** The staleness/confidence/provisional state in words ("as of 3h ago", "forecast"). */
  readonly stateNote: string;
}

/** A twin projector turns a typed form input + display state into the lossless table model. */
export type TwinProjector<TInput> = (input: TInput, display: DisplayState) => GalleryTwinModel;

/**
 * The per-form builder registry. Entries stay optional so the FormCard keeps its typed
 * "builder pending" fallback if a form is ever unwired again.
 */
export interface FormBuilderRegistry {
  readonly statTile?: FormBuilder<StatTileInput>;
  readonly bullet?: FormBuilder<BulletInput>;
  readonly arcMeter?: FormBuilder<ArcMeterInput>;
  readonly sparkline?: FormBuilder<SparklineInput>;
  readonly baselineBand?: FormBuilder<BaselineBandInput>;
  readonly horizonStrip?: FormBuilder<HorizonStripInput>;
  readonly flow?: FormBuilder<FlowInput>;
  readonly heatGrid?: FormBuilder<HeatGridInput>;
  readonly statusList?: FormBuilder<StatusListInput>;
  readonly hero?: FormBuilder<HeroInput>;
}

/**
 * The theme bound into the registry adapters. Builders emit token-NAME colors (never resolved
 * values), and all ten currently ignore this argument — see the module doc, point 1.
 */
const BUILD_THEME = 'lumen-light';

/** The live builder map — each entry adapts the gallery's 3-arg shape to the package's 4-arg builder. */
export const FORM_BUILDERS: FormBuilderRegistry = {
  statTile: (input, tier, display) => statTile(input, tier, BUILD_THEME, display),
  bullet: (input, tier, display) => bullet(input, tier, BUILD_THEME, display),
  arcMeter: (input, tier, display) => arcMeter(input, tier, BUILD_THEME, display),
  sparkline: (input, tier, display) => sparkline(input, tier, BUILD_THEME, display),
  baselineBand: (input, tier, display) => baselineBand(input, tier, BUILD_THEME, display),
  horizonStrip: (input, tier, display) => horizonStrip(input, tier, BUILD_THEME, display),
  flow: (input, tier, display) => flow(input, tier, BUILD_THEME, display),
  heatGrid: (input, tier, display) => heatGrid(input, tier, BUILD_THEME, display),
  statusList: (input, tier, display) => statusList(input, tier, BUILD_THEME, display),
  hero: (input, tier, display) => hero(input, tier, BUILD_THEME, display),
};

/** The per-form twin-projector registry (optional entries, same rationale as the builder registry). */
export interface TwinProjectorRegistry {
  readonly statTile?: TwinProjector<StatTileInput>;
  readonly bullet?: TwinProjector<BulletInput>;
  readonly arcMeter?: TwinProjector<ArcMeterInput>;
  readonly sparkline?: TwinProjector<SparklineInput>;
  readonly baselineBand?: TwinProjector<BaselineBandInput>;
  readonly horizonStrip?: TwinProjector<HorizonStripInput>;
  readonly flow?: TwinProjector<FlowInput>;
  readonly heatGrid?: TwinProjector<HeatGridInput>;
  readonly statusList?: TwinProjector<StatusListInput>;
  readonly hero?: TwinProjector<HeroInput>;
}

/** Convert the package's plain-string `TwinModel` to the gallery's cell model (module doc, point 2). */
const toGalleryTwin = (twin: TwinModel): GalleryTwinModel => ({
  caption: twin.caption,
  columns: twin.columns,
  rows: twin.rows.map((row) => row.map((text) => ({ text }))),
  stateNote: twin.stateNote ?? '',
});

/** The live twin-projector map — `tableTwin` takes the tagged union, so each entry adds its form tag. */
export const TWIN_PROJECTORS: TwinProjectorRegistry = {
  statTile: (input, display) => toGalleryTwin(tableTwin({ form: 'stat-tile', ...input }, display)),
  bullet: (input, display) => toGalleryTwin(tableTwin({ form: 'bullet', ...input }, display)),
  arcMeter: (input, display) => toGalleryTwin(tableTwin({ form: 'arc-meter', ...input }, display)),
  sparkline: (input, display) => toGalleryTwin(tableTwin({ form: 'sparkline', ...input }, display)),
  baselineBand: (input, display) =>
    toGalleryTwin(tableTwin({ form: 'baseline-band', ...input }, display)),
  horizonStrip: (input, display) =>
    toGalleryTwin(tableTwin({ form: 'horizon-strip', ...input }, display)),
  flow: (input, display) => toGalleryTwin(tableTwin({ form: 'flow', ...input }, display)),
  heatGrid: (input, display) => toGalleryTwin(tableTwin({ form: 'heat-grid', ...input }, display)),
  statusList: (input, display) =>
    toGalleryTwin(tableTwin({ form: 'status-list', ...input }, display)),
  hero: (input, display) => toGalleryTwin(tableTwin({ form: 'hero', ...input }, display)),
};

/** True once the peer's builder for `formId` is importable (drives placeholder vs. real specimen). */
export function hasBuilder(formId: FormId): boolean {
  switch (formId) {
    case 'stat-tile':
      return FORM_BUILDERS.statTile !== undefined;
    case 'bullet':
      return FORM_BUILDERS.bullet !== undefined;
    case 'arc-meter':
      return FORM_BUILDERS.arcMeter !== undefined;
    case 'sparkline':
      return FORM_BUILDERS.sparkline !== undefined;
    case 'baseline-band':
      return FORM_BUILDERS.baselineBand !== undefined;
    case 'horizon-strip':
      return FORM_BUILDERS.horizonStrip !== undefined;
    case 'flow':
      return FORM_BUILDERS.flow !== undefined;
    case 'heat-grid':
      return FORM_BUILDERS.heatGrid !== undefined;
    case 'status-list':
      return FORM_BUILDERS.statusList !== undefined;
    case 'hero':
      return FORM_BUILDERS.hero !== undefined;
  }
}

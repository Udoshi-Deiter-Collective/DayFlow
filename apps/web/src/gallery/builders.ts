/**
 * The builder/twin integration SEAM (parallel-wave safety).
 *
 * Plan 02's ten form builders (`statTile`, `bullet`, `arcMeter`, `sparkline`, `baselineBand`,
 * `horizonStrip`, `flow`, `heatGrid`, `statusList`, `hero`) and the `tableTwin(input, display)` twin
 * projector land in the SAME wave as this gallery, in a SEPARATE worktree. They are NOT exported
 * from `@widgethub/forms` at this plan's implementation time, so a static `import { statTile }`
 * would break the vite build with an unresolved import. This module is therefore the single, thin,
 * obvious seam the orchestrator wires once both worktrees merge:
 *
 *   1. When the peer's builders are importable, replace the empty `FORM_BUILDERS` /
 *      `TWIN_PROJECTORS` maps below with the real imports (one line each) — the FormCard and
 *      TableTwinView already consume them through these maps.
 *   2. Until then, every form resolves to `undefined` here and the FormCard renders a typed
 *      placeholder specimen that still typechecks and participates in the grid (D-03 enumeration is
 *      preserved; Plan 04's matrix — which runs only after BOTH 02 and 03 complete — is the
 *      reconciliation point).
 *
 * The LOCAL `GalleryTwinModel` below is the gallery's lossless-table contract (caption + columns +
 * rows + state note). The peer's `TwinModel` is expected to be structurally compatible; the orchestrator
 * aligns the two types at merge (they describe the same lossless table twin, FORM-06/D-08).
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
 * The per-form builder registry. Currently all `undefined` — Plan 02's builders are not yet
 * importable (see module doc). The orchestrator replaces each entry with the real builder import at
 * merge; the FormCard treats `undefined` as "render the typed placeholder specimen".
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
 * The live builder map. Empty object literal until the peer's exports land — a deliberate, typed
 * placeholder registry, NOT a stub that flows fake data to the UI (the FormCard renders an explicit
 * "builder pending" specimen for a missing builder, never an empty-looking real form).
 */
export const FORM_BUILDERS: FormBuilderRegistry = {};

/** The live twin-projector map. Empty until `tableTwin` is importable (see module doc). */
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

export const TWIN_PROJECTORS: TwinProjectorRegistry = {};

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

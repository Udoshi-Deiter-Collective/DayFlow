// Public surface of @widgethub/forms. Named re-exports only (Biome noDefaultExport: error);
// type-only exports use `export type` (useExportType enforced).

export type { LadderStep, SizeTier } from './degrade/ladder.js';
// degrade/ladder — the pure, deterministic tier→step degradation function (FORM-04 / D-06).
export { LADDERS, ladder, SIZE_TIERS } from './degrade/ladder.js';
// format/age — relative-age chip, a pure port of the inspector's formatAge (FORM-05).
export { formatAge } from './format/age.js';
export type { CompactOptions } from './format/compact.js';
// format/compact — auto-compact number formatting (1,284 / 12.9K / $4.2M).
export { compact } from './format/compact.js';
// forms/types — per-form input contracts; comparator REQUIRED on every quantitative form (FORM-02).
export type {
  ArcMeterInput,
  BaselineBandInput,
  BulletInput,
  ComparatorSpec,
  FlowInput,
  HeatGridInput,
  HeroInput,
  HorizonStripInput,
  QuantitativeInput,
  SparklineInput,
  StatTileInput,
  StatusListInput,
} from './forms/types.js';
export type { DisplayState, DisplayStateArgs } from './staleness/display-state.js';
// staleness/display-state — pure DisplayState from an injected nowMs (FORM-05).
export { computeDisplayState, PROVISIONAL_OBS_THRESHOLD } from './staleness/display-state.js';
export type { FormId } from './tree/form-ids.js';
// tree/form-ids — the closed FormId union (nine forms + hero); pie/donut/dual-axis structurally absent.
export { FORM_IDS } from './tree/form-ids.js';
// tree/node — the serializable, token-colored SVG-primitive form-tree schema.
export type {
  ArcNode,
  CircleNode,
  FormNode,
  FormTree,
  GroupNode,
  LineNode,
  PathNode,
  RectNode,
  TextNode,
  TextVariant,
  TokenColor,
} from './tree/node.js';

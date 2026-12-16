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
// format/value — ported formatValue/formatConfidence (every SignalValue kind as text; FORM-06/D-08).
export { formatConfidence, formatValue } from './format/value.js';
// The ten renderables — nine Lumen forms + the hero figure (FORM-01). Pure builders → FormTree.
export { arcMeter } from './forms/arc-meter.js';
export { baselineBand } from './forms/baseline-band.js';
// forms/builder — the shared pure builder signature + mark-spec geometry constants.
export type { FormBuilder } from './forms/builder.js';
export { HERO_SCALE, MARK, STAT_TILE_BOX } from './forms/builder.js';
export { bullet } from './forms/bullet.js';
// forms/display — the UNIFORM confidence/staleness treatment (FORM-05) every builder applies.
export { applyDisplayState, isDimmed, STALE_OPACITY } from './forms/display.js';
export { flow } from './forms/flow.js';
export { heatGrid } from './forms/heat-grid.js';
export { hero } from './forms/hero.js';
export { horizonStrip } from './forms/horizon-strip.js';
export { sparkline } from './forms/sparkline.js';
export { statTile } from './forms/stat-tile.js';
export { statusList } from './forms/status-list.js';
// forms/tree-walk — pure tree utilities (find nodes by kind, collect text, read root opacity).
export {
  allColorTokens,
  allText,
  nodesOfKind,
  rootOpacity,
  textBlob,
  walk,
} from './forms/tree-walk.js';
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
// twin/table-twin — the lossless text model every form flips to (FORM-06 / D-08). Pure serializable
// data: no value a form encodes is reachable only through a chart, color, or tooltip (ACCESSIBILITY).
export type { AnyFormInput, TwinModel } from './twin/table-twin.js';
export {
  comparatorInWords,
  signalSeriesTwin,
  stateInWords,
  tableTwin,
} from './twin/table-twin.js';

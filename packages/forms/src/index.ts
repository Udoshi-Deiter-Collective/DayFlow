// Public surface of @widgethub/forms. Named re-exports only (Biome noDefaultExport: error);
// type-only exports use `export type` (useExportType enforced).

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

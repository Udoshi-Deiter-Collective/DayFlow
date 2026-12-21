export { CATEGORICAL_DARK, CATEGORICAL_LIGHT, withAccent } from './palette/categorical.js';
export {
  DIVERGING_MIDPOINT_DARK,
  DIVERGING_MIDPOINT_LIGHT,
  DIVERGING_POLE_BLUE,
  DIVERGING_POLE_RED,
} from './palette/diverging.js';
export { SEQUENTIAL_BLUE } from './palette/sequential.js';
export { STATUS, type StatusToken } from './palette/status.js';
export { instrument as EARTH_INSTRUMENT_PALETTE } from './themes/foundation.js';
export { THEME_IDS, THEMES } from './themes/index.js';
export type {
  CategoricalRamp,
  ChromeRamp,
  Hex,
  InkRamp,
  SurfacePair,
  Theme,
  ThemeId,
  ThemeMode,
} from './types.js';
export {
  CONTRAST_EXEMPT_BY_ROLE,
  type Cvd,
  contrast,
  deltaE,
  type Oklab,
  oklabOf,
  PALETTE_RULES,
  type PaletteRule,
  type RuleFinding,
  simulate,
  type ThemeValidation,
  validateTheme,
} from './validator/index.js';

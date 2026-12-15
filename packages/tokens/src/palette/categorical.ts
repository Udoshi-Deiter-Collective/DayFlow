import type { CategoricalRamp, Hex } from '../types.js';

/** DESIGN_SYSTEM.md Categorical slots, light column. Slot order is normative. */
export const CATEGORICAL_LIGHT: CategoricalRamp = [
  '#2a78d6', // 1 blue
  '#eb6834', // 2 orange
  '#1baf7a', // 3 aqua
  '#eda100', // 4 yellow
  '#e87ba4', // 5 magenta
  '#008300', // 6 green
  '#4a3aa7', // 7 violet
  '#e34948', // 8 red
];

/** DESIGN_SYSTEM.md Categorical slots, dark column. Selected, never computed (normative rule 1). */
export const CATEGORICAL_DARK: CategoricalRamp = [
  '#3987e5', // 1 blue
  '#d95926', // 2 orange
  '#199e70', // 3 aqua
  '#c98500', // 4 yellow
  '#d55181', // 5 magenta
  '#008300', // 6 green
  '#9085e9', // 7 violet
  '#e66767', // 8 red
];

/** Replace slot 1 with a theme accent, preserving slot order. */
export const withAccent = (ramp: CategoricalRamp, accent: Hex): CategoricalRamp => [
  accent,
  ramp[1],
  ramp[2],
  ramp[3],
  ramp[4],
  ramp[5],
  ramp[6],
  ramp[7],
];

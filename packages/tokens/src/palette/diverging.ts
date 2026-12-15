import type { Hex } from '../types.js';
import { SEQUENTIAL_BLUE } from './sequential.js';

/**
 * The diverging ramp runs blue to red through a neutral gray midpoint (normative rule: Diverging -
 * never a hue at the midpoint, never two cool poles). The blue pole reuses the sequential ramp's
 * darkest-but-one step; the red pole reuses the categorical red. Midpoints are the normative
 * `#f0efec` (light) and `#383835` (dark), both measured at OKLab chroma*100 below 0.6 - genuinely
 * neutral, not a tinted gray.
 */
export const DIVERGING_MIDPOINT_LIGHT: Hex = '#f0efec';
export const DIVERGING_MIDPOINT_DARK: Hex = '#383835';

/** Blue pole, shared with the sequential ramp so the two reference one value. */
export const DIVERGING_POLE_BLUE: Hex = SEQUENTIAL_BLUE[600];

/** Red pole, the categorical red (light column). */
export const DIVERGING_POLE_RED: Hex = '#e34948';

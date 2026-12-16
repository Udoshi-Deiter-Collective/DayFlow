/**
 * Hero figure (DESIGN_SYSTEM.md §"The nine forms", D-13) — the largest number on a board.
 *
 * ≥ 48 px value (the two-size hero scale is 48 or 64 px), the SAME variable UI sans as everything
 * else (no display/serif face — that would read as off-brand decoration), exactly one per view, and
 * ALWAYS a comparator (HeroInput extends QuantitativeInput → comparator is structurally required).
 * Proportional figures (via compact()); the comparator-derived line sits beneath the figure.
 */

import { compact } from '../format/compact.js';
import type { FormNode, TextNode } from '../tree/node.js';
import { comparatorPeriod, type FormBuilder, HERO_SCALE } from './builder.js';
import { applyDisplayState } from './display.js';
import { INK } from './tokens.js';
import type { HeroInput } from './types.js';

/** The comparator rendered as one line of prose ("target: 100", "baseline 80–120", "vs last week"). */
const comparatorLine = (input: HeroInput): string => {
  const c = input.comparator;
  switch (c.kind) {
    case 'target':
      return `${c.label}: ${compact(c.value)}`;
    case 'baseline':
      return `${c.label} ${compact(c.envelope[0])}–${compact(c.envelope[1])}`;
    case 'priorPeriod':
      return `${comparatorPeriod(c)}: ${compact(c.value)}`;
    case 'normative':
      return `${c.label} ${compact(c.band[0])}–${compact(c.band[1])}`;
  }
};

export const hero: FormBuilder<HeroInput> = (input, tier, _theme, display) => {
  // Hero/primary tiers render at the large figure; smaller tiers at the base figure. Always ≥ 48.
  const figureSize = tier === 'hero' || tier === 'primary' ? HERO_SCALE.large : HERO_SCALE.base;
  const width = 320;
  const height = figureSize + 72;
  const valueText = compact(input.value);

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: 16,
    y: 28,
    variant: 'label',
    fill: INK.secondary,
  };
  // The hero FIGURE — proportional figures, primary ink, explicit ≥48 px fontSize (the two-size
  // hero scale, DESIGN_SYSTEM §Type). Same UI sans as everything (no display face); the renderer
  // honors fontSize directly rather than deriving it from the type scale.
  const figure: TextNode = {
    kind: 'text',
    content: valueText,
    x: 16,
    y: 28 + figureSize,
    variant: 'value',
    fill: INK.primary,
    fontSize: figureSize,
  };
  const comparator: TextNode = {
    kind: 'text',
    content: comparatorLine(input),
    x: 16,
    y: 28 + figureSize + 24,
    variant: 'label',
    fill: INK.secondary,
  };

  const root: FormNode = {
    kind: 'group',
    children: [label, figure, comparator],
  };
  const treeRoot = applyDisplayState(root, display, { chipX: 16, chipBaseY: height - 6 });

  return {
    formId: 'hero',
    width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${valueText} (${comparatorLine(input)})`,
  };
};

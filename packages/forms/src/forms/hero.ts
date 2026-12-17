/**
 * Hero figure (DESIGN.md §"The nine forms", D-13) — the largest number on a board.
 *
 * ≥ 48 px value (48 or 64 px two-size hero scale), Source Sans 3 semibold proportional figures,
 * mandatory comparator caption, and dedicated non-overlapping footer band for state chips.
 */

import { compact } from '../format/compact.js';
import type { FormNode, TextNode } from '../tree/node.js';
import { comparatorPeriod, type FormBuilder, HERO_SCALE } from './builder.js';
import { applyDisplayState, displayFooterHeight } from './display.js';
import { INK } from './tokens.js';
import type { HeroInput } from './types.js';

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
  const figureSize = tier === 'hero' || tier === 'primary' ? HERO_SCALE.large : HERO_SCALE.base;
  const footerH = displayFooterHeight(display);
  const width = 320;
  const baseHeight = figureSize + 72;
  const height = baseHeight + footerH;
  const valueText = compact(input.value);

  const label: TextNode = {
    kind: 'text',
    content: input.label,
    x: 16,
    y: 24,
    variant: 'label',
    fill: INK.secondary,
  };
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
  const treeRoot = applyDisplayState(root, display, {
    chipX: 16,
    chipBaseY: baseHeight + 10,
  });

  return {
    formId: 'hero',
    width,
    height,
    root: treeRoot,
    ariaLabel: `${input.label}: ${valueText} (${comparatorLine(input)})`,
  };
};

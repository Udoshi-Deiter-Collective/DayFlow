/**
 * The serializable form-tree schema (D-04 / D-05, ADR-0003).
 *
 * A `FormTree` is a declarative, platform-agnostic description of a rendered form made of SVG
 * primitives. The thin React renderer (Plan 03) walks it; this package never touches React or the
 * DOM. The tree is pure DATA:
 *   - every geometric attribute is a plain `number` (no units baked in — the renderer maps to px),
 *   - every color is a TOKEN NAME string (e.g. `--df-cat-1`, `--df-ink-primary`, `--df-status-good`),
 *     NEVER a raw hex — the renderer resolves it to a CSS `var()` of that token so a raw color
 *     cannot enter the SVG via the tree (T-03-01),
 *   - there are no function-valued fields, class instances, or Date objects, so a round-trip through
 *     `JSON.parse(JSON.stringify(tree))` deep-equals the original.
 */

import type { FormId } from './form-ids.js';

/** A design-token name (e.g. `--df-cat-1`). The renderer resolves it via CSS `var()`. Never a raw hex. */
export type TokenColor = string;

/** The role a text node plays, so the renderer can pick the ink token and type scale. */
export type TextVariant = 'value' | 'label' | 'axis' | 'legend' | 'chip';

/** A group of child nodes with an optional SVG transform (e.g. `translate(4 8)`). */
export interface GroupNode {
  readonly kind: 'group';
  readonly children: readonly FormNode[];
  readonly transform?: string;
  /** Group-level opacity — the FORM-05 stale/error treatment dims the whole form root to 0.6. */
  readonly opacity?: number;
}

/** A rounded-or-square rectangle mark (bar/column bodies, bands, cells). */
export interface RectNode {
  readonly kind: 'rect';
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fill: TokenColor;
  readonly radius?: number;
  /** Round only the data-end corners while keeping a square baseline (DESIGN.md §4 Marks). */
  readonly roundedEnd?: 'right' | 'top';
  readonly opacity?: number;
}

/** A straight line (baselines, target ticks, axis rules, data lines). */
export interface LineNode {
  readonly kind: 'line';
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly stroke: TokenColor;
  readonly strokeWidth: number;
  /** Dash pattern is permitted ONLY on forecast DATA lines (never on gridlines). */
  readonly dashed?: boolean;
  readonly opacity?: number;
}

/** A path (sparklines, flow ribbons, area washes). The `d` attribute is a plain string of numbers. */
export interface PathNode {
  readonly kind: 'path';
  readonly d: string;
  readonly stroke?: TokenColor;
  readonly strokeWidth?: number;
  readonly fill?: TokenColor;
  readonly dashed?: boolean;
  readonly opacity?: number;
}

/** A circle (end-dots / markers). Separation is a surface ring applied by the renderer. */
export interface CircleNode {
  readonly kind: 'circle';
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly fill: TokenColor;
  readonly opacity?: number;
}

/** A text node. `content` is already-escaped-by-React plain text; identity rides on a mark beside it. */
export interface TextNode {
  readonly kind: 'text';
  readonly content: string;
  readonly x: number;
  readonly y: number;
  readonly variant: TextVariant;
  readonly fill?: TokenColor;
  /**
   * Horizontal text alignment. SVG's default is 'start' (text drawn rightward from x). Right-edge
   * values/actions MUST set 'end' so they are not clipped by the viewBox (CR-01). When absent the
   * renderer emits no text-anchor and SVG's 'start' default applies.
   */
  readonly anchor?: 'start' | 'middle' | 'end';
  /**
   * An explicit font-size override in px, used ONLY by the hero figure (the two-size scale is 48 or
   * 64 px, DESIGN.md §Type). When absent the renderer derives size from `variant` + the type
   * scale. Keeping it on the node (not a transform string) makes the hero's ≥48 px scale first-class,
   * serializable, testable data.
   */
  readonly fontSize?: number;
}

/** An arc segment for the arc meter. Angles in degrees; the renderer builds the arc `d`. */
export interface ArcNode {
  readonly kind: 'arc';
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly startAngle: number;
  readonly endAngle: number;
  readonly thickness: number;
  readonly stroke: TokenColor;
  readonly opacity?: number;
}

/** The discriminated union of SVG-primitive node kinds the renderer walks. */
export type FormNode = GroupNode | RectNode | LineNode | PathNode | CircleNode | TextNode | ArcNode;

/** A complete, serializable render description for one form at one size. */
export interface FormTree {
  readonly formId: FormId;
  readonly width: number;
  readonly height: number;
  readonly root: FormNode;
  readonly ariaLabel: string;
}

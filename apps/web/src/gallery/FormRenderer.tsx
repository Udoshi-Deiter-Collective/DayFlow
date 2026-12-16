/**
 * FormRenderer — the thin React→SVG binding for the nine-form grammar (D-05 consumer side).
 *
 * `packages/forms` is pure TS with zero React/DOM: it produces a serializable `FormTree` of SVG
 * primitives whose colours are design-token NAMES (the Lumen `wh` custom properties), never raw hex
 * (packages/forms/src/tree/node.ts). This renderer is the one place that touches React. It
 * recursively walks `tree.root` and emits the corresponding React SVG element per node kind,
 * resolving every token name to a CSS variable reference so a raw colour can never enter the SVG
 * through the tree (T-03-09).
 *
 * Safety (T-03-09): this renderer uses NO raw-HTML sink. Text content is passed as React children,
 * which React auto-escapes — a `content` string carrying "<script>" renders as literal text, never
 * as markup. The only computed-string attribute is the SVG path `d`, which this renderer builds from
 * numeric node fields (arc geometry); it never interpolates caller text into `d`.
 *
 * Accessibility: the <svg> gets `role="img"` and `aria-label={tree.ariaLabel}` so the mark has a
 * non-visual name. The table twin (TableTwinView) remains the lossless a11y backbone (FORM-06);
 * the label here is the short name of the figure, not its full content.
 */

import type { ArcNode, FormNode, FormTree, TextVariant, TokenColor } from '@widgethub/forms';
import type { JSX } from 'react';

/** Resolve a design-token NAME from the tree to a CSS `var(...)` reference (T-03-09). */
function colorVar(token: TokenColor): string {
  return `var(${token})`;
}

/** Degrees → radians, for the arc-meter geometry. */
const DEG = Math.PI / 180;

/**
 * Build an SVG arc `d` for an {@link ArcNode}. The arc is a ring segment of the given `thickness`
 * swept from `startAngle` to `endAngle` (degrees, measured clockwise from 3 o'clock in SVG's
 * y-down space). We stroke a single mid-radius path and let `stroke-width` give it thickness, which
 * matches the DESIGN.md arc-meter mark (a 2px-plus round-cap ring, not a filled wedge). Angles
 * are plain numbers from the tree; no caller text ever reaches this string.
 */
function arcPath(node: ArcNode): string {
  const { cx, cy, radius, startAngle, endAngle } = node;
  const sweep = endAngle - startAngle;
  const x1 = cx + radius * Math.cos(startAngle * DEG);
  const y1 = cy + radius * Math.sin(startAngle * DEG);
  const x2 = cx + radius * Math.cos(endAngle * DEG);
  const y2 = cy + radius * Math.sin(endAngle * DEG);
  const largeArc = Math.abs(sweep) > 180 ? 1 : 0;
  const sweepFlag = sweep >= 0 ? 1 : 0;
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} ${sweepFlag} ${x2} ${y2}`;
}

/**
 * Map a {@link TextVariant} to a CSS class so gallery.css owns the type scale and ink role. The
 * renderer never sets a font size inline — the DESIGN.md type scale lives in CSS tokens/classes —
 * EXCEPT a node's explicit `fontSize` override: the hero figure's 48/64 px two-size scale
 * (node.ts) rides on the node as first-class data, and the `text` case emits it directly (WR-01).
 */
function textClass(variant: TextVariant): string {
  return `wh-form-text wh-form-text--${variant}`;
}

/** Recursively render one {@link FormNode} to a React SVG element. `key` keys sibling arrays. */
function renderNode(node: FormNode, key: number): JSX.Element {
  switch (node.kind) {
    case 'group':
      return (
        <g key={key} transform={node.transform}>
          {node.children.map((child, i) => renderNode(child, i))}
        </g>
      );
    case 'rect':
      return (
        <rect
          key={key}
          x={node.x}
          y={node.y}
          width={node.width}
          height={node.height}
          rx={node.radius}
          fill={colorVar(node.fill)}
          opacity={node.opacity}
        />
      );
    case 'line':
      return (
        <line
          key={key}
          x1={node.x1}
          y1={node.y1}
          x2={node.x2}
          y2={node.y2}
          stroke={colorVar(node.stroke)}
          strokeWidth={node.strokeWidth}
          strokeLinecap="round"
          strokeDasharray={node.dashed === true ? '4 3' : undefined}
          opacity={node.opacity}
        />
      );
    case 'path':
      return (
        <path
          key={key}
          d={node.d}
          stroke={node.stroke !== undefined ? colorVar(node.stroke) : undefined}
          strokeWidth={node.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill={node.fill !== undefined ? colorVar(node.fill) : 'none'}
          strokeDasharray={node.dashed === true ? '4 3' : undefined}
          opacity={node.opacity}
        />
      );
    case 'circle':
      return (
        <circle
          key={key}
          cx={node.cx}
          cy={node.cy}
          r={node.r}
          fill={colorVar(node.fill)}
          opacity={node.opacity}
        />
      );
    case 'text':
      return (
        <text
          key={key}
          x={node.x}
          y={node.y}
          className={textClass(node.variant)}
          textAnchor={node.anchor}
          fontSize={node.fontSize}
          fill={node.fill !== undefined ? colorVar(node.fill) : undefined}
        >
          {/* React auto-escapes children — the one safe sink for tree-supplied strings (T-03-09). */}
          {node.content}
        </text>
      );
    case 'arc':
      return (
        <path
          key={key}
          d={arcPath(node)}
          stroke={colorVar(node.stroke)}
          strokeWidth={node.thickness}
          strokeLinecap="round"
          fill="none"
          opacity={node.opacity}
        />
      );
  }
}

export interface FormRendererProps {
  readonly tree: FormTree;
}

/**
 * Render a {@link FormTree} to an `<svg>`. The viewBox is the tree's intrinsic `width`×`height`;
 * CSS (gallery.css) sizes the element in its tier footprint. `role="img"` + `aria-label` name the
 * mark; the lossless detail lives in the flip-to-twin table.
 */
export function FormRenderer({ tree }: FormRendererProps): JSX.Element {
  return (
    <svg
      className="wh-form-svg"
      viewBox={`0 0 ${tree.width} ${tree.height}`}
      width={tree.width}
      height={tree.height}
      role="img"
      aria-label={tree.ariaLabel}
      preserveAspectRatio="xMidYMid meet"
    >
      {renderNode(tree.root, 0)}
    </svg>
  );
}

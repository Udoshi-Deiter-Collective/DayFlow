/**
 * FormView — the thin React→SVG binding for the nine-form grammar (D-05 consumer side).
 *
 * `packages/forms` is pure TS with zero React/DOM: it produces a serializable `FormTree` of SVG
 * primitives whose colours are design-token NAMES (`--df-*`), never raw hex. This renderer walks
 * `tree.root` and emits React SVG elements resolving every token name via `var(...)`.
 *
 * Shared by the gallery and the workspace (moved from apps/web/src/gallery in 05-02). The paired
 * typography, including the hero `:not([font-size])` cascade fix, lives in `forms.css`; import
 * `@dayflow/ui/forms.css` wherever a FormView renders (research Pitfall 9).
 *
 * Privacy Curtain (TUNE-04, 05-25): `masked` is the renderer half of the structural redaction
 * contract in `privacy/redact.ts`. Every `<text>` glyph is replaced by `MASK` and hidden from the
 * accessibility tree, and the svg's accessible name becomes "Hidden by Privacy Curtain". Geometry is
 * untouched, so a curtained card keeps its exact shape and the board does not reflow on toggle.
 */

import type {
  ArcNode,
  FormNode,
  FormTree,
  RectNode,
  TextVariant,
  TokenColor,
} from '@dayflow/forms';
import type { JSX } from 'react';
import { MASK } from '../privacy/redact.js';

/** The accessible name of anything the Privacy Curtain hides. */
export const CURTAIN_LABEL = 'Hidden by Privacy Curtain';

/** Resolve a design-token NAME from the tree to a CSS `var(...)` reference (T-03-09). */
function colorVar(token: TokenColor): string {
  return `var(${token})`;
}

/** Degrees → radians, for the arc-meter geometry. */
const DEG = Math.PI / 180;

/** Build an SVG arc `d` for an {@link ArcNode}. */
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
 * Build a rectangle path with a square baseline and rounded data end (DESIGN.md §4 Marks:
 * "square baselines and 4px data ends").
 */
function roundedEndRectPath(node: RectNode): string {
  const { x, y, width, height } = node;
  const r = Math.max(0, Math.min(node.radius ?? 0, width, height / 2));
  if (node.roundedEnd === 'top') {
    const rt = Math.max(0, Math.min(node.radius ?? 0, width / 2, height));
    return `M ${x} ${y + height} L ${x} ${y + rt} Q ${x} ${y} ${x + rt} ${y} L ${x + width - rt} ${y} Q ${x + width} ${y} ${x + width} ${y + rt} L ${x + width} ${y + height} Z`;
  }
  return `M ${x} ${y} L ${x + width - r} ${y} Q ${x + width} ${y} ${x + width} ${y + r} L ${x + width} ${y + height - r} Q ${x + width} ${y + height} ${x + width - r} ${y + height} L ${x} ${y + height} Z`;
}

function textClass(variant: TextVariant): string {
  return `df-form-text df-form-text--${variant}`;
}

/** Recursively render one {@link FormNode} to a React SVG element. */
function renderNode(node: FormNode, key: number, masked: boolean): JSX.Element {
  switch (node.kind) {
    case 'group':
      return (
        <g key={key} transform={node.transform} opacity={node.opacity}>
          {node.children.map((child, i) => renderNode(child, i, masked))}
        </g>
      );
    case 'rect':
      if (node.roundedEnd !== undefined && node.width > 0 && node.height > 0) {
        return (
          <path
            key={key}
            d={roundedEndRectPath(node)}
            fill={colorVar(node.fill)}
            opacity={node.opacity}
          />
        );
      }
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
          aria-hidden={masked ? 'true' : undefined}
        >
          {masked ? MASK : node.content}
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

export interface FormViewProps {
  readonly tree: FormTree;
  /** Privacy Curtain: mask every glyph and the accessible name; keep the geometry. */
  readonly masked?: boolean;
}

export function FormView({ tree, masked = false }: FormViewProps): JSX.Element {
  return (
    <svg
      className="df-form-svg"
      data-form-svg={tree.formId}
      viewBox={`0 0 ${tree.width} ${tree.height}`}
      width={tree.width}
      height={tree.height}
      role="img"
      aria-label={masked ? CURTAIN_LABEL : tree.ariaLabel}
      data-masked={masked ? 'true' : undefined}
      preserveAspectRatio="xMidYMid meet"
    >
      {renderNode(tree.root, 0, masked)}
    </svg>
  );
}

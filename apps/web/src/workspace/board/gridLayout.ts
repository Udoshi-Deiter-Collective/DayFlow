/**
 * The salience grid as a pure projection of the engine snapshot (BOARD-01, BOARD-02, research
 * Pattern 6). The engine already solved every breakpoint; this module picks the breakpoint for the
 * grid's own container width and turns each `PlacedWidget` into explicit CSS grid lines.
 *
 * DOM order is the salience order, always (C2): items come out in `snapshot.order`, and the visual
 * position comes only from the explicit lines, so a raster-sorted placement list never reorders the
 * DOM. Shelved ids are left out; the calm shelf strip renders them (D-16, 05-20).
 */

import type { SizeTier } from '@dayflow/core';
import { colsForWidth, scaleSpan, TIER_SPECS } from '@dayflow/core';
import type { RankedBoardSnapshot } from '../state/boardEnginePort';

export type GridCols = 12 | 8 | 4 | 2 | 1;

/** The five engine breakpoints, widest first. */
export const GRID_COLS: readonly GridCols[] = [12, 8, 4, 2, 1];

export interface GridItem {
  readonly id: string;
  readonly tier: SizeTier;
  readonly gridColumn: string;
  readonly gridRow: string;
}

/**
 * Column count for a container width. The 1-column form is context-selected (ENGINE.md Stage 5):
 * `narrowSingle` asks for it where a two-column grid would be too cramped (a narrow Orbit card).
 */
export const pickBreakpoint = (widthPx: number, opts?: { narrowSingle?: boolean }): GridCols => {
  const width = Number.isFinite(widthPx) ? Math.max(0, widthPx) : 0;
  const cols = colsForWidth(width);
  return opts?.narrowSingle === true && cols === 2 ? 1 : cols;
};

const lines = (start: number | 'auto', span: number): string =>
  `${start === 'auto' ? 'auto' : start + 1} / span ${span}`;

const TIER_SPEC_BY_TIER = new Map(TIER_SPECS.map((s) => [s.tier, s] as const));

/** Tier footprint on `cols` columns, for a board ranked without an engine layout (the stub). */
const tierFootprint = (tier: SizeTier, cols: GridCols): { colSpan: number; rowSpan: number } => {
  const spec = TIER_SPEC_BY_TIER.get(tier);
  return spec === undefined
    ? { colSpan: 1, rowSpan: 1 }
    : { colSpan: scaleSpan(spec.colSpan12, cols), rowSpan: spec.rowSpan };
};

/**
 * Grid items for one breakpoint, in salience order, shelved ids excluded.
 *
 * - Placed by the engine: explicit lines from the solved placement.
 * - On a live layout but not yet solved (a Watch added since the last tick, which the projection
 *   appends to the end of the order): a compact 1×1 tile, auto-placed.
 * - No engine layout at all (stub ranking while the engine boots or after it failed): the tier's
 *   own footprint, auto-placed, so the hero still reads as the hero.
 */
export const gridItemsFor = (
  snapshot: RankedBoardSnapshot,
  cols: GridCols,
): readonly GridItem[] => {
  const byId = new Map(snapshot.items.map((i) => [i.id, i] as const));
  const shelved = new Set(snapshot.shelvedIds ?? []);
  const layout = snapshot.byBreakpoint?.find((bp) => bp.cols === cols);
  const placements = new Map((layout?.placements ?? []).map((p) => [p.widgetId, p] as const));
  const order = snapshot.order ?? snapshot.items.map((i) => i.id);
  const seen = new Set<string>();
  const out: GridItem[] = [];

  for (const id of order) {
    const item = byId.get(id);
    if (item === undefined || seen.has(id)) continue;
    seen.add(id);
    if (item.tier === 'shelved' || shelved.has(id)) continue;
    const placed = placements.get(id);
    if (placed !== undefined) {
      out.push({
        id,
        tier: item.tier,
        gridColumn: lines(placed.col, placed.colSpan),
        gridRow: lines(placed.row, placed.rowSpan),
      });
      continue;
    }
    const { colSpan, rowSpan } =
      layout === undefined ? tierFootprint(item.tier, cols) : { colSpan: 1, rowSpan: 1 };
    out.push({
      id,
      tier: item.tier,
      gridColumn: lines('auto', colSpan),
      gridRow: lines('auto', rowSpan),
    });
  }
  return out;
};

/**
 * The salience grid (BOARD-01/02, D-30, D-11): the Orbit card's second face. Tiles are placed by
 * the engine's solved layout for the breakpoint that fits this grid's own width (container, not
 * viewport, so 200% zoom naturally drops to fewer columns), and they are emitted in salience order,
 * so DOM and accessibility order equal the engine order at every breakpoint.
 *
 * Shelved entries are not rendered here; the calm shelf strip (05-20) owns them. The fullscreen
 * variant sits in a centered max-width canvas, matching the Tune Board's 1360 px panel (D-11).
 *
 * Loaded lazily from its own chunk: the form builders stay out of the workspace chunk until a user
 * actually shows the grid.
 */

import '@dayflow/ui/forms.css';
import './board.css';
import { type JSX, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RankedBoardSnapshot } from '../state/boardEnginePort';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { BoardTile } from './BoardTile';
import { type GridCols, gridItemsFor, pickBreakpoint } from './gridLayout';

/** Below this card width a two-column grid is too cramped to read; use one column. */
const NARROW_CARD_PX = 360;

export interface BoardGridProps {
  readonly entries: readonly RankedWatchEntry[];
  readonly snapshot: RankedBoardSnapshot;
  readonly variant: 'card' | 'fullscreen';
}

const colsFor = (width: number, variant: BoardGridProps['variant']): GridCols =>
  pickBreakpoint(width, { narrowSingle: variant === 'card' && width < NARROW_CARD_PX });

export function BoardGrid({ entries, snapshot, variant }: BoardGridProps): JSX.Element {
  const { coreTuning } = useBoard();
  const lens = coreTuning.attention.horizonLens;
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [cols, setCols] = useState<GridCols>(4);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (el === null) return;
    const measure = (width: number): void => setCols(colsFor(width, variant));
    measure(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((records) => {
      const record = records[records.length - 1];
      if (record !== undefined) measure(record.contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [variant]);

  const entryById = useMemo(() => new Map(entries.map((e) => [e.watch.id, e] as const)), [entries]);
  const items = useMemo(
    () => gridItemsFor(snapshot, cols).filter((item) => entryById.has(item.id)),
    [snapshot, cols, entryById],
  );
  const version = snapshot.version ?? 0;

  const grid = (
    <section
      className="df-grid"
      aria-label="Board, in order of importance"
      data-cols={cols}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
    >
      {items.map((item) => {
        const entry = entryById.get(item.id);
        return entry === undefined ? null : (
          <BoardTile
            key={item.id}
            entry={entry}
            item={item}
            version={version}
            now={snapshot.computedAt}
            lens={lens}
          />
        );
      })}
      {items.length === 0 ? (
        <p className="df-grid__empty">Nothing needs you on this board right now.</p>
      ) : null}
    </section>
  );

  return (
    <div
      ref={rootRef}
      className={
        variant === 'fullscreen' ? 'df-grid-canvas df-grid-host' : 'df-grid-host df-grid-host--card'
      }
    >
      {grid}
    </div>
  );
}

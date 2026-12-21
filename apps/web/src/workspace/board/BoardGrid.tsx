/**
 * The salience grid (BOARD-01/02, D-30, D-11): the Orbit card's second face. Tiles are placed by
 * the engine's solved layout for the breakpoint that fits this grid's own width (container, not
 * viewport, so 200% zoom naturally drops to fewer columns), and they are emitted in salience order,
 * so DOM and accessibility order equal the engine order at every breakpoint.
 *
 * Shelved entries are not tiles: the calm shelf strip below the grid (05-20, D-16) lists them, from
 * the same split the Orbit's shelf ring and the header chip use, so all three agree. The fullscreen
 * variant sits in a centered max-width canvas, matching the Tune Board's 1360 px panel (D-11).
 *
 * Loaded lazily from its own chunk: the form builders stay out of the workspace chunk until a user
 * actually shows the grid.
 */

import '@dayflow/ui/forms.css';
import './board.css';
import {
  type FocusEvent,
  type JSX,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { splitOrbitEntries } from '../orbit/orbitLayout';
import { useOptionalScenarios } from '../scenarios/scenariosStore';
import type { RankedBoardSnapshot } from '../state/boardEnginePort';
import type { RankedWatchEntry } from '../state/boardModel';
import { useBoard } from '../state/boardStore';
import { BoardTile } from './BoardTile';
import { CalmShelf } from './CalmShelf';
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
  const { coreTuning, shelvedEntries } = useBoard();
  const scenarios = useOptionalScenarios();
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

  const scopedShelved = useMemo(
    () => (scenarios === null ? shelvedEntries : scenarios.filterEntries(shelvedEntries)),
    [scenarios, shelvedEntries],
  );
  // One definition of the shelf for the strip, the Orbit ring and the header chip (D-16).
  const split = useMemo(() => splitOrbitEntries(entries, scopedShelved), [entries, scopedShelved]);
  const entryById = useMemo(
    () => new Map(split.board.map((e) => [e.watch.id, e] as const)),
    [split],
  );
  const items = useMemo(
    () => gridItemsFor(snapshot, cols).filter((item) => entryById.has(item.id)),
    [snapshot, cols, entryById],
  );
  const version = snapshot.version ?? 0;

  // When an action takes the focused tile off the grid (snooze, shelve, mute), keyboard focus
  // moves to the tile now in its place instead of falling to <body> (WCAG 2.4.3).
  const lastFocusRef = useRef<{ readonly id: string; readonly index: number } | null>(null);
  const onFocusIn = useCallback(
    (event: FocusEvent<HTMLElement>): void => {
      const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-widget-id]');
      const id = tile?.getAttribute('data-widget-id') ?? null;
      if (id === null) return;
      lastFocusRef.current = { id, index: items.findIndex((item) => item.id === id) };
    },
    [items],
  );
  useLayoutEffect(() => {
    const last = lastFocusRef.current;
    if (last === null || items.some((item) => item.id === last.id)) return;
    lastFocusRef.current = null;
    const active = typeof document === 'undefined' ? null : document.activeElement;
    if (active !== null && active !== document.body) return;
    const host = rootRef.current;
    const tilesNow = Array.from(host?.querySelectorAll<HTMLElement>('.df-tile') ?? []);
    const next =
      tilesNow[Math.min(Math.max(last.index, 0), tilesNow.length - 1)] ??
      host?.querySelector<HTMLElement>('.df-calm-shelf__toggle') ??
      null;
    next?.focus({ preventScroll: true });
  }, [items]);

  const grid = (
    <section
      className="df-grid"
      aria-label="Board, in order of importance"
      data-cols={cols}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
      onFocus={onFocusIn}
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
      <CalmShelf entries={split.shelf} now={snapshot.computedAt} />
    </div>
  );
}

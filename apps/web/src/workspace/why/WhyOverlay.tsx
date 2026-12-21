/**
 * The board-wide Why overlay (BOARD-04, D-15, DF-042): hold `?` to see, for every widget on the
 * board, its rank, its salience score and the term that dominates it; let go to hide it. `W`
 * latches it open until `W` or Escape (or "Show why for the whole board" in ⌘K).
 *
 * One component for both views, mounted once by WorkspaceApp: a fixed panel whose ordered list is
 * the board in salience order (the same `splitOrbitEntries(...).board` the grid, the Orbit and the
 * In-orbit list show), plus small badges that BoardTile and OrbitStageIsland draw on each widget
 * from the same store snapshot. The panel carries the accessible content; the badges are visual.
 *
 * While it is open the board does not move: the store raises ADR-0014 'why-overlay' and holds the
 * engine's focus lock. Arrow keys move through the rows; a row opens that widget's Why popover.
 * Row text comes only from the engine's numbers and the fixed term labels (T-05-22-02).
 *
 * Privacy Curtain (TUNE-04, 05-25): a curtained Watch's row shows MASK for its name and is named
 * after "Hidden watch".
 */

import './why.css';
import { MASK } from '@dayflow/ui';
import { type JSX, type KeyboardEvent, useEffect, useId, useMemo, useRef } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { HIDDEN_WATCH, isCurtained } from '../privacy/curtain';
import { useBoard } from '../state/boardStore';
import { useWhyOverlay, whyOverlayStore, whyRowText } from './whyOverlayStore';

export function WhyOverlay(): JSX.Element | null {
  const { state, mode, rows } = useWhyOverlay();
  const dispatch = useDispatch();
  const { state: board } = useBoard();
  const curtainOn = board.tuning.privacy;
  // Row ids are Watch ids; Hub signals are not Watches and are never curtained here.
  const hiddenIds = useMemo(
    () => new Set(board.w.filter((w) => isCurtained(w, curtainOn)).map((w) => w.id)),
    [board.w, curtainOn],
  );
  const headingId = useId();
  const listRef = useRef<HTMLOListElement | null>(null);
  const focused = Math.min(state.focusedIndex, Math.max(rows.length - 1, 0));

  // Arrow keys move the focused row; keep DOM focus on it while focus is inside the list.
  useEffect(() => {
    const list = listRef.current;
    if (list === null || !list.contains(document.activeElement)) return;
    list.querySelectorAll<HTMLElement>('.df-why-overlay__row')[focused]?.focus();
  }, [focused]);

  if (!state.open) return null;

  const onKeyDown = (event: KeyboardEvent<HTMLOListElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') whyOverlayStore.next();
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') whyOverlayStore.prev();
    else return;
    event.preventDefault();
    // J/K and the tile toolbars never see the arrows meant for this list.
    event.stopPropagation();
  };

  const hint = mode === 'hold' ? 'Let go of ? to hide this.' : 'Press W or Escape to hide this.';

  return (
    <section
      className="df-why-overlay"
      aria-labelledby={headingId}
      data-why-mode={mode ?? undefined}
      data-redacted={state.redacted ? 'true' : undefined}
    >
      <header className="df-why-overlay__head">
        <h2 className="df-why-overlay__title" id={headingId}>
          Why this order
        </h2>
        {mode === 'latched' ? (
          <button
            type="button"
            className="df-bento-pill-btn df-why-overlay__close"
            data-action="why:overlay-close"
            onClick={() => dispatch('why:overlay-close', { source: 'button' })}
          >
            Hide
          </button>
        ) : null}
      </header>
      <p className="df-why-overlay__hint">{hint}</p>
      {rows.length === 0 ? (
        <p className="df-why-overlay__hint">Nothing is on your board yet.</p>
      ) : (
        // Arrow keys move between the rows (one tab stop); each row is a button.
        <ol ref={listRef} className="df-why-overlay__list" onKeyDown={onKeyDown}>
          {rows.map((row, index) => {
            const masked = hiddenIds.has(row.id);
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className="df-why-overlay__row df-ws-tabular"
                  data-why-row-id={row.id}
                  data-action="why:explain"
                  data-masked={masked ? 'true' : undefined}
                  aria-label={masked ? whyRowText({ ...row, name: HIDDEN_WATCH }) : undefined}
                  aria-current={index === focused ? 'true' : undefined}
                  tabIndex={index === focused ? 0 : -1}
                  onClick={() => dispatch('why:explain', { targetId: row.id, source: 'button' })}
                >
                  {whyRowText(masked ? { ...row, name: MASK } : row)}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

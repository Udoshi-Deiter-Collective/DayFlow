import './narration.css';
import { type JSX, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { getCalmState } from '../engine/calmState';
import type { LiveBoardEnginePort } from '../state/boardEnginePort';
import { useBoard } from '../state/boardStore';
import { createReflowTracker, type NarrationModel, type ReflowTracker } from './reflowNarration';

/**
 * One reflow tracker per live engine port (module-level external store), so the Overview card, its
 * grid face and the fullscreen view share one narration and `board:undo-reflow` can reach the chip's
 * layout from the action layer.
 */
const trackers = new WeakMap<LiveBoardEnginePort, ReflowTracker>();

export const reflowTrackerFor = (port: LiveBoardEnginePort): ReflowTracker => {
  const known = trackers.get(port);
  if (known !== undefined) return known;
  const tracker = createReflowTracker({
    source: port,
    calm: getCalmState(port),
    setTimer: (fn, ms) => globalThis.setTimeout(fn, ms),
    clearTimer: (h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>),
  });
  trackers.set(port, tracker);
  return tracker;
};

const noSubscribe = (): (() => void) => () => {};
const noModel = (): NarrationModel => null;

/**
 * BOARD-09 / PRD §12.3: the first time the engine reorders the board it says so in place, once per
 * profile, with [Why?] and [Keep it still]. Later reorders leave a quiet "Board updated · Undo"
 * chip for 30 s (BOARD-05 layout undo).
 *
 * Deliberately not a live region: ticks must not be announced. It renders in the stage's head row,
 * before the stage in the DOM, so keyboard and screen-reader users reach it first on their way into
 * the board, and it never covers a node, a satellite or a tile.
 */
export function ReflowNarration(): JSX.Element | null {
  const { livePort, entries, shelvedEntries, coreTuning } = useBoard();
  const alreadyStill = coreTuning.attention.sensory === 'still';
  const dispatch = useDispatch();
  const tracker = livePort === null ? null : reflowTrackerFor(livePort);

  const names = useMemo(() => {
    const byId = new Map<string, string>();
    for (const e of [...entries, ...shelvedEntries]) byId.set(e.watch.id, e.watch.name);
    return (id: string): string => byId.get(id) ?? 'A Watch';
  }, [entries, shelvedEntries]);
  useEffect(() => {
    tracker?.setNames(names);
  }, [tracker, names]);

  const model = useSyncExternalStore(
    tracker ? tracker.subscribe : noSubscribe,
    tracker ? tracker.getModel : noModel,
    noModel,
  );
  if (tracker === null || model === null) return null;

  if (model.kind === 'chip') {
    return (
      <div className="df-narration-slot">
        <button
          type="button"
          className="df-narration-chip"
          data-action="board:undo-reflow"
          title="Undo the last board reorder"
          onClick={() => dispatch('board:undo-reflow', { source: 'button' })}
        >
          {model.text} · Undo
        </button>
      </div>
    );
  }

  const { targetId } = model;
  return (
    <div className="df-narration-slot">
      <div className="df-narration" role="note" aria-label="Your board reordered itself">
        <p className="df-narration__text">{model.text}</p>
        <div className="df-narration__actions">
          <button
            type="button"
            className="df-bento-pill-btn"
            data-action="widget:open"
            onClick={() => {
              tracker.dismiss();
              dispatch('widget:open', { targetId, source: 'button' });
            }}
          >
            Why?
          </button>
          <button
            type="button"
            className="df-bento-pill-btn"
            data-action="board:keep-still"
            onClick={() => {
              tracker.dismiss();
              // The action toggles; here the user asked for stillness, so never turn it off.
              if (!alreadyStill) dispatch('board:keep-still', { source: 'button' });
            }}
          >
            Keep it still
          </button>
          <button type="button" className="df-bento-pill-btn" onClick={() => tracker.dismiss()}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}

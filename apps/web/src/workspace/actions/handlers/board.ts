import type { BoardActionId } from '@dayflow/ui';
import { reflowTrackerFor } from '../../board/ReflowNarration';
import { shelfFocusRequest } from '../../board/shelfFocus';
import { motionFreeze } from '../../orbit/motionFreeze';
import { splitOrbitEntries } from '../../orbit/orbitLayout';
import { useBoard } from '../../state/boardStore';
import { showToast, showUndoToast, undoLatest } from '../../ui/Toast';
import type { ActionHandler } from '../types';

export const KEEP_STILL_REASON = 'Keep my layout still';
export const RELEASE_STILL_REASON = 'Let my layout move again';

/** Whole-board actions: salience-order focus, Keep still, undo the newest action, the shelf. */
export function useBoardHandlers(): Record<BoardActionId, ActionHandler> {
  const { coreTuning, coreTuningStore, livePort, stepFocus, entries, shelvedEntries } = useBoard();
  const still = coreTuning.attention.sensory === 'still';
  const shelfSize = splitOrbitEntries(entries, shelvedEntries).shelf.length;
  return {
    'board:focus-next': () => stepFocus(1),
    'board:focus-prev': () => stepFocus(-1),
    // BOARD-08 layout latch: the core Sensory Governor's Still mode (10-tick dwell, 1 move per
    // hour in the engine) plus the ADR-0014 ambient-motion freeze. The 5.1 `stillMotion` view
    // follows the core profile (boardStore), so the Tune chip and the Orbit stage agree.
    'board:keep-still': () => {
      const on = !still;
      const reason = on ? KEEP_STILL_REASON : RELEASE_STILL_REASON;
      const changed = coreTuningStore.update(
        (p) => ({ ...p, attention: { ...p.attention, sensory: on ? 'still' : 'standard' } }),
        reason,
      );
      if (!changed) return;
      motionFreeze.set('keep-still', on);
      const entry = coreTuningStore.getLedger()[0];
      if (entry === undefined) return;
      const text = on ? 'Layout held still' : 'Layout can move again';
      const detail = on
        ? 'The board now moves at most once an hour'
        : 'The board can reorder as things change';
      showUndoToast(text, detail, () => {
        if (coreTuningStore.rollback(entry.id)) motionFreeze.set('keep-still', !on);
      });
    },
    'board:undo-reflow': () => {
      if (livePort === null || !reflowTrackerFor(livePort).undo()) {
        showToast('Nothing to undo');
        return;
      }
      showToast('Restored the previous board layout');
    },
    'board:undo-last': () => {
      if (!undoLatest()) showToast('Nothing to undo');
    },
    // The mounted view takes the request: the grid expands its strip, the Orbit focuses its ring.
    'board:shelf-show': () => {
      if (shelfSize === 0) {
        showToast('Nothing is on the calm shelf');
        return;
      }
      shelfFocusRequest.request();
    },
  };
}

import type { BoardActionId } from '@dayflow/ui';
import { useBoard } from '../../state/boardStore';
import { showToast, undoLatest } from '../../ui/Toast';
import type { ActionHandler } from '../types';

/** Whole-board actions: salience-order focus, Keep still, undo the newest action. */
export function useBoardHandlers(): Record<BoardActionId, ActionHandler> {
  const { state, stepFocus, updateTuning } = useBoard();
  const still = state.tuning.stillMotion;
  return {
    'board:focus-next': () => stepFocus(1),
    'board:focus-prev': () => stepFocus(-1),
    // The existing still-motion dial; 05-23 upgrades this to the layout latch.
    'board:keep-still': () =>
      updateTuning(
        { preset: 'custom', stillMotion: !still },
        still ? 'Let my layout move again' : 'Keep my layout still',
      ),
    'board:undo-last': () => {
      if (!undoLatest()) showToast('Nothing to undo');
    },
  };
}

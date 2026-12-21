import type { WidgetActionId } from '@dayflow/ui';
import { isHubSignalId } from '../../board/watchBindings';
import { useBoard } from '../../state/boardStore';
import { showToast, showUndoToast } from '../../ui/Toast';
import type { ActionContext, ActionHandler, WorkspaceUiCommands } from '../types';

/** A handler for a target-needing action; the dispatcher has already resolved the target. */
const onTarget =
  (run: (watchId: string) => void): ActionHandler =>
  (ctx: ActionContext) => {
    if (ctx.targetId !== undefined) run(ctx.targetId);
  };

/**
 * Overrides on one Watch (BOARD-05). Each goes through the 05-14 action module: ledger row, undo
 * toast, and the Hub-signal refusal for anything but mute. `widget:open` opens the shared spread
 * (D-13); WorkspaceApp records the 'expand' interaction through the live port when it opens.
 */
export function useWidgetHandlers(ui: WorkspaceUiCommands): Record<WidgetActionId, ActionHandler> {
  const {
    togglePinWatch,
    muteTopic24h,
    unmuteTopic,
    snoozeWatch,
    unsnoozeWatch,
    shelveWatch,
    unshelveWatch,
    setWatchPrivate,
    togglePauseWatch,
    state,
  } = useBoard();

  // Pause/Resume has no ledgered action module yet (05-16 left it outside the registry); resuming
  // from the calm shelf is a one-step way back with its own 30 s undo, which pauses it again.
  const resume = (watchId: string): void => {
    if (isHubSignalId(watchId)) {
      showToast('Hub signals cannot be paused or resumed');
      return;
    }
    const watch = state.w.find((w) => w.id === watchId);
    if (watch === undefined || watch.paused !== true) return;
    togglePauseWatch(watchId);
    showUndoToast(`Resumed ${watch.name}`, 'Back on your board', () => togglePauseWatch(watchId));
  };

  return {
    'widget:pin': onTarget(togglePinWatch),
    'topic:mute24h': onTarget(muteTopic24h),
    'topic:unmute': onTarget(unmuteTopic),
    'widget:snooze': onTarget(snoozeWatch),
    'widget:unsnooze': onTarget(unsnoozeWatch),
    'widget:shelve': onTarget(shelveWatch),
    'widget:unshelve': onTarget(unshelveWatch),
    'widget:private': onTarget((id) => setWatchPrivate(id, true)),
    'widget:unprivate': onTarget((id) => setWatchPrivate(id, false)),
    'widget:resume': onTarget(resume),
    'widget:open': onTarget((id) => ui.openSpread(id)),
  };
}

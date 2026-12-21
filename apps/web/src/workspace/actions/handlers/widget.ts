import type { WidgetActionId } from '@dayflow/ui';
import { useBoard } from '../../state/boardStore';
import type { ActionContext, ActionHandler } from '../types';

/** A handler for a target-needing action; the dispatcher has already resolved the target. */
const onTarget =
  (run: (watchId: string) => void): ActionHandler =>
  (ctx: ActionContext) => {
    if (ctx.targetId !== undefined) run(ctx.targetId);
  };

/**
 * Overrides on one Watch (BOARD-05). Each goes through the 05-14 action module: ledger row, undo
 * toast, and the Hub-signal refusal for anything but mute.
 */
export function useWidgetHandlers(): Record<WidgetActionId, ActionHandler> {
  const {
    togglePinWatch,
    muteTopic24h,
    unmuteTopic,
    snoozeWatch,
    unsnoozeWatch,
    shelveWatch,
    unshelveWatch,
    setWatchPrivate,
  } = useBoard();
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
  };
}

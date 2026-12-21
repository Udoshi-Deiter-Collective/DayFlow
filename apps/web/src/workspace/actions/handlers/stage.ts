import type { StageActionId } from '@dayflow/ui';
import type { ActionHandler } from '../types';

/** Stage/spread actions. The group is empty until 05-19 registers them; this file owns its handlers. */
export function useStageHandlers(): Record<StageActionId, ActionHandler> {
  return {};
}

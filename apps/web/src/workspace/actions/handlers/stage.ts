import type { StageActionId } from '@dayflow/ui';
import { loadStageView, type StageView, saveStageView } from '../../state/viewPrefs';
import { showToast } from '../../ui/Toast';
import type { ActionHandler } from '../types';

const show = (view: StageView): void => {
  if (!saveStageView(view)) showToast('Could not save your view choice on this device');
};

/** The Orbit ⇄ Grid face of the Orbit card (D-30); the choice persists per device. */
export function useStageHandlers(): Record<StageActionId, ActionHandler> {
  return {
    'stage:toggle-view': () => show(loadStageView() === 'grid' ? 'orbit' : 'grid'),
    'stage:show-orbit': () => show('orbit'),
    'stage:show-grid': () => show('grid'),
  };
}

import type { TuneActionId } from '@dayflow/ui';
import { useBoard } from '../../state/boardStore';
import { encodeTuningCode } from '../../state/tuningCodec';
import { showToast } from '../../ui/Toast';
import type { ActionHandler, WorkspaceUiCommands } from '../types';

/** Copy the DF-TUNE-v1 code, or show it when the clipboard is unavailable. */
const copyTuneCode = (code: string): void => {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(code).then(
      () => showToast('Copied DF-TUNE-v1 profile code'),
      () => showToast(code),
    );
  } else {
    showToast(code);
  }
};

/** Tune actions: open the dialog, the three presets, and the portable profile code. */
export function useTuneHandlers(ui: WorkspaceUiCommands): Record<TuneActionId, ActionHandler> {
  const { state, applyPreset } = useBoard();
  const tuning = state.tuning;
  return {
    'tune:open': () => ui.openTune(),
    'tune:preset-orient': () => applyPreset('orient'),
    'tune:preset-focus': () => applyPreset('focus'),
    'tune:preset-essential': () => applyPreset('essential'),
    'tune:export-code': () => copyTuneCode(encodeTuningCode(tuning)),
    'tune:import-code': () => ui.importTuneCode(),
  };
}

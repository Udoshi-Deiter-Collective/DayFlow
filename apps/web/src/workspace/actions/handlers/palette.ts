import type { PaletteActionId } from '@dayflow/ui';
import { loadKeyboardPrefs, saveKeyboardPrefs } from '../../state/keyboardPrefs';
import { showToast } from '../../ui/Toast';
import type { ActionHandler, WorkspaceUiCommands } from '../types';

/** ⌘K palette actions: open it, and the WCAG 2.1.4 single-key switch. */
export function usePaletteHandlers(
  ui: WorkspaceUiCommands,
): Record<PaletteActionId, ActionHandler> {
  return {
    'palette:open': () => ui.openPalette(),
    'palette:toggle-single-keys': () => {
      const on = !loadKeyboardPrefs().singleKeyShortcuts;
      if (!saveKeyboardPrefs({ singleKeyShortcuts: on })) {
        showToast('Could not save your keyboard setting on this device');
        return;
      }
      showToast(
        on
          ? 'Single-key shortcuts are on'
          : 'Single-key shortcuts are off. Ctrl K or ⌘K still opens commands',
      );
    },
  };
}

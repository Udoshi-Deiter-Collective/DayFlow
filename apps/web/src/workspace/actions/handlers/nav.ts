import type { NavActionId } from '@dayflow/ui';
import { exportSavedDigest } from '../../overview/savedDigest';
import { useBoard } from '../../state/boardStore';
import { showToast } from '../../ui/Toast';
import type { ActionHandler, WorkspaceUiCommands } from '../types';

/** Navigation and shell actions (NavMenu, header, ⌘K). */
export function useNavHandlers(ui: WorkspaceUiCommands): Record<NavActionId, ActionHandler> {
  const { bookmarks, refreshFeeds } = useBoard();
  return {
    'view:overview': () => ui.navigate('overview'),
    'view:orbit': () => ui.navigate('orbit'),
    'view:watches': () => ui.navigate('watches'),
    'view:saved': () => ui.navigate('saved'),
    'catalog:open': () => ui.openCatalog(),
    'search:open': () => ui.openSearch(),
    'glance:toggle': () => ui.toggleGlance(),
    'kiosk:toggle': () => ui.toggleKiosk(),
    'account:open': () => ui.openAccount(),
    'appearance:toggle': () => ui.toggleAppearance(),
    'auth:sign-in': () => ui.signIn(),
    'auth:sign-out': () => ui.signOut(),
    'feeds:refresh': () => {
      void refreshFeeds().then(() => showToast('Refreshed live feeds'));
    },
    'location:open': () => ui.openLocation(),
    'scenarios:open': () => ui.openScenarios(),
    'brief:open': () => ui.openBrief(),
    'digest:export': () => {
      showToast(
        exportSavedDigest(bookmarks)
          ? 'Exported dayflow-saved-digest.md'
          : 'Nothing saved to export yet',
      );
    },
  };
}

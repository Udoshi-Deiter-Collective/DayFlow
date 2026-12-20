/**
 * @dayflow/ui — the package barrel. Named exports only (no default exports).
 *
 * Holds the pure, app-independent pieces the web workspace and the gallery share: the typed action
 * registry and its fuzzy matcher (D-18), and the shared form renderer (Pitfall 9). Workspace React
 * surfaces stay in apps/web/src/workspace.
 */

export { fuzzyScore, rankActions } from './actions/fuzzy.js';
export { BOARD_ACTIONS, type BoardActionId } from './actions/groups/board.js';
export { NAV_ACTIONS, type NavActionId } from './actions/groups/nav.js';
export { PALETTE_ACTIONS, type PaletteActionId } from './actions/groups/palette.js';
export { PRIVACY_ACTIONS, type PrivacyActionId } from './actions/groups/privacy.js';
export { STAGE_ACTIONS, type StageActionId } from './actions/groups/stage.js';
export { TUNE_ACTIONS, type TuneActionId } from './actions/groups/tune.js';
export { WHY_ACTIONS, type WhyActionId } from './actions/groups/why.js';
export { WIDGET_ACTIONS, type WidgetActionId } from './actions/groups/widget.js';
export {
  ACTION_GROUP_FILES,
  type ActionId,
  ALL_ACTIONS,
  actionById,
  isActionId,
} from './actions/registry.js';
export type { ActionDescriptor, ActionGroup } from './actions/types.js';
export { FormView, type FormViewProps } from './forms/FormView.js';
export {
  FORM_BUILDERS,
  type FormBuilder,
  type FormBuilderRegistry,
  type GalleryTwinCell,
  type GalleryTwinModel,
  hasBuilder,
  TWIN_PROJECTORS,
  type TwinProjector,
  type TwinProjectorRegistry,
} from './forms/formRegistry.js';
export { TableTwinView, type TableTwinViewProps } from './forms/TableTwinView.js';

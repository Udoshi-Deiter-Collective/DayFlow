import { type ActionId, ALL_ACTIONS } from '@dayflow/ui';
import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from 'react';
import { useBoard } from '../state/boardStore';
import { showToast } from '../ui/Toast';
import { createDispatcher, type Dispatcher } from './dispatch';
import { useBoardHandlers } from './handlers/board';
import { useNavHandlers } from './handlers/nav';
import { usePaletteHandlers } from './handlers/palette';
import { usePrivacyHandlers } from './handlers/privacy';
import { useStageHandlers } from './handlers/stage';
import { useTuneHandlers } from './handlers/tune';
import { useWhyHandlers } from './handlers/why';
import { useWidgetHandlers } from './handlers/widget';
import type { ActionHandler, DispatchContext, WorkspaceUiCommands } from './types';

/** `dispatch(id, ctx?)`: run a registered action; false when it was a no-op or failed. */
export type DispatchFn = (id: ActionId, ctx?: DispatchContext) => boolean;

/** The pipeline's two entry points; both keep one identity for the owner's lifetime. */
export interface ActionPipeline {
  readonly dispatch: DispatchFn;
  readonly dispatchUnknown: (id: string, ctx?: DispatchContext) => boolean;
}

const ActionDispatchContext = createContext<ActionPipeline | null>(null);

const BUTTON: DispatchContext = { source: 'button' };

/**
 * The single action pipeline (D-18, BOARD-07). Merges the eight group handler hooks into one map
 * whose type proves every registry id is handled, and returns a stable `dispatch` for every button,
 * menu item, shortcut, Glance step and (05-17) the ⌘K palette. `WorkspaceApp` owns it (its shortcut
 * switch dispatches too) and shares it through `ActionDispatchProvider`.
 */
export function useActionPipeline(ui: WorkspaceUiCommands): ActionPipeline {
  const { focusedEntry } = useBoard();
  const nav = useNavHandlers(ui);
  const widget = useWidgetHandlers(ui);
  const board = useBoardHandlers();
  const stage = useStageHandlers();
  const palette = usePaletteHandlers(ui);
  const why = useWhyHandlers();
  const tune = useTuneHandlers(ui);
  const privacy = usePrivacyHandlers();

  const handlers = {
    ...nav,
    ...widget,
    ...board,
    ...stage,
    ...palette,
    ...why,
    ...tune,
    ...privacy,
  } satisfies Record<ActionId, ActionHandler>;

  // Handlers close over the latest board state; the dispatcher reads them through refs so
  // `dispatch` keeps one identity for the provider's lifetime.
  const handlersRef = useRef<Record<ActionId, ActionHandler>>(handlers);
  handlersRef.current = handlers;
  const focusedRef = useRef<string | null>(null);
  focusedRef.current = focusedEntry?.watch.id ?? null;

  const dispatcher = useMemo<Dispatcher>(() => {
    const live = Object.fromEntries(
      ALL_ACTIONS.map((action): [ActionId, ActionHandler] => [
        action.id,
        (ctx) => handlersRef.current[action.id](ctx),
      ]),
    ) as Record<ActionId, ActionHandler>;
    return createDispatcher(live, {
      focusedId: () => focusedRef.current,
      onError: (message) => showToast(message),
    });
  }, []);

  const dispatch = useCallback<DispatchFn>(
    (id, ctx = BUTTON) => dispatcher.dispatch(id, ctx),
    [dispatcher],
  );
  const dispatchUnknown = useCallback(
    (id: string, ctx: DispatchContext = BUTTON) => dispatcher.dispatchUnknown(id, ctx),
    [dispatcher],
  );
  return useMemo(() => ({ dispatch, dispatchUnknown }), [dispatch, dispatchUnknown]);
}

export interface ActionDispatchProviderProps {
  readonly pipeline: ActionPipeline;
  readonly children: ReactNode;
}

/** Shares the pipeline with every surface below it; `useDispatch()` reads it. */
export function ActionDispatchProvider({
  pipeline,
  children,
}: ActionDispatchProviderProps): JSX.Element {
  return (
    <ActionDispatchContext.Provider value={pipeline}>{children}</ActionDispatchContext.Provider>
  );
}

const useDispatchContext = (): ActionPipeline => {
  const ctx = useContext(ActionDispatchContext);
  if (!ctx) throw new Error('useDispatch must be used within ActionDispatchProvider');
  return ctx;
};

/** The one way a component runs a discrete action. */
export function useDispatch(): DispatchFn {
  return useDispatchContext().dispatch;
}

/** For untrusted action names (DOM attributes, Glance output): only registered ids run. */
export function useDispatchUnknown(): (id: string, ctx?: DispatchContext) => boolean {
  return useDispatchContext().dispatchUnknown;
}

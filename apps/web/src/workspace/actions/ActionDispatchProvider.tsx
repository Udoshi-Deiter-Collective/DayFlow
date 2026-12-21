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

interface DispatchContextValue {
  readonly dispatch: DispatchFn;
  readonly dispatchUnknown: (id: string, ctx?: DispatchContext) => boolean;
}

const ActionDispatchContext = createContext<DispatchContextValue | null>(null);

const BUTTON: DispatchContext = { source: 'button' };

export interface ActionDispatchProviderProps {
  readonly ui: WorkspaceUiCommands;
  readonly children: ReactNode;
}

/**
 * The single action pipeline (D-18, BOARD-07). Merges the eight group handler hooks into one map
 * whose type proves every registry id is handled, and exposes a stable `dispatch` to every button,
 * menu item, shortcut, Glance step and (05-17) the ⌘K palette.
 */
export function ActionDispatchProvider({ ui, children }: ActionDispatchProviderProps): JSX.Element {
  const { focusedEntry } = useBoard();
  const nav = useNavHandlers(ui);
  const widget = useWidgetHandlers();
  const board = useBoardHandlers();
  const stage = useStageHandlers();
  const palette = usePaletteHandlers();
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
  const value = useMemo(() => ({ dispatch, dispatchUnknown }), [dispatch, dispatchUnknown]);

  return <ActionDispatchContext.Provider value={value}>{children}</ActionDispatchContext.Provider>;
}

const useDispatchContext = (): DispatchContextValue => {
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

import {
  type ActionDescriptor,
  type ActionGroup,
  type ActionId,
  ALL_ACTIONS,
  actionById,
} from '@dayflow/ui';
import {
  type JSX,
  type KeyboardEvent,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { motionFreeze } from '../orbit/motionFreeze';
import { isApplePlatform } from '../shell/shortcuts';
import { useKeyboardPrefs } from '../state/keyboardPrefs';
import { Dialog } from '../ui/Dialog';
import { showToast } from '../ui/Toast';
import { displayKeys, initialPaletteState, paletteKey, paletteReducer } from './paletteModel';
import './palette.css';

export interface CommandPaletteProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The focused Watch; target-needing actions are disabled while it is null. */
  readonly focusedId: string | null;
}

const LIST_ID = 'df-palette-list';
const NEED_TARGET = 'Focus a watch first, then run this again. Nothing was changed.';

const GROUP_LABEL: Readonly<Record<ActionGroup, string>> = {
  nav: 'Go',
  widget: 'Watch',
  board: 'Board',
  stage: 'Stage',
  palette: 'Keyboard',
  why: 'Why',
  tune: 'Tune',
  privacy: 'Privacy',
};

const REGISTRY = ALL_ACTIONS as readonly ActionDescriptor<ActionId>[];

const optionId = (id: ActionId): string => `df-palette-opt-${id.replace(':', '--')}`;

/**
 * Single-character hints are hidden while single keys are off (WCAG 2.1.4); chords stay. Shift plus
 * a letter is still a character key, so it hides too.
 */
const isChord = (keys: string): boolean => keys.length > 1 && !keys.startsWith('Shift+');

/**
 * The ⌘K command palette (D-18, BOARD-07): every registered action, ranked by the in-house
 * matcher, run through the same dispatcher as its button. A combobox over a listbox inside the 5.1
 * modal Dialog; lazy-loaded from WorkspaceApp so it costs the main bundle nothing.
 */
export function CommandPalette({ open, onClose, focusedId }: CommandPaletteProps): JSX.Element {
  const dispatch = useDispatch();
  const { singleKeyShortcuts } = useKeyboardPrefs();
  const [state, send] = useReducer(paletteReducer<ActionId>, null, () =>
    initialPaletteState(REGISTRY, focusedId),
  );
  const [message, setMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const apple = isApplePlatform();

  useEffect(() => {
    send({ type: 'focused', focusedId });
  }, [focusedId]);

  // ADR-0014: an open palette holds the Orbit's ambient motion.
  useEffect(() => {
    motionFreeze.set('palette', open);
    return () => motionFreeze.set('palette', false);
  }, [open]);

  // Remember the opener before the modal takes focus (layout effects run before the Dialog's
  // showModal effect) and give focus back once the palette is gone, unless another dialog the
  // palette opened has taken it.
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      window.setTimeout(() => {
        const current = document.activeElement;
        if (opener?.isConnected && (current === null || current === document.body)) {
          opener.focus({ preventScroll: true });
        }
      }, 0);
    };
  }, [open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  const activeRow = state.rows[state.active];
  useEffect(() => {
    if (!activeRow) return;
    document.getElementById(optionId(activeRow.id))?.scrollIntoView({ block: 'nearest' });
  }, [activeRow]);

  const run = (id: ActionId): void => {
    const action = actionById(id);
    if (action.needsTarget && focusedId === null) {
      setMessage(NEED_TARGET);
      return;
    }
    onClose();
    const ok = dispatch(
      id,
      action.needsTarget && focusedId !== null
        ? { source: 'palette', targetId: focusedId }
        : { source: 'palette' },
    );
    if (!ok && action.needsTarget) showToast(NEED_TARGET);
  };

  const onKeyDown = (ev: KeyboardEvent<HTMLInputElement>): void => {
    const result = paletteKey(state, ev.key);
    if (result === null) return;
    ev.preventDefault();
    if ('event' in result) send(result.event);
    else if ('run' in result) run(result.run);
    else if ('blocked' in result) setMessage(NEED_TARGET);
    else onClose();
  };

  const count = state.rows.length;
  const status =
    message ??
    (count === 0
      ? 'No matching commands'
      : `${count} ${count === 1 ? 'command' : 'commands'}. Arrow keys to move, Enter to run.`);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Command palette"
      description="Every DayFlow action, by name."
      className="df-ws-palette"
    >
      <input
        ref={inputRef}
        type="text"
        className="df-ws-search-input df-ws-palette__input"
        role="combobox"
        aria-label="Search commands"
        aria-expanded="true"
        aria-controls={LIST_ID}
        aria-autocomplete="list"
        aria-activedescendant={activeRow ? optionId(activeRow.id) : undefined}
        autoComplete="off"
        spellCheck={false}
        placeholder="Type a command…"
        value={state.query}
        onChange={(ev) => {
          setMessage(null);
          send({ type: 'query', query: ev.target.value });
        }}
        onKeyDown={onKeyDown}
      />
      <p className="df-ws-palette__status" role="status">
        {status}
      </p>
      <div id={LIST_ID} className="df-ws-palette__list" role="listbox" aria-label="Commands">
        {state.rows.map((row, index) => {
          const selected = index === state.active;
          const keys =
            row.keys !== undefined && (singleKeyShortcuts || isChord(row.keys))
              ? displayKeys(row.keys, apple)
              : null;
          return (
            // The combobox owns the keyboard (aria-activedescendant); options take pointer input.
            // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard runs options from the combobox
            <div
              key={row.id}
              id={optionId(row.id)}
              role="option"
              tabIndex={-1}
              className="df-ws-palette__option"
              aria-selected={selected}
              aria-disabled={row.disabled ? true : undefined}
              data-action-id={row.id}
              onPointerMove={() => send({ type: 'pick', index })}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => (row.disabled ? setMessage(NEED_TARGET) : run(row.id))}
            >
              <span className="df-ws-palette__label">{row.label}</span>
              <span className="df-ws-palette__meta">
                {row.disabled ? (
                  <span className="df-ws-palette__hint">Focus a watch first</span>
                ) : null}
                <span className="df-ws-palette__group">{GROUP_LABEL[row.group]}</span>
                {keys ? <kbd className="df-ws-palette__kbd">{keys}</kbd> : null}
              </span>
            </div>
          );
        })}
      </div>
    </Dialog>
  );
}

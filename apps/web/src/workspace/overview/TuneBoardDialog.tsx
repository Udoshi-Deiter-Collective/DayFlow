import { type JSX, Suspense, useEffect } from 'react';
import { lazyView } from '../../version/lazyPart';
import type { AppearanceMode } from '../state/appearanceBridge';
import { useBoard } from '../state/boardStore';
import {
  migrateTuneDisclosure,
  saveTuneDisclosure,
  type TuneDisclosure,
  useTuneDisclosure,
} from '../tune/tuneDisclosure';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';

// Each disclosure level is its own chunk (TUNE-03: ~0 KB on the main bundle). The board loads the
// L1 drawer for Simple and the L2 studio only once someone asks for Advanced.
const TuneDrawer = lazyView(() => import('../tune/TuneDrawer').then((m) => m.TuneDrawer));
const TuneStudio = lazyView(() => import('../tune/TuneStudio').then((m) => m.TuneStudio));

export interface TuneBoardDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly appearance: AppearanceMode;
  readonly onToggleAppearance: () => void;
}

const MODES: readonly (readonly [TuneDisclosure, string])[] = [
  ['simple', 'Simple'],
  ['advanced', 'Advanced'],
];

/**
 * The Tune board (`T`, ⌘K "Open Tune board", the quick popover's "Open Tune board"): a frame, the
 * Simple / Advanced switch and the lazy panel for the chosen level.
 *
 * Phase 4 D-11 (locked): switching modes never mutates tuning. The switch writes only the UI
 * preference `df_tune_disclosure_v1`; it does not call `updateTuning`, and neither ledger gets an
 * entry (T-05-24-01).
 */
export function TuneBoardDialog({
  open,
  onClose,
  appearance,
  onToggleAppearance,
}: TuneBoardDialogProps): JSX.Element {
  const { state } = useBoard();
  const legacyUiMode = state.tuning.uiMode;
  const mode = useTuneDisclosure(legacyUiMode);

  // A 5.1 user's saved Simple/Advanced choice carries over once, then this key owns it.
  useEffect(() => {
    migrateTuneDisclosure(legacyUiMode);
  }, [legacyUiMode]);

  const choose = (next: TuneDisclosure): void => {
    if (next !== mode && !saveTuneDisclosure(next)) {
      showToast('This browser could not save that choice');
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Tune board"
      description="Presets, depth, time lens, sources, live ticker, location, and portable DF-TUNE-v1 codes."
      className="df-tune-dialog"
    >
      <div className="df-tune-stack">
        <div className="df-tune-bar">
          <fieldset className="df-mini-seg" aria-label="Tuning disclosure mode">
            {MODES.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={mode === id ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
                aria-pressed={mode === id}
                onClick={() => choose(id)}
              >
                {label}
              </button>
            ))}
          </fieldset>

          <button type="button" className="df-bento-pill-btn" onClick={onToggleAppearance}>
            <Icon name={appearance === 'dark' ? 'sun' : 'moon'} size={14} />
            <span>{appearance === 'dark' ? 'Dark' : 'Light'}</span>
          </button>
        </div>

        <Suspense
          fallback={
            <p className="df-tune-loading" role="status">
              Loading tuning…
            </p>
          }
        >
          {mode === 'advanced' ? <TuneStudio /> : <TuneDrawer />}
        </Suspense>
      </div>
    </Dialog>
  );
}

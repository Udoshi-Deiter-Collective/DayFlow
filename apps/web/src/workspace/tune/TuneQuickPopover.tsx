import type { BandwidthDepth, HorizonLens, TuningPresetId } from '@dayflow/core';
import type { TuneActionId } from '@dayflow/ui';
import { type JSX, type RefObject, useCallback, useEffect } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { bindingFor } from '../board/watchBindings';
import { motionFreeze } from '../orbit/motionFreeze';
import { useBoard } from '../state/boardStore';
import { Popover } from '../ui/Popover';
import { quickTune } from './quickTuneStore';
import './tune.css';

export const QUICK_TUNE_PANEL_ID = 'df-tune-quick';

type Choice<T> = readonly [value: T, label: string, action: TuneActionId];

const PRESETS: readonly Choice<TuningPresetId>[] = [
  ['orient', 'Orient', 'tune:preset-orient'],
  ['focus', 'Focus', 'tune:preset-focus'],
  ['essential', 'Essential only', 'tune:preset-essential'],
];

const DEPTHS: readonly Choice<BandwidthDepth>[] = [
  ['orient_30s', '30 s', 'tune:depth-30s'],
  ['brief_2m', '2 m', 'tune:depth-2m'],
  ['deep_10m', '10 m', 'tune:depth-10m'],
];

const LENSES: readonly Choice<HorizonLens>[] = [
  ['intraday', 'Today', 'tune:horizon-intraday'],
  ['baseline_30d', 'Month', 'tune:horizon-30d'],
  ['long_horizon', 'Season', 'tune:horizon-long'],
];

const CAPS: readonly Choice<number | 'all'>[] = [
  [3, '3', 'tune:dropcap-3'],
  [5, '5', 'tune:dropcap-5'],
  [10, '10', 'tune:dropcap-10'],
  ['all', 'All', 'tune:dropcap-all'],
];

/** One faucet per desk: the desk Watches on the board, first name wins for a shared desk. */
export interface DeskFaucet {
  readonly watchId: string;
  readonly name: string;
  readonly desk: string;
}

export const deskFaucets = (
  watches: readonly { readonly id: string; readonly name: string }[],
): readonly DeskFaucet[] => {
  const seen = new Set<string>();
  const out: DeskFaucet[] = [];
  for (const w of watches) {
    const desk = bindingFor(w.id).desk;
    if (desk === null || seen.has(desk)) continue;
    seen.add(desk);
    out.push({ watchId: w.id, name: w.name, desk });
  }
  return out;
};

interface QuickChipProps {
  readonly label: string;
  readonly action: TuneActionId;
  readonly pressed: boolean;
  readonly onClick: () => void;
}

function QuickChip({ label, action, pressed, onClick }: QuickChipProps): JSX.Element {
  return (
    <button
      type="button"
      className={pressed ? 'df-chip active' : 'df-chip'}
      aria-pressed={pressed}
      data-action={action}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export interface TuneQuickPopoverProps {
  readonly open: boolean;
  readonly anchorRef: RefObject<HTMLButtonElement | null>;
}

/**
 * L0 quick tuning (D-10, TUNE-03): the everyday knobs one click from the header. Every control
 * dispatches its registered action, so each one is also a ⌘K command (100% palette parity), and
 * the current values come from the core profile the engine reads.
 *
 * ADR-0014: while open it holds the Orbit's ambient motion under the 'dialog' reason (it can sit
 * over the Orbit card). It never stays open under a modal: outside pointer-downs, focus leaving it
 * and "Open Tune board" close it first, so a modal's own 'dialog' raise always lands after this
 * popover's release.
 */
export function TuneQuickPopover({ open, anchorRef }: TuneQuickPopoverProps): JSX.Element {
  const dispatch = useDispatch();
  const { state, coreTuning } = useBoard();
  const { attention, intake, activePreset } = coreTuning;
  const closed = new Set(intake.intentionalGate.gatedSourceIds);
  const faucets = deskFaucets(state.w);

  useEffect(() => {
    if (!open) return;
    motionFreeze.set('dialog', true);
    // Focus the current preset (or the first control) so the keyboard lands inside the panel.
    const panel = document.getElementById(QUICK_TUNE_PANEL_ID);
    const target =
      panel?.querySelector<HTMLElement>('button[aria-pressed="true"]') ??
      panel?.querySelector<HTMLElement>('button');
    target?.focus({ preventScroll: true });
    return () => motionFreeze.set('dialog', false);
  }, [open]);

  const close = useCallback(
    (restoreFocus = false): void => {
      quickTune.close();
      if (restoreFocus) anchorRef.current?.focus({ preventScroll: true });
    },
    [anchorRef],
  );

  return (
    <Popover
      id={QUICK_TUNE_PANEL_ID}
      open={open}
      onClose={close}
      anchorRef={anchorRef}
      role="dialog"
      ariaLabel="Quick tune"
      className="df-tune-quick"
    >
      <fieldset className="df-tune-quick__row" aria-label="Presets">
        <legend>Preset</legend>
        {PRESETS.map(([value, label, action]) => (
          <QuickChip
            key={action}
            label={label}
            action={action}
            pressed={activePreset === value}
            onClick={() => dispatch(action, { source: 'button' })}
          />
        ))}
      </fieldset>
      <fieldset className="df-tune-quick__row" aria-label="Reading depth">
        <legend>Reading depth</legend>
        {DEPTHS.map(([value, label, action]) => (
          <QuickChip
            key={action}
            label={label}
            action={action}
            pressed={attention.bandwidth === value}
            onClick={() => dispatch(action, { source: 'button' })}
          />
        ))}
      </fieldset>
      <fieldset className="df-tune-quick__row" aria-label="Time lens">
        <legend>Time lens</legend>
        {LENSES.map(([value, label, action]) => (
          <QuickChip
            key={action}
            label={label}
            action={action}
            pressed={attention.horizonLens === value}
            onClick={() => dispatch(action, { source: 'button' })}
          />
        ))}
      </fieldset>
      <fieldset className="df-tune-quick__row" aria-label="Drop cap">
        <legend>Show up to</legend>
        {CAPS.map(([value, label, action]) => (
          <QuickChip
            key={action}
            label={label}
            action={action}
            pressed={intake.dropCap === value}
            onClick={() => dispatch(action, { source: 'button' })}
          />
        ))}
      </fieldset>
      {faucets.length > 0 ? (
        <fieldset className="df-tune-quick__row" aria-label="Source faucets">
          <legend>Sources</legend>
          {faucets.map((f) => {
            const on = !closed.has(`desk:${f.desk}`);
            return (
              <button
                key={f.desk}
                type="button"
                className={on ? 'df-chip active' : 'df-chip'}
                aria-pressed={on}
                data-action="tune:faucet-toggle"
                onClick={() =>
                  dispatch('tune:faucet-toggle', { targetId: f.watchId, source: 'button' })
                }
              >
                {f.name}
              </button>
            );
          })}
        </fieldset>
      ) : null}
      <button
        type="button"
        className="df-bento-pill-btn df-tune-quick__more"
        data-action="tune:open"
        onClick={() => {
          // The board's Dialog restores focus to what had it when it opened: the header button.
          close(true);
          dispatch('tune:open', { source: 'button' });
        }}
      >
        Open Tune board
      </button>
    </Popover>
  );
}

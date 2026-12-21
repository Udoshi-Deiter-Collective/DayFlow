import type { HorizonLens, TuningProfile } from '@dayflow/core';
import type { TuneActionId } from '@dayflow/ui';
import { bindingFor } from '../../board/watchBindings';
import { useBoard } from '../../state/boardStore';
import type { DropCap, ReadingDepth } from '../../state/tuningCodec';
import { quickTune } from '../../tune/quickTuneStore';
import { showToast } from '../../ui/Toast';
import type { ActionContext, ActionHandler, WorkspaceUiCommands } from '../types';

/** The faucet convention the engine reads (05-10/05-12): a closed desk is `desk:<desk>`. */
const FAUCET_PREFIX = 'desk:';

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

const DEPTH_REASON: Readonly<Record<ReadingDepth, string>> = {
  orient: 'Reading depth: 30 seconds',
  brief: 'Reading depth: 2 minutes',
  deep: 'Reading depth: 10 minutes',
};

const LENS_REASON: Readonly<Record<HorizonLens, string>> = {
  intraday: 'Time lens: today vs past week',
  baseline_30d: 'Time lens: vs last month',
  long_horizon: 'Time lens: last three months',
};

const capReason = (cap: DropCap): string =>
  cap === 'all' ? 'Show every item' : `Show up to ${cap} items`;

/** Toggle one desk in the faucet list, returning a new profile. */
export const toggleFaucet = (profile: TuningProfile, desk: string): TuningProfile => {
  const id = `${FAUCET_PREFIX}${desk}`;
  const gate = profile.intake.intentionalGate;
  const gatedSourceIds = gate.gatedSourceIds.includes(id)
    ? gate.gatedSourceIds.filter((g) => g !== id)
    : [...gate.gatedSourceIds, id];
  return {
    ...profile,
    intake: { ...profile.intake, intentionalGate: { ...gate, gatedSourceIds } },
  };
};

/**
 * Tune actions: the dialog, presets, the portable profile code, and the TUNE-03 knobs. Knobs with a
 * 5.1 counterpart (depth, drop cap, essential only) go through `updateTuning`, which writes both the
 * 5.1 view and the core profile; the lens and faucets exist only on the core profile.
 */
export function useTuneHandlers(ui: WorkspaceUiCommands): Record<TuneActionId, ActionHandler> {
  const { state, applyPreset, updateTuning, coreTuningStore } = useBoard();
  const tuning = state.tuning;

  const depth =
    (d: ReadingDepth): ActionHandler =>
    () =>
      updateTuning({ preset: 'custom', depth: d }, DEPTH_REASON[d]);
  const cap =
    (c: DropCap): ActionHandler =>
    () =>
      updateTuning({ preset: 'custom', dropCap: c }, capReason(c));
  const lens =
    (l: HorizonLens): ActionHandler =>
    () => {
      coreTuningStore.update(
        (p) => ({ ...p, attention: { ...p.attention, horizonLens: l } }),
        LENS_REASON[l],
      );
    };
  const faucet = (ctx: ActionContext): void => {
    if (ctx.targetId === undefined) return;
    const desk = bindingFor(ctx.targetId).desk;
    if (desk === null) {
      showToast('This watch has no source to close');
      return;
    }
    const name = state.w.find((w) => w.id === ctx.targetId)?.name ?? desk;
    const closing = !coreTuningStore
      .getProfile()
      .intake.intentionalGate.gatedSourceIds.includes(`${FAUCET_PREFIX}${desk}`);
    coreTuningStore.update(
      (p) => toggleFaucet(p, desk),
      closing ? `Closed the ${name} source` : `Opened the ${name} source`,
    );
    showToast(closing ? `${name}: source closed` : `${name}: source open again`);
  };

  return {
    // The board replaces the quick popover: one tuning surface at a time.
    'tune:open': () => {
      quickTune.close();
      ui.openTune();
    },
    'tune:quick': () => quickTune.toggle(),
    'tune:preset-orient': () => applyPreset('orient'),
    'tune:preset-focus': () => applyPreset('focus'),
    'tune:preset-essential': () => applyPreset('essential'),
    // The core `DF-TUNE-v1:{…}` format; Tune still imports 5.1 `DF-TUNE-v1::…` codes.
    'tune:export-code': () => copyTuneCode(coreTuningStore.exportCode()),
    'tune:import-code': () => ui.importTuneCode(),
    'tune:depth-30s': depth('orient'),
    'tune:depth-2m': depth('brief'),
    'tune:depth-10m': depth('deep'),
    'tune:horizon-intraday': lens('intraday'),
    'tune:horizon-30d': lens('baseline_30d'),
    'tune:horizon-long': lens('long_horizon'),
    'tune:dropcap-3': cap(3),
    'tune:dropcap-5': cap(5),
    'tune:dropcap-10': cap(10),
    'tune:dropcap-all': cap('all'),
    'tune:faucet-toggle': faucet,
    'tune:essential-toggle': () =>
      updateTuning(
        { preset: 'custom', essentialOnly: !tuning.essentialOnly },
        tuning.essentialOnly ? 'Essential only: off' : 'Essential only: on',
      ),
  };
}

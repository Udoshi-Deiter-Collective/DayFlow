import type { HorizonLens, SensoryMode, TuningProfile } from '@dayflow/core';
import type { TuneActionId } from '@dayflow/ui';
import { bindingFor } from '../../board/watchBindings';
import { motionFreeze } from '../../orbit/motionFreeze';
import { useBoard } from '../../state/boardStore';
import { loadKeyboardPrefs, saveKeyboardPrefs } from '../../state/keyboardPrefs';
import type { DropCap, ReadingDepth } from '../../state/tuningCodec';
import { quickTune } from '../../tune/quickTuneStore';
import { historyRequest } from '../../tune/studio/historyRequest';
import { saveTuneDisclosure } from '../../tune/tuneDisclosure';
import { showToast, showUndoToast } from '../../ui/Toast';
import type { ActionContext, ActionHandler, WorkspaceUiCommands } from '../types';
import { KEEP_STILL_REASON, RELEASE_STILL_REASON } from './board';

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

export const TRIAGE_ON_REASON = 'Rapid keyboard triage: on';
export const TRIAGE_OFF_REASON = 'Rapid keyboard triage: off';

/**
 * The ledger reason for a Sensory Governor change. Still and leaving Still use the board's own
 * "Keep my layout still" reasons (05-23), so the History reads the same from either surface.
 */
export const sensoryReason = (from: SensoryMode, to: SensoryMode): string => {
  if (to === 'still') return KEEP_STILL_REASON;
  if (from === 'still' && to === 'standard') return RELEASE_STILL_REASON;
  return to === 'texture_first' ? 'Sensory: texture first' : 'Sensory: standard';
};

/** A new profile with the Sensory Governor mode set. */
export const withSensory = (profile: TuningProfile, sensory: SensoryMode): TuningProfile => ({
  ...profile,
  attention: { ...profile.attention, sensory },
});

/** A new profile with the core rapid-triage flag set (the mirror of the single-key preference). */
export const withTriage = (profile: TuningProfile, on: boolean): TuningProfile => ({
  ...profile,
  attention: { ...profile.attention, rapidKeyboardTriage: on },
});

const SENSORY_TOAST: Readonly<Record<SensoryMode, readonly [string, string]>> = {
  standard: ['Layout can move again', 'The board can reorder as things change'],
  still: ['Layout held still', 'The board now moves at most once an hour'],
  texture_first: ['Texture first', 'Fewer animations, more texture'],
};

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
  // The Sensory Governor (TUNE-03). Still is BOARD-08's layout latch: the core 10-tick dwell plus
  // the ADR-0014 motion freeze, exactly as `board:keep-still` sets them; the 5.1 `stillMotion`
  // view follows the core profile in boardStore.
  const sensory =
    (mode: SensoryMode): ActionHandler =>
    () => {
      const from = coreTuningStore.getProfile().attention.sensory;
      if (!coreTuningStore.update((p) => withSensory(p, mode), sensoryReason(from, mode))) return;
      motionFreeze.set('keep-still', mode === 'still');
      const entry = coreTuningStore.getLedger()[0];
      if (entry === undefined) return;
      const [text, detail] = SENSORY_TOAST[mode];
      showUndoToast(text, detail, () => {
        if (coreTuningStore.rollback(entry.id)) motionFreeze.set('keep-still', from === 'still');
      });
    };
  // Rapid keyboard triage IS the single-key preference (J/K/S/X/M/Z are single keys): the switch
  // writes the device preference the shortcuts read, and mirrors it on the core profile.
  const triage = (): void => {
    const on = !loadKeyboardPrefs().singleKeyShortcuts;
    if (!saveKeyboardPrefs({ singleKeyShortcuts: on })) {
      showToast('Could not save your keyboard setting on this device');
      return;
    }
    coreTuningStore.update((p) => withTriage(p, on), on ? TRIAGE_ON_REASON : TRIAGE_OFF_REASON);
    showToast(
      on
        ? 'Rapid keyboard triage is on: J, K, S, X, M and Z work'
        : 'Rapid keyboard triage is off. Ctrl K or ⌘K still opens commands',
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
    'tune:sensory-standard': sensory('standard'),
    'tune:sensory-still': sensory('still'),
    'tune:sensory-texture': sensory('texture_first'),
    'tune:triage-toggle': triage,
    // History lives in one place: the Advanced Studio's History card (D-17).
    'tune:history-open': () => {
      quickTune.close();
      saveTuneDisclosure('advanced');
      historyRequest.request();
      ui.openTune();
    },
    'tune:essential-toggle': () =>
      updateTuning(
        { preset: 'custom', essentialOnly: !tuning.essentialOnly },
        tuning.essentialOnly ? 'Essential only: off' : 'Essential only: on',
      ),
  };
}

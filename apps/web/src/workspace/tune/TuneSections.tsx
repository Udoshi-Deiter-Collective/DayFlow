import type { HorizonLens } from '@dayflow/core';
import type { TuneActionId } from '@dayflow/ui';
import type { JSX } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { PRESET_LOCALES, type WeatherUnits } from '../api/newsApi';
import type { TickerSpeed } from '../shell/Ticker';
import { useBoard } from '../state/boardStore';
import {
  type DropCap,
  type ReadingDepth,
  TICKER_STREAM_IDS,
  type TickerStreamId,
  TUNING_PRESETS,
  type TuningPresetId,
} from '../state/tuningCodec';
import { Icon } from '../ui/Icon';
import { deskFaucets } from './deskFaucets';

/**
 * Tune board sections shared by the L1 drawer (Simple) and the L2 studio (Advanced). Both panels
 * are lazy chunks; this module is their common chunk, so neither lands on the main bundle.
 * Discrete controls dispatch their registry action (D-18); the ticker, location and mindful-paging
 * controls have no action of their own and keep the 5.1 calls they shipped with.
 */

/** Each preset button runs its registry action (D-18). */
const PRESET_ACTIONS: Readonly<Record<Exclude<TuningPresetId, 'custom'>, TuneActionId>> = {
  orient: 'tune:preset-orient',
  focus: 'tune:preset-focus',
  essential: 'tune:preset-essential',
};

const DEPTH_ACTIONS: Readonly<Record<ReadingDepth, TuneActionId>> = {
  orient: 'tune:depth-30s',
  brief: 'tune:depth-2m',
  deep: 'tune:depth-10m',
};

const CAP_ACTIONS: readonly (readonly [DropCap, string, TuneActionId])[] = [
  [3, '3', 'tune:dropcap-3'],
  [5, '5', 'tune:dropcap-5'],
  [10, '10', 'tune:dropcap-10'],
  ['all', 'All', 'tune:dropcap-all'],
];

const LENSES: readonly (readonly [HorizonLens, string, TuneActionId])[] = [
  ['intraday', 'Today', 'tune:horizon-intraday'],
  ['baseline_30d', 'Month', 'tune:horizon-30d'],
  ['long_horizon', 'Season', 'tune:horizon-long'],
];

const SPEEDS: readonly (readonly [TickerSpeed, string])[] = [
  ['gentle', 'Gentle'],
  ['slow', 'Slow'],
  ['steady', 'Steady'],
];

const chipClass = (on: boolean): string => (on ? 'df-chip active' : 'df-chip');

/** Preset chips plus the 5.1 summary line ("Custom dials active …" once a dial moved). */
export function PresetControls(): JSX.Element {
  const { state } = useBoard();
  const dispatch = useDispatch();
  const t = state.tuning;
  return (
    <>
      <fieldset className="df-tune-pills" aria-label="Mode presets">
        {Object.values(TUNING_PRESETS).map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={chipClass(t.preset === preset.id)}
            aria-pressed={t.preset === preset.id}
            data-action={PRESET_ACTIONS[preset.id]}
            onClick={() => dispatch(PRESET_ACTIONS[preset.id], { source: 'button' })}
          >
            {preset.label}
          </button>
        ))}
      </fieldset>
      <p className="df-bento-muted">
        {t.preset === 'custom'
          ? 'Custom dials active — switch back to any preset in one click.'
          : TUNING_PRESETS[t.preset].summary}
      </p>
    </>
  );
}

/** Reading depth chips; the labels differ per panel (L1 plain, L2 the 5.1 names). */
export function DepthControls({
  labels,
}: {
  readonly labels: Readonly<Record<ReadingDepth, string>>;
}): JSX.Element {
  const { state } = useBoard();
  const dispatch = useDispatch();
  const depth = state.tuning.depth;
  return (
    <fieldset className="df-tune-pills" aria-label="Reading depth">
      {(Object.keys(DEPTH_ACTIONS) as ReadingDepth[]).map((id) => (
        <button
          key={id}
          type="button"
          className={chipClass(depth === id)}
          aria-pressed={depth === id}
          data-action={DEPTH_ACTIONS[id]}
          onClick={() => dispatch(DEPTH_ACTIONS[id], { source: 'button' })}
        >
          {labels[id]}
        </button>
      ))}
    </fieldset>
  );
}

export function CapControls({ prefix = '' }: { readonly prefix?: string }): JSX.Element {
  const { state } = useBoard();
  const dispatch = useDispatch();
  const cap = state.tuning.dropCap;
  return (
    <fieldset className="df-tune-pills" aria-label="Drop cap">
      {CAP_ACTIONS.map(([val, label, action]) => (
        <button
          key={action}
          type="button"
          className={chipClass(cap === val)}
          aria-pressed={cap === val}
          data-action={action}
          onClick={() => dispatch(action, { source: 'button' })}
        >
          {prefix}
          {label}
        </button>
      ))}
    </fieldset>
  );
}

/** Time-Horizon Lens: the baseline the engine compares against (05-06 HORIZON_WINDOWS). */
export function LensControls(): JSX.Element {
  const { coreTuning } = useBoard();
  const dispatch = useDispatch();
  const lens = coreTuning.attention.horizonLens;
  return (
    <fieldset className="df-tune-pills" aria-label="Time lens">
      {LENSES.map(([id, label, action]) => (
        <button
          key={id}
          type="button"
          className={chipClass(lens === id)}
          aria-pressed={lens === id}
          data-action={action}
          onClick={() => dispatch(action, { source: 'button' })}
        >
          {label}
        </button>
      ))}
    </fieldset>
  );
}

/** Source Faucets: one per desk Watch; pressed means the source is open. */
export function FaucetControls(): JSX.Element | null {
  const { state, coreTuning } = useBoard();
  const dispatch = useDispatch();
  const faucets = deskFaucets(state.w);
  if (faucets.length === 0) return null;
  const closed = new Set(coreTuning.intake.intentionalGate.gatedSourceIds);
  return (
    <fieldset className="df-tune-pills" aria-label="Source faucets">
      {faucets.map((f) => {
        const on = !closed.has(`desk:${f.desk}`);
        return (
          <button
            key={f.desk}
            type="button"
            className={chipClass(on)}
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
  );
}

export function EssentialToggle(): JSX.Element {
  const { state } = useBoard();
  const dispatch = useDispatch();
  const on = state.tuning.essentialOnly;
  return (
    <button
      type="button"
      className={chipClass(on)}
      aria-pressed={on}
      data-action="tune:essential-toggle"
      onClick={() => dispatch('tune:essential-toggle', { source: 'button' })}
    >
      {on ? 'Essential only: On' : 'Essential only: Off'}
    </button>
  );
}

/** Privacy Curtain and Keep still. */
export function ProtectionControls(): JSX.Element {
  const { state } = useBoard();
  const dispatch = useDispatch();
  const t = state.tuning;
  return (
    <div className="df-tune-pills">
      <button
        type="button"
        className={chipClass(t.privacy)}
        aria-pressed={t.privacy}
        data-action="privacy:curtain"
        onClick={() => dispatch('privacy:curtain', { source: 'button' })}
      >
        <Icon name={t.privacy ? 'eye-off' : 'eye'} size={14} />
        <span>{t.privacy ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'}</span>
      </button>
      <button
        type="button"
        className={chipClass(t.stillMotion)}
        aria-pressed={t.stillMotion}
        data-action="board:keep-still"
        onClick={() => dispatch('board:keep-still', { source: 'button' })}
      >
        <span>{t.stillMotion ? 'Still motion: On' : 'Still motion: Off'}</span>
      </button>
    </div>
  );
}

export function TickerSection(): JSX.Element {
  const { state, updateTuning } = useBoard();
  const t = state.tuning;

  const toggleStream = (stream: TickerStreamId): void => {
    const has = t.tickerStreams.includes(stream);
    const next = has ? t.tickerStreams.filter((s) => s !== stream) : [...t.tickerStreams, stream];
    updateTuning({ tickerStreams: next }, `Updated ticker streams (${next.join(', ') || 'none'})`);
  };

  return (
    <section className="df-tune-section">
      <h3>Live ticker</h3>
      <div className="df-tune-pills">
        <button
          type="button"
          className={chipClass(t.tickerEnabled)}
          aria-pressed={t.tickerEnabled}
          onClick={() => updateTuning({ tickerEnabled: !t.tickerEnabled }, 'Toggled live ticker')}
        >
          <Icon name="radio" size={14} />
          <span>{t.tickerEnabled ? 'Ticker: On' : 'Ticker: Off'}</span>
        </button>
        {t.tickerEnabled
          ? SPEEDS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={chipClass(t.tickerSpeed === id)}
                aria-pressed={t.tickerSpeed === id}
                onClick={() => updateTuning({ tickerSpeed: id }, `Ticker speed: ${label}`)}
              >
                {label}
              </button>
            ))
          : null}
      </div>
      {t.tickerEnabled ? (
        <div className="df-tune-pills">
          {TICKER_STREAM_IDS.map((stream) => (
            <button
              key={stream}
              type="button"
              className={chipClass(t.tickerStreams.includes(stream))}
              aria-pressed={t.tickerStreams.includes(stream)}
              onClick={() => toggleStream(stream)}
            >
              {stream}
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export function LocationSection(): JSX.Element {
  const { state, setLocaleById, setUnits } = useBoard();
  return (
    <section className="df-tune-section">
      <div className="df-tune-section__head">
        <h3>Location &amp; weather units</h3>
        <span className="df-ws-badge">{state.locale.name}</span>
      </div>
      <div className="df-tune-pills">
        {(['nyc', 'chicago', 'sf'] as const).map((id) => (
          <button
            key={id}
            type="button"
            className={chipClass(state.locale.presetKey === id)}
            aria-pressed={state.locale.presetKey === id}
            onClick={() => setLocaleById(id)}
          >
            {PRESET_LOCALES[id].name}
          </button>
        ))}
        {(['auto', 'imperial', 'metric'] as readonly WeatherUnits[]).map((u) => (
          <button
            key={u}
            type="button"
            className={chipClass(state.units === u)}
            aria-pressed={state.units === u}
            onClick={() => setUnits(u)}
          >
            {u === 'auto' ? 'Auto' : u === 'imperial' ? '°F' : '°C'}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Active 24 h topic mutes, each with its unmute action; nothing when none are muted. */
export function MutedTopicsSection(): JSX.Element | null {
  const { state } = useBoard();
  const dispatch = useDispatch();
  const mutedIds = Object.keys(state.tuning.mutedTopics);
  if (mutedIds.length === 0) return null;
  return (
    <section className="df-tune-section">
      <h3>Muted topics (24h)</h3>
      <div className="df-tune-pills">
        {mutedIds.map((id) => {
          const name = state.w.find((w) => w.id === id)?.name ?? id;
          return (
            <button
              key={id}
              type="button"
              className="df-chip"
              data-action="topic:unmute"
              onClick={() => dispatch('topic:unmute', { targetId: id, source: 'button' })}
            >
              <span>Unmute {name}</span>
              <Icon name="x" size={12} />
            </button>
          );
        })}
      </div>
    </section>
  );
}

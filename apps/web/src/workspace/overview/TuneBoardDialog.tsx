import type { TuneActionId } from '@dayflow/ui';
import { type FormEvent, type JSX, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { PRESET_LOCALES, type WeatherUnits } from '../api/newsApi';
import type { TickerSpeed } from '../shell/Ticker';
import type { AppearanceMode } from '../state/appearanceBridge';
import { useBoard } from '../state/boardStore';
import {
  type DropCap,
  type ReadingDepth,
  TICKER_STREAM_IDS,
  type TickerStreamId,
  TUNING_PRESETS,
  type TuningPresetId,
} from '../state/tuningCodec';
import { Dialog } from '../ui/Dialog';
import { Icon } from '../ui/Icon';
import { showToast } from '../ui/Toast';

export interface TuneBoardDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly appearance: AppearanceMode;
  readonly onToggleAppearance: () => void;
}

/** Each preset button runs its registry action (D-18). */
const PRESET_ACTIONS: Readonly<Record<Exclude<TuningPresetId, 'custom'>, TuneActionId>> = {
  orient: 'tune:preset-orient',
  focus: 'tune:preset-focus',
  essential: 'tune:preset-essential',
};

const DEPTHS: readonly (readonly [ReadingDepth, string])[] = [
  ['orient', '30s Orient'],
  ['brief', '2m Brief'],
  ['deep', '10m Deep'],
];

const CAPS: readonly (readonly [DropCap, string])[] = [
  [3, '3'],
  [5, '5'],
  [10, '10'],
  ['all', 'All'],
];

const SPEEDS: readonly (readonly [TickerSpeed, string])[] = [
  ['gentle', 'Gentle'],
  ['slow', 'Slow'],
  ['steady', 'Steady'],
];

/**
 * Lazy-loaded Tune Board Dialog (`T` shortcut) supporting Simple/Advanced disclosure,
 * Orient/Focus/Essential presets, DF-TUNE-v1 import/export, Ticker controls, Location/Units,
 * Muted topics restoration, and Tuning Ledger history.
 */
export function TuneBoardDialog({
  open,
  onClose,
  appearance,
  onToggleAppearance,
}: TuneBoardDialogProps): JSX.Element {
  const { state, updateTuning, importTuningCode, setLocaleById, setUnits, coreTuningStore } =
    useBoard();
  const dispatch = useDispatch();

  const [codeInput, setCodeInput] = useState('');
  const t = state.tuning;
  const isAdv = t.uiMode === 'advanced';
  // The shareable code is the core format (D-23); the import field also reads 5.1 codes.
  const currentCode = coreTuningStore.exportCode();
  const history = coreTuningStore.getLedger();
  const reverted = new Set(
    history.flatMap((e) => (e.revertedByEntryId ? [e.revertedByEntryId] : [])),
  );
  const mutedIds = Object.keys(t.mutedTopics);

  const handleImport = (event: FormEvent): void => {
    event.preventDefault();
    if (importTuningCode(codeInput)) {
      setCodeInput('');
    }
  };

  const toggleStream = (stream: TickerStreamId): void => {
    const has = t.tickerStreams.includes(stream);
    const next = has ? t.tickerStreams.filter((s) => s !== stream) : [...t.tickerStreams, stream];
    updateTuning({ tickerStreams: next }, `Updated ticker streams (${next.join(', ') || 'none'})`);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Tune board"
      description="Presets, depth, decay, live ticker, location, and portable DF-TUNE-v1 codes."
      className="df-tune-dialog"
    >
      <div className="df-tune-stack">
        {/* Mode switcher: Simple vs Advanced */}
        <div className="df-tune-bar">
          <fieldset className="df-mini-seg" aria-label="Tuning disclosure mode">
            <button
              type="button"
              className={!isAdv ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
              aria-pressed={!isAdv}
              onClick={() => updateTuning({ uiMode: 'simple' }, 'Switched Tune to Simple')}
            >
              Simple
            </button>
            <button
              type="button"
              className={isAdv ? 'df-mini-seg__btn active' : 'df-mini-seg__btn'}
              aria-pressed={isAdv}
              onClick={() => updateTuning({ uiMode: 'advanced' }, 'Switched Tune to Advanced')}
            >
              Advanced
            </button>
          </fieldset>

          <button type="button" className="df-bento-pill-btn" onClick={onToggleAppearance}>
            <Icon name={appearance === 'dark' ? 'sun' : 'moon'} size={14} />
            <span>{appearance === 'dark' ? 'Dark' : 'Light'}</span>
          </button>
        </div>

        {/* Presets */}
        <section className="df-tune-section">
          <div className="df-tune-section__head">
            <h3>Mode preset</h3>
            {t.preset === 'custom' ? <span className="df-ws-badge">Custom</span> : null}
          </div>
          <fieldset className="df-tune-pills" aria-label="Mode presets">
            {Object.values(TUNING_PRESETS).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={t.preset === preset.id ? 'df-chip active' : 'df-chip'}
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
        </section>

        {/* Quick protection & ticker toggles */}
        <div className="df-tune-grid">
          <section className="df-tune-section">
            <h3>Protection &amp; stillness</h3>
            <div className="df-tune-pills">
              <button
                type="button"
                className={t.privacy ? 'df-chip active' : 'df-chip'}
                aria-pressed={t.privacy}
                data-action="privacy:curtain"
                onClick={() => dispatch('privacy:curtain', { source: 'button' })}
              >
                <Icon name={t.privacy ? 'eye-off' : 'eye'} size={14} />
                <span>{t.privacy ? 'Privacy curtain: On (P)' : 'Privacy curtain: Off (P)'}</span>
              </button>
              <button
                type="button"
                className={t.stillMotion ? 'df-chip active' : 'df-chip'}
                aria-pressed={t.stillMotion}
                data-action="board:keep-still"
                onClick={() => dispatch('board:keep-still', { source: 'button' })}
              >
                <span>{t.stillMotion ? 'Still motion: On' : 'Still motion: Off'}</span>
              </button>
            </div>
          </section>

          <section className="df-tune-section">
            <h3>Live ticker</h3>
            <div className="df-tune-pills">
              <button
                type="button"
                className={t.tickerEnabled ? 'df-chip active' : 'df-chip'}
                aria-pressed={t.tickerEnabled}
                onClick={() =>
                  updateTuning({ tickerEnabled: !t.tickerEnabled }, 'Toggled live ticker')
                }
              >
                <Icon name="radio" size={14} />
                <span>{t.tickerEnabled ? 'Ticker: On' : 'Ticker: Off'}</span>
              </button>
              {t.tickerEnabled
                ? SPEEDS.map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={t.tickerSpeed === id ? 'df-chip active' : 'df-chip'}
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
                    className={t.tickerStreams.includes(stream) ? 'df-chip active' : 'df-chip'}
                    aria-pressed={t.tickerStreams.includes(stream)}
                    onClick={() => toggleStream(stream)}
                  >
                    {stream}
                  </button>
                ))}
              </div>
            ) : null}
          </section>
        </div>

        {/* Location & Units */}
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
                className={state.locale.presetKey === id ? 'df-chip active' : 'df-chip'}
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
                className={state.units === u ? 'df-chip active' : 'df-chip'}
                aria-pressed={state.units === u}
                onClick={() => setUnits(u)}
              >
                {u === 'auto' ? 'Auto' : u === 'imperial' ? '°F' : '°C'}
              </button>
            ))}
          </div>
        </section>

        {/* Advanced controls */}
        {isAdv ? (
          <div className="df-tune-grid">
            <section className="df-tune-section">
              <h3>Reading depth &amp; cap</h3>
              <div className="df-tune-pills">
                {DEPTHS.map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={t.depth === id ? 'df-chip active' : 'df-chip'}
                    aria-pressed={t.depth === id}
                    onClick={() => updateTuning({ preset: 'custom', depth: id }, `Depth: ${label}`)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="df-tune-pills">
                {CAPS.map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={t.dropCap === val ? 'df-chip active' : 'df-chip'}
                    aria-pressed={t.dropCap === val}
                    onClick={() =>
                      updateTuning({ preset: 'custom', dropCap: val }, `Cap: ${label}`)
                    }
                  >
                    Cap {label}
                  </button>
                ))}
              </div>
              <label className="df-tune-check">
                <input
                  type="checkbox"
                  checked={t.mindfulGate}
                  onChange={(e) =>
                    updateTuning(
                      { preset: 'custom', mindfulGate: e.target.checked },
                      'Toggled mindful paging',
                    )
                  }
                />
                <span>Mindful paging (4 updates at a time)</span>
              </label>
            </section>

            <section className="df-tune-section">
              <h3>Ranking &amp; freshness</h3>
              <label className="df-slider-row">
                <span>
                  Half-life: <strong className="df-ws-tabular">{t.halfLife}h</strong>
                </span>
                <input
                  type="range"
                  min={24}
                  max={168}
                  step={12}
                  value={t.halfLife}
                  onChange={(e) =>
                    updateTuning(
                      { preset: 'custom', halfLife: Number(e.target.value) },
                      `Half-life ${e.target.value}h`,
                    )
                  }
                />
              </label>
              <label className="df-slider-row">
                <span>
                  Distinct source floor: <strong className="df-ws-tabular">{t.diversity}%</strong>
                </span>
                <input
                  type="range"
                  min={0}
                  max={50}
                  step={10}
                  value={t.diversity}
                  onChange={(e) =>
                    updateTuning(
                      { preset: 'custom', diversity: Number(e.target.value) },
                      `Source diversity ${e.target.value}%`,
                    )
                  }
                />
              </label>
            </section>
          </div>
        ) : null}

        {/* Muted topics */}
        {mutedIds.length > 0 ? (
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
        ) : null}

        {/* Portable DF-TUNE-v1 code */}
        <section className="df-tune-section">
          <div className="df-tune-section__head">
            <h3>Portable profile code</h3>
            <button
              type="button"
              className="df-bento-pill-btn"
              data-action="tune:export-code"
              onClick={() => dispatch('tune:export-code', { source: 'button' })}
            >
              Copy code
            </button>
          </div>
          <code className="df-tune-code">{currentCode}</code>
          <form className="df-tune-import" onSubmit={handleImport}>
            <input
              type="text"
              className="df-ws-search-input"
              aria-label="Import DF-TUNE-v1 profile code"
              placeholder="DF-TUNE-v1:{…} or DF-TUNE-v1::PRE-FOCUS::…"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value)}
            />
            <button type="submit" className="df-bento-cta">
              Apply
            </button>
          </form>
        </section>

        {/* Core tuning ledger: every change, each undoable through applyRollback */}
        {history.length > 0 ? (
          <section className="df-tune-section">
            <h3>Recent tuning history</h3>
            <ul className="df-ledger-list">
              {history.slice(0, 5).map((entry) => (
                <li key={entry.id} className="df-ledger-row">
                  <span>{entry.reason}</span>
                  {reverted.has(entry.id) ? (
                    <span className="df-bento-muted">Undone</span>
                  ) : (
                    <button
                      type="button"
                      className="df-bento-pill-btn"
                      aria-label={`Undo: ${entry.reason}`}
                      onClick={() => {
                        if (!coreTuningStore.rollback(entry.id)) showToast('Nothing to undo');
                      }}
                    >
                      Undo
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </Dialog>
  );
}

import { describeTuningProfile } from '@dayflow/core';
import { type FormEvent, type JSX, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { useBoard } from '../state/boardStore';
import type { ReadingDepth } from '../state/tuningCodec';
import { showToast } from '../ui/Toast';
import {
  CapControls,
  DepthControls,
  EssentialToggle,
  FaucetControls,
  LensControls,
  LocationSection,
  MutedTopicsSection,
  PresetControls,
  ProtectionControls,
  TickerSection,
} from './TuneSections';
import './tune.css';

/** The 5.1 Advanced names, kept so muscle memory and the 05-05 regression spec still hold. */
const DEPTH_LABELS: Readonly<Record<ReadingDepth, string>> = {
  orient: '30s Orient',
  brief: '2m Brief',
  deep: '10m Deep',
};

/**
 * L2 Tuning Studio, the Tune board's Advanced mode (Phase 4 D-11, TUNE-03). Everything the 5.1
 * Advanced view had (presets, protection, ticker, location, depth and cap, the ranking sliders, the
 * portable code and the history), plus the Time-Horizon Lens and Source Faucets as chips. 05-26 adds
 * chronotype, the Sensory Governor, digest export and the unified History card. Lazy-loaded.
 *
 * The two continuous sliders keep `updateTuning` (dials are not discrete actions, D-18). The import
 * form and history Undo call the store directly because they need a payload (05-18 handoff).
 */
export function TuneStudio(): JSX.Element {
  const { state, updateTuning, importTuningCode, coreTuningStore, coreTuning } = useBoard();
  const dispatch = useDispatch();
  const [codeInput, setCodeInput] = useState('');
  const t = state.tuning;
  const description = describeTuningProfile(coreTuning);
  // The shareable code is the core format (D-23); the import field also reads 5.1 codes.
  const currentCode = coreTuningStore.exportCode();
  const history = coreTuningStore.getLedger();
  const reverted = new Set(
    history.flatMap((e) => (e.revertedByEntryId ? [e.revertedByEntryId] : [])),
  );

  const handleImport = (event: FormEvent): void => {
    event.preventDefault();
    if (importTuningCode(codeInput)) {
      setCodeInput('');
    }
  };

  return (
    <div className="df-tune-stack" data-tune-panel="studio">
      <section className="df-tune-section" aria-label="What your tuning does">
        <div className="df-tune-section__head">
          <h3>Mode preset</h3>
          {t.preset === 'custom' ? <span className="df-ws-badge">Custom</span> : null}
        </div>
        <PresetControls />
        <p className="df-tune-summary">{description.summary}</p>
        <ul className="df-ledger-list" data-tune-summary="studio">
          {description.cards.map((card) => (
            <li key={card.id} className="df-ledger-row">
              <span>
                <strong>{card.title}:</strong> {card.body}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <div className="df-tune-cards df-tune-cards--studio">
        <section className="df-tune-section">
          <h3>Reading depth &amp; cap</h3>
          <DepthControls labels={DEPTH_LABELS} />
          <CapControls prefix="Cap " />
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

        <section className="df-tune-section">
          <h3>Time lens &amp; sources</h3>
          <LensControls />
          <FaucetControls />
          <div className="df-tune-pills">
            <EssentialToggle />
          </div>
        </section>

        <section className="df-tune-section">
          <h3>Protection &amp; stillness</h3>
          <ProtectionControls />
        </section>

        <TickerSection />
        <LocationSection />
      </div>

      <MutedTopicsSection />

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
      <section className="df-tune-section">
        <h3>Recent tuning history</h3>
        {history.length === 0 ? <p className="df-bento-muted">No tuning changes yet.</p> : null}
        <ul className="df-ledger-list" data-tune-history-count={history.length}>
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
    </div>
  );
}

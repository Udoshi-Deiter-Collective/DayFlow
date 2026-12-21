import {
  compileBreakingEvergreen,
  compileQuietComplete,
  compileSurprisesDeadlines,
  describeTuningProfile,
  type TuningProfile,
} from '@dayflow/core';
import { type FormEvent, type JSX, useEffect, useId, useRef, useState } from 'react';
import { useDispatch } from '../actions/ActionDispatchProvider';
import { useBoard } from '../state/boardStore';
import { useKeyboardPrefs } from '../state/keyboardPrefs';
import type { ReadingDepth } from '../state/tuningCodec';
import { ChronotypeSchedule } from './studio/ChronotypeSchedule';
import { HistoryCard } from './studio/HistoryCard';
import { SensoryGovernor } from './studio/SensoryGovernor';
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

/** A continuous dial writes one ledger entry once it settles (D-18: dials are not actions). */
const SETTLE_MS = 300;

const clampUnit = (x: number): number => Math.max(-1, Math.min(1, x));
const quarter = (x: number): number => Math.round(clampUnit(x) * 4) / 4 + 0;

/** Where the Surprises ↔ Deadlines dial sits for a profile's D/H offsets (inverse of the compiler). */
const surprisesDeadlinesOf = (p: TuningProfile): number =>
  quarter((p.salienceOffsets.wH - p.salienceOffsets.wD) / 0.12);
/** The Quiet ↔ Complete dial runs Quiet on the left, so its value is `-q`. */
const quietCompleteOf = (p: TuningProfile): number => quarter(p.salienceOffsets.wQ / 0.06);

const lean = (v: number, left: string, right: string): string => {
  if (v === 0) return 'Balanced';
  const strength = Math.abs(v) >= 1 ? 'Strongly toward' : 'Toward';
  return `${strength} ${v < 0 ? left : right}`;
};

/**
 * A dial's value while it moves, and a commit that waits until it settles. A pending value is
 * committed on unmount, so closing the board mid-drag still saves it.
 */
function useSettledDial(value: number, commit: (v: number) => void): [number, (v: number) => void] {
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<number | null>(null);
  const commitRef = useRef(commit);
  commitRef.current = commit;

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      const last = pending.current;
      pending.current = null;
      if (last !== null) commitRef.current(last);
    },
    [],
  );

  const change = (v: number): void => {
    setDraft(v);
    pending.current = v;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      timer.current = null;
      const last = pending.current;
      pending.current = null;
      setDraft(null);
      if (last !== null) commitRef.current(last);
    }, SETTLE_MS);
  };
  return [draft ?? value, change];
}

interface DialProps {
  readonly label: string;
  readonly ends: readonly [string, string];
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly valueText: string;
  readonly onChange: (v: number) => void;
}

function Dial({ label, ends, min, max, step, value, valueText, onChange }: DialProps): JSX.Element {
  const id = useId();
  return (
    <div className="df-slider-row">
      <label htmlFor={id}>
        {label}: <strong>{valueText}</strong>
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="df-tune-dial__ends" aria-hidden="true">
        <span>{ends[0]}</span>
        <span>{ends[1]}</span>
      </span>
    </div>
  );
}

/**
 * The three plain-language dials (D-06, plan §5.1), compiled by core into bounded salience offsets,
 * plus the 5.1 distinct-source floor. No raw weight names are shown (P4: explainable before clever).
 */
function PlainDials(): JSX.Element {
  const { state, updateTuning, coreTuning, coreTuningStore } = useBoard();

  const [sd, setSd] = useSettledDial(surprisesDeadlinesOf(coreTuning), (s) => {
    coreTuningStore.update(
      (p) => ({
        ...p,
        activePreset: 'custom',
        salienceOffsets: { ...p.salienceOffsets, ...compileSurprisesDeadlines(s) },
      }),
      `Surprises or deadlines: ${lean(s, 'surprises', 'deadlines').toLowerCase()}`,
    );
  });
  const [be, setBe] = useSettledDial(coreTuning.intake.halfLifeHours, (h) => {
    const compiled = compileBreakingEvergreen(h);
    coreTuningStore.update(
      (p) => ({
        ...p,
        activePreset: 'custom',
        intake: { ...p.intake, halfLifeHours: compiled.halfLifeHours },
        salienceOffsets: { ...p.salienceOffsets, wN: compiled.wN },
      }),
      `Stories fade after about ${h} hours`,
    );
  });
  // Left is Quiet (q = +1), right is Complete (q = -1).
  const [qc, setQc] = useSettledDial(quietCompleteOf(coreTuning), (v) => {
    coreTuningStore.update(
      (p) => ({
        ...p,
        activePreset: 'custom',
        salienceOffsets: { ...p.salienceOffsets, wQ: compileQuietComplete(-v).wQ },
      }),
      `Quiet or complete: ${lean(v, 'quiet', 'complete').toLowerCase()}`,
    );
  });
  const [floor, setFloor] = useSettledDial(state.tuning.diversity, (d) =>
    updateTuning({ preset: 'custom', diversity: d }, `Source diversity ${d}%`),
  );

  return (
    <section className="df-tune-section">
      <h3>Balance &amp; freshness</h3>
      <Dial
        label="Surprises or deadlines"
        ends={['Surprises', 'Deadlines']}
        min={-1}
        max={1}
        step={0.25}
        value={sd}
        valueText={lean(sd, 'surprises', 'deadlines')}
        onChange={setSd}
      />
      <Dial
        label="Breaking or evergreen"
        ends={['Breaking', 'Evergreen']}
        min={24}
        max={168}
        step={12}
        value={be}
        valueText={`Stories fade after about ${be} hours`}
        onChange={setBe}
      />
      <Dial
        label="Quiet or complete"
        ends={['Quiet', 'Complete']}
        min={-1}
        max={1}
        step={0.25}
        value={qc}
        valueText={lean(qc, 'quiet', 'complete')}
        onChange={setQc}
      />
      <Dial
        label="Distinct source floor"
        ends={['Any', '50%']}
        min={0}
        max={50}
        step={10}
        value={floor}
        valueText={`${floor}% distinct sources`}
        onChange={setFloor}
      />
    </section>
  );
}

/** Rapid keyboard triage (D-19) is the single-key preference: one switch, one source of truth. */
function TriageSwitch(): JSX.Element {
  const { singleKeyShortcuts } = useKeyboardPrefs();
  const dispatch = useDispatch();
  const descId = useId();
  return (
    <div className="df-tune-switch-row">
      <button
        type="button"
        role="switch"
        className="df-tune-switch"
        aria-checked={singleKeyShortcuts}
        aria-describedby={descId}
        data-action="tune:triage-toggle"
        onClick={() => dispatch('tune:triage-toggle', { source: 'button' })}
      >
        <span className="df-tune-switch__track" aria-hidden="true">
          <span className="df-tune-switch__thumb" />
        </span>
        <span>Rapid keyboard triage</span>
      </button>
      <p id={descId} className="df-tune-card__body">
        J and K move through your board in order; S, X, M and Z snooze, shelve, mute and undo. Off
        turns every single-key shortcut off; Ctrl K or ⌘K still opens commands.
      </p>
    </div>
  );
}

/**
 * L2 Tuning Studio, the Tune board's Advanced mode (Phase 4 D-11, TUNE-03). Presets, depth and cap,
 * the plain dials, Time lens and Source faucets, protection with the Sensory Governor, ticker,
 * location, the chronotype schedule, rapid keyboard triage, digest export, the portable core code
 * and the unified History card (D-17). Lazy-loaded; nothing here reaches the main bundle.
 *
 * The import form calls the store directly because a code cannot travel through an action (05-18).
 */
export function TuneStudio(): JSX.Element {
  const { state, updateTuning, importTuningCode, coreTuningStore, coreTuning } = useBoard();
  const dispatch = useDispatch();
  const [codeInput, setCodeInput] = useState('');
  const t = state.tuning;
  const description = describeTuningProfile(coreTuning);
  // The shareable code is the core format (D-23); the import field also reads 5.1 codes.
  const currentCode = coreTuningStore.exportCode();

  const handleImport = (event: FormEvent): void => {
    event.preventDefault();
    if (importTuningCode(codeInput)) {
      setCodeInput('');
    }
  };

  return (
    <section className="df-tune-stack" data-tune-panel="studio" aria-label="Tuning Studio">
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

        <PlainDials />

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
          <SensoryGovernor />
        </section>

        <TickerSection />
        <LocationSection />
      </div>

      <div className="df-tune-cards">
        <section className="df-tune-section">
          <h3>Daily schedule</h3>
          <ChronotypeSchedule />
        </section>

        <section className="df-tune-section">
          <h3>Keyboard &amp; export</h3>
          <TriageSwitch />
          <div className="df-tune-pills">
            <button
              type="button"
              className="df-bento-pill-btn"
              data-action="digest:export"
              onClick={() => dispatch('digest:export', { source: 'button' })}
            >
              Export saved digest
            </button>
          </div>
        </section>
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

      <HistoryCard />
    </section>
  );
}

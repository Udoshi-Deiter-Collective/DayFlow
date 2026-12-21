import { describeTuningProfile, type TuningCardId } from '@dayflow/core';
import type { JSX, ReactNode } from 'react';
import { useBoard } from '../state/boardStore';
import type { ReadingDepth } from '../state/tuningCodec';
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

/** Plain labels: Simple shows no raw dial names (Phase 4 D-11). */
const DEPTH_LABELS: Readonly<Record<ReadingDepth, string>> = {
  orient: '30 s',
  brief: '2 min',
  deep: '10 min',
};

/** The everyday controls that sit under each plain-language card. */
const CARD_CONTROLS: Readonly<Partial<Record<TuningCardId, () => ReactNode>>> = {
  preset: () => <PresetControls />,
  bandwidth: () => <DepthControls labels={DEPTH_LABELS} />,
  horizon: () => <LensControls />,
  sensory: () => <ProtectionControls />,
  intake: () => (
    <>
      <CapControls />
      <div className="df-tune-pills">
        <EssentialToggle />
      </div>
      <FaucetControls />
    </>
  ),
};

/**
 * L1 Tuning Drawer, the Tune board's Simple mode (Phase 4 D-11, TUNE-03). Wide category cards whose
 * copy comes from `describeTuningProfile` over the core profile the engine reads, so the words
 * always match what the board is doing; each card carries its everyday controls. No sliders, no
 * ranking dials, no DF-TUNE-v1 strings: those live in the L2 studio. Lazy-loaded by the board.
 */
export function TuneDrawer(): JSX.Element {
  const { coreTuning } = useBoard();
  const description = describeTuningProfile(coreTuning);

  return (
    <div className="df-tune-stack" data-tune-panel="drawer">
      <p className="df-tune-summary">{description.summary}</p>

      <div className="df-tune-cards">
        {description.cards.map((card) => (
          <section key={card.id} className="df-tune-section" data-tune-card={card.id}>
            <h3>{card.title}</h3>
            <p className="df-tune-card__body">{card.body}</p>
            {CARD_CONTROLS[card.id]?.() ?? null}
          </section>
        ))}
      </div>

      <MutedTopicsSection />

      <div className="df-tune-grid">
        <TickerSection />
        <LocationSection />
      </div>
    </div>
  );
}

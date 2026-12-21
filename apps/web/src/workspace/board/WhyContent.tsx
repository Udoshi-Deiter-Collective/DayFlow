/**
 * The Why section (BOARD-03, D-14): why a Watch is where it is, in plain language, built only from
 * the engine's real decomposition through `describePlacement` (never the LLM). The spread renders it
 * as a full section; 05-22's anchored popover reuses it.
 *
 * Honesty (R3, T-05-07-03) lives in `describePlacement`: samples say "Sample" and never claim a
 * deviation, a provisional baseline says "Still learning your usual", and a fired recipe reads
 * "Rule matched: … (no effect on order)". A promoted Hub signal scores like a sample (it has no
 * desk history) but is live data, so it is described as a measured Watch and its sentence, which
 * would talk about a "usual" it cannot have, is left out. Plain text only (T-05-21-02).
 */

import type { WatchEvidence } from '@dayflow/core';
import { describePlacement, type HoldState } from '@dayflow/ui';
import { type JSX, useMemo } from 'react';
import type { RankedBoardItem } from '../state/boardEnginePort';
import { termShares, type WhyKind } from './spreadModel';

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const formatTime = (epochMs: number): string => TIME_FORMAT.format(epochMs);

export interface WhyContentProps {
  readonly item: Pick<RankedBoardItem, 'decomposition' | 'firedRecipes' | 'whySummary'>;
  readonly kind: WhyKind;
  readonly evidence?: WatchEvidence | undefined;
  readonly holdState: HoldState;
  readonly snoozedUntil?: number | null | undefined;
  readonly tuningNote?: string | undefined;
  /** A promoted Hub signal: live, never "Sample", and without a learned usual. */
  readonly hub?: boolean;
  /** The headline's level under the surrounding heading (3 in a popover, 4 in the spread). */
  readonly headingLevel?: 3 | 4;
}

export function WhyContent({
  item,
  kind,
  evidence,
  holdState,
  snoozedUntil,
  tuningNote,
  hub = false,
  headingLevel = 3,
}: WhyContentProps): JSX.Element {
  const decomposition = item.decomposition;
  const explanation = useMemo(() => {
    if (decomposition === undefined) return null;
    const firedRecipes = item.firedRecipes ?? decomposition.firedRecipes;
    return describePlacement({
      decomposition: { ...decomposition, firedRecipes },
      // A Hub signal is never "Sample" (R3 applies to Watches without a source).
      kind: hub ? 'weather-day' : kind,
      usualRatio: evidence?.usualRatio ?? null,
      hoursSinceNew: evidence?.hoursSinceNew ?? null,
      holdState,
      formatTime,
      ...(typeof snoozedUntil === 'number' ? { snoozedUntil } : {}),
      ...(tuningNote !== undefined ? { tuningNote } : {}),
    });
  }, [decomposition, item.firedRecipes, kind, hub, evidence, holdState, snoozedUntil, tuningNote]);
  const shares = useMemo(
    () =>
      explanation === null || decomposition === undefined
        ? []
        : termShares(decomposition, explanation.terms),
    [explanation, decomposition],
  );

  const Heading = headingLevel === 4 ? 'h4' : 'h3';

  if (explanation === null) {
    // The stub engine has no decomposition: say what it does know, and that it is the simple order.
    return (
      <div className="df-why">
        <Heading className="df-why__headline">{item.whySummary}</Heading>
        <p className="df-why__note">
          Simple ordering for now: the full reasons show once the board engine is running.
        </p>
      </div>
    );
  }

  return (
    <div className="df-why">
      <Heading className="df-why__headline">{explanation.headline}</Heading>
      {hub ? null : <p className="df-why__sentence">{explanation.sentence}</p>}
      {shares.length > 0 ? (
        <dl className="df-why__terms">
          {shares.map((s) => (
            <div className="df-why__term" key={s.label}>
              <dt>{s.label}</dt>
              <dd className="df-ws-tabular">{s.share}% of its score</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {explanation.ruleNote !== undefined ? (
        <p className="df-why__note">{explanation.ruleNote}</p>
      ) : null}
      {explanation.holdNote !== undefined ? (
        <p className="df-why__note">{explanation.holdNote}</p>
      ) : null}
      {explanation.tuningNote !== undefined ? (
        <p className="df-why__note">{explanation.tuningNote}</p>
      ) : null}
    </div>
  );
}

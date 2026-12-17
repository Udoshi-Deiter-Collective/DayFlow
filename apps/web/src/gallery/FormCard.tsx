/**
 * FormCard (D-07 / FORM-06) — one specimen cell in the gallery grid.
 *
 * Renders a single form at one size tier in one data state with clean Emberline metadata badges,
 * a fixed-footprint stage for SVG/table swapping, and a keyboard-accessible flip button (`f`).
 */

import type { DisplayState, FormTree, SizeTier } from '@widgethub/forms';
import { computeDisplayState } from '@widgethub/forms';
import { type JSX, useCallback, useMemo, useState } from 'react';
import { FORM_BUILDERS, type GalleryTwinModel, hasBuilder, TWIN_PROJECTORS } from './builders.js';
import { FormRenderer } from './FormRenderer.js';
import type { DataStateName, FormFixtures } from './fixtures.js';
import { displayArgsFor } from './fixtures.js';
import { TableTwinView } from './TableTwinView.js';

export interface FormCardProps {
  readonly fixtures: FormFixtures;
  readonly tier: SizeTier;
  readonly state: DataStateName;
}

const STATE_BADGE_TONE: Record<DataStateName, string> = {
  normal: 'wh-badge--neutral',
  forecast: 'wh-badge--info',
  stale: 'wh-badge--warning',
  error: 'wh-badge--error',
  provisional: 'wh-badge--brand',
};

function resolveTwin(fixtures: FormFixtures, display: DisplayState): GalleryTwinModel | null {
  const p = TWIN_PROJECTORS;
  if (fixtures.statTile !== undefined && p.statTile !== undefined)
    return p.statTile(fixtures.statTile, display);
  if (fixtures.bullet !== undefined && p.bullet !== undefined)
    return p.bullet(fixtures.bullet, display);
  if (fixtures.arcMeter !== undefined && p.arcMeter !== undefined)
    return p.arcMeter(fixtures.arcMeter, display);
  if (fixtures.sparkline !== undefined && p.sparkline !== undefined)
    return p.sparkline(fixtures.sparkline, display);
  if (fixtures.baselineBand !== undefined && p.baselineBand !== undefined)
    return p.baselineBand(fixtures.baselineBand, display);
  if (fixtures.horizonStrip !== undefined && p.horizonStrip !== undefined)
    return p.horizonStrip(fixtures.horizonStrip, display);
  if (fixtures.flow !== undefined && p.flow !== undefined) return p.flow(fixtures.flow, display);
  if (fixtures.heatGrid !== undefined && p.heatGrid !== undefined)
    return p.heatGrid(fixtures.heatGrid, display);
  if (fixtures.statusList !== undefined && p.statusList !== undefined)
    return p.statusList(fixtures.statusList, display);
  if (fixtures.hero !== undefined && p.hero !== undefined) return p.hero(fixtures.hero, display);
  return null;
}

function resolveTree(
  fixtures: FormFixtures,
  tier: SizeTier,
  display: DisplayState,
): FormTree | null {
  const b = FORM_BUILDERS;
  if (fixtures.statTile !== undefined && b.statTile !== undefined)
    return b.statTile(fixtures.statTile, tier, display);
  if (fixtures.bullet !== undefined && b.bullet !== undefined)
    return b.bullet(fixtures.bullet, tier, display);
  if (fixtures.arcMeter !== undefined && b.arcMeter !== undefined)
    return b.arcMeter(fixtures.arcMeter, tier, display);
  if (fixtures.sparkline !== undefined && b.sparkline !== undefined)
    return b.sparkline(fixtures.sparkline, tier, display);
  if (fixtures.baselineBand !== undefined && b.baselineBand !== undefined)
    return b.baselineBand(fixtures.baselineBand, tier, display);
  if (fixtures.horizonStrip !== undefined && b.horizonStrip !== undefined)
    return b.horizonStrip(fixtures.horizonStrip, tier, display);
  if (fixtures.flow !== undefined && b.flow !== undefined)
    return b.flow(fixtures.flow, tier, display);
  if (fixtures.heatGrid !== undefined && b.heatGrid !== undefined)
    return b.heatGrid(fixtures.heatGrid, tier, display);
  if (fixtures.statusList !== undefined && b.statusList !== undefined)
    return b.statusList(fixtures.statusList, tier, display);
  if (fixtures.hero !== undefined && b.hero !== undefined)
    return b.hero(fixtures.hero, tier, display);
  return null;
}

export function FormCard({ fixtures, tier, state }: FormCardProps): JSX.Element {
  const [showTwin, setShowTwin] = useState(false);

  const display = useMemo(() => computeDisplayState(displayArgsFor(state)), [state]);
  const tree = useMemo(() => resolveTree(fixtures, tier, display), [fixtures, tier, display]);
  const twin = useMemo(() => resolveTwin(fixtures, display), [fixtures, display]);

  const toggle = useCallback(() => setShowTwin((v) => !v), []);

  const onKeyDown = useCallback((e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      setShowTwin((v) => !v);
    }
  }, []);

  const placeholder = !hasBuilder(fixtures.formId);
  const specimenId = `${fixtures.formId}-${tier}-${state}`;

  return (
    <div
      className={`gallery-card${placeholder && !showTwin ? ' gallery-card--placeholder' : ''}`}
      data-testid={`specimen-${specimenId}`}
      data-form={fixtures.formId}
      data-tier={tier}
      data-state={state}
    >
      <div className="gallery-card__meta">
        <span className="gallery-card__tier">{tier}</span>
        <span className={`wh-badge ${STATE_BADGE_TONE[state]}`}>{state}</span>
      </div>

      <div className="gallery-card__stage">
        {showTwin ? (
          twin !== null ? (
            <TableTwinView model={twin} />
          ) : (
            <span>No twin available.</span>
          )
        ) : tree !== null ? (
          <FormRenderer tree={tree} />
        ) : (
          <span>
            Builder pending (Plan 02, same wave). Flip to the table twin for the full data.
          </span>
        )}
      </div>

      <div className="gallery-card__footer">
        <button
          type="button"
          className="gallery-card__toggle"
          aria-pressed={showTwin}
          onClick={toggle}
          onKeyDown={onKeyDown}
          data-testid={`flip-${specimenId}`}
        >
          {showTwin ? 'Show chart' : 'Show table'}
        </button>
        <span className="gallery-card__shortcut" aria-hidden="true">
          <kbd>f</kbd> to flip
        </span>
      </div>
    </div>
  );
}

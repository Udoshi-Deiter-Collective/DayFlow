/**
 * Gallery (D-01/D-03) — the permanent forms specimen sheet, reached via `?view=gallery&theme=<id>`.
 * This is the visual-regression subject (Plan 04 screenshots it) and the axe subject (Plan 04 scans
 * it), the human-UAT surface, and the later widget-developer reference. It mirrors Inspector.tsx:
 * a single main landmark, a single top-level heading, then descending heading levels (one h2 per
 * form section — never skipping a level, the a11y spec asserts this) and aria-labelledby sections.
 * Every colour is a Lumen wh token via gallery.css.
 *
 * Enumeration (D-03): every form × every size tier × every data state is a FormCard specimen. Tiers
 * are walked through `ladder(formId, tier)` so the gallery shows each form AND its degradation steps
 * (FORM-04 made visible). The LivePreview section (Task 3) is marked clearly additive — it is NOT
 * part of the regression matrix.
 */

import type { FormId, SizeTier } from '@dayflow/forms';
import { FORM_IDS, ladder } from '@dayflow/forms';
import type { JSX } from 'react';
import { FormCard } from './FormCard.js';
import type { DataStateName, FormFixtures } from './fixtures.js';
import { DATA_STATE_NAMES, GALLERY_FIXTURES, GALLERY_TIERS } from './fixtures.js';
import './gallery.css';
import { ThemeSwitcher } from '../sentinel/ThemeSwitcher.js';
import { LivePreview } from './LivePreview.js';

/** Human-readable section titles per form (the <h2> text). */
const FORM_TITLES: Record<FormId, string> = {
  'stat-tile': 'Stat tile',
  bullet: 'Bullet',
  'arc-meter': 'Arc meter',
  sparkline: 'Sparkline',
  'baseline-band': 'Baseline band',
  'horizon-strip': 'Horizon strip',
  flow: 'Flow',
  'heat-grid': 'Heat grid',
  'status-list': 'Status list',
  hero: 'Hero figure',
};

function fixturesFor(formId: FormId): FormFixtures | undefined {
  return GALLERY_FIXTURES.find((f) => f.formId === formId);
}

/** The ladder step this form degrades to at this tier — shown in the section note (FORM-04). */
function ladderLabel(formId: FormId, tier: SizeTier): string {
  return `${tier} → ${ladder(formId, tier)}`;
}

function FormSection({ formId }: { readonly formId: FormId }): JSX.Element | null {
  const fixtures = fixturesFor(formId);
  if (fixtures === undefined) return null;

  const headingId = `gallery-${formId}-heading`;

  return (
    <section className="gallery-section" aria-labelledby={headingId}>
      <h2 id={headingId}>{FORM_TITLES[formId]}</h2>
      <p className="gallery-section__note">
        {fixtures.caption}. Degradation ladder:{' '}
        {GALLERY_TIERS.map((tier) => ladderLabel(formId, tier)).join(', ')}.
      </p>
      <div className="gallery-grid">
        {GALLERY_TIERS.flatMap((tier) =>
          DATA_STATE_NAMES.map((state: DataStateName) => (
            <FormCard
              key={`${formId}-${tier}-${state}`}
              fixtures={fixtures}
              tier={tier}
              state={state}
            />
          )),
        )}
      </div>
    </section>
  );
}

export function Gallery(): JSX.Element {
  return (
    <main className="gallery" data-testid="gallery">
      <h1>
        <img className="df-brand-logo" src="/dayflow-logo.png" alt="" width={26} height={26} />
        DayFlow — forms gallery
      </h1>
      <p className="gallery__lede">
        The permanent specimen sheet for the nine-form grammar: every form across its size tiers and
        every data state (normal, forecast, stale, error, provisional). What CI screenshots is what
        a human inspects. Every colour is a <code>--df-*</code> token; the forms render from the
        platform-agnostic <code>@dayflow/forms</code> tree through the thin React→SVG renderer.
      </p>

      <div className="gallery-header">
        <nav className="gallery-nav">
          <a href="?view=sentinel">← Token sheet (sentinel)</a>
        </nav>
        <ThemeSwitcher />
      </div>

      <LivePreview />

      {FORM_IDS.map((formId) => (
        <FormSection key={formId} formId={formId} />
      ))}
    </main>
  );
}

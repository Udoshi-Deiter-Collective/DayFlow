/**
 * TokenSheet — the Phase-1 visual-regression and accessibility subject.
 *
 * It renders, for the currently selected theme, every Lumen token group as a labelled, accessible
 * region. It is the only thing Phase 1 produces that has pixels, an accessibility tree, and a
 * bundle, so the visual, a11y, and perf suites assert against it until @widgethub/forms exists
 * (Phase 3). Every colour is consumed through a --wh-* custom property emitted by
 * packages/tokens/generated/themes.css — plan 04's raw-colour and reference-integrity scans are
 * meaningful only because this sheet introduces no raw literals and no dangling token names.
 *
 * Accessibility contract (axe + the explicit non-axe assertions in e2e/a11y.spec.ts check these):
 *   - exactly one <h1>, descending heading levels, no skip
 *   - every <section> has aria-labelledby pointing at a real heading
 *   - swatch lists are <ul>/<li>, never bare divs
 *   - every colour sample carries a text equivalent beside the mark (never text in the data colour)
 *   - no positive tabindex, no aria-hidden on anything focusable
 */

import type { JSX } from 'react';

interface CategoricalSlot {
  readonly slot: number;
  readonly hue: string;
  readonly token: string;
}

// Slot order is the colourblind-safety mechanism (DESIGN_SYSTEM.md "Categorical slots").
const CATEGORICAL_SLOTS: readonly CategoricalSlot[] = [
  { slot: 1, hue: 'blue', token: '--wh-cat-1' },
  { slot: 2, hue: 'orange', token: '--wh-cat-2' },
  { slot: 3, hue: 'aqua', token: '--wh-cat-3' },
  { slot: 4, hue: 'yellow', token: '--wh-cat-4' },
  { slot: 5, hue: 'magenta', token: '--wh-cat-5' },
  { slot: 6, hue: 'green', token: '--wh-cat-6' },
  { slot: 7, hue: 'violet', token: '--wh-cat-7' },
  { slot: 8, hue: 'red', token: '--wh-cat-8' },
];

interface StatusEntry {
  readonly id: 'good' | 'warning' | 'serious' | 'critical';
  readonly label: string;
  readonly glyph: string;
  readonly token: string;
}

// Status never rides on hue alone — each ships with an icon and a text label (DESIGN_SYSTEM.md).
const STATUS_ENTRIES: readonly StatusEntry[] = [
  { id: 'good', label: 'Good', glyph: '✓', token: '--wh-status-good' },
  { id: 'warning', label: 'Warning', glyph: '△', token: '--wh-status-warning' },
  { id: 'serious', label: 'Serious', glyph: '◆', token: '--wh-status-serious' },
  { id: 'critical', label: 'Critical', glyph: '✕', token: '--wh-status-critical' },
];

const SEQUENTIAL_STEPS = [100, 200, 300, 400, 500, 600, 700] as const;

export function TokenSheet(): JSX.Element {
  return (
    <>
      <section className="section" aria-labelledby="surfaces-heading">
        <h2 id="surfaces-heading">Surfaces</h2>
        <ul className="swatch-list">
          <li className="swatch">
            <span className="swatch__mark" style={{ background: 'var(--wh-surface-chart)' }} />
            <span className="swatch__label">
              Chart plate
              <small>--wh-surface-chart</small>
            </span>
          </li>
          <li className="swatch">
            <span className="swatch__mark" style={{ background: 'var(--wh-surface-page)' }} />
            <span className="swatch__label">
              Page plane
              <small>--wh-surface-page</small>
            </span>
          </li>
        </ul>
      </section>

      <section className="section" aria-labelledby="categorical-heading">
        <h2 id="categorical-heading">Categorical slots 1–8</h2>
        <ul className="swatch-list">
          {CATEGORICAL_SLOTS.map((entry) => (
            <li className="swatch" key={entry.token}>
              <span className="swatch__mark" style={{ background: `var(${entry.token})` }} />
              <span className="swatch__label">
                {`Slot ${entry.slot} · ${entry.hue}`}
                <small>{entry.token}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="section" aria-labelledby="ink-heading">
        <h2 id="ink-heading">Ink ramp</h2>
        <p className="ink-sample--primary">
          Primary ink — values and headings.{' '}
          <span className="ink-sample__floor">role floor 4.5:1 · --wh-ink-primary</span>
        </p>
        <p className="ink-sample--secondary">
          Secondary ink — labels and legends.{' '}
          <span className="ink-sample__floor">role floor 4.5:1 · --wh-ink-secondary</span>
        </p>
        <p className="ink-sample--muted">
          <span className="ink-sample__chip" aria-hidden="true" />
          Muted ink — axis and caption chrome only, never body text.{' '}
          <span className="ink-sample__floor">role floor 3:1 · --wh-ink-muted</span>
        </p>
      </section>

      <section className="section" aria-labelledby="chrome-heading">
        <h2 id="chrome-heading">Chrome hairlines</h2>
        <p className="ink-sample__floor">
          Gridline and baseline hairlines are decorative chrome, exempt from contrast floors.
        </p>
        <div className="chrome-hairline chrome-hairline--gridline" />
        <p className="ink-sample__floor">--wh-chrome-gridline (decorative)</p>
        <div className="chrome-hairline chrome-hairline--baseline" />
        <p className="ink-sample__floor">--wh-chrome-baseline (decorative)</p>
      </section>

      <section className="section" aria-labelledby="status-heading">
        <h2 id="status-heading">Status</h2>
        <ul className="swatch-list">
          {STATUS_ENTRIES.map((entry) => (
            <li className={`status-row status-row--${entry.id}`} key={entry.token}>
              <span className="status-row__dot" />
              <span className="status-row__icon" aria-hidden="true">
                {entry.glyph}
              </span>
              <span className="swatch__label">
                {entry.label}
                <small>{entry.token}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="section" aria-labelledby="sequential-heading">
        <h2 id="sequential-heading">Sequential blue 100–700</h2>
        <div className="ramp">
          {SEQUENTIAL_STEPS.map((step) => (
            <span className="ramp__step" key={step}>
              <span className={`ramp__cell ramp__cell--s${step}`} />
              {step}
            </span>
          ))}
        </div>
        <p className="ink-sample__floor">One hue, light to dark — e.g. --wh-seq-blue-500.</p>

        <h3 id="diverging-heading">Diverging poles with neutral midpoint</h3>
        <div className="diverging" role="img" aria-labelledby="diverging-heading">
          <span className="diverging__cell diverging__pole--blue" />
          <span className="diverging__cell diverging__mid" />
          <span className="diverging__cell diverging__pole--red" />
        </div>
        <p className="ink-sample__floor">
          Blue pole · neutral gray midpoint (--wh-diverging-mid) · red pole.
        </p>
      </section>

      <section className="section" aria-labelledby="stat-tile-heading">
        <h2 id="stat-tile-heading">Stat-tile legibility strip (2×1 ≈ 148×72px)</h2>
        <div className="swatch-list">
          <div className="stat-tile">
            <span className="stat-tile__label">Spent this month</span>
            <span className="stat-tile__value">$4.2K</span>
            <span className="stat-tile__delta">
              <span className="up" aria-hidden="true">
                ▲
              </span>{' '}
              up 12% vs last month
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-tile__label">Resting HR</span>
            <span className="stat-tile__value">58</span>
            <span className="stat-tile__delta">−3 bpm vs 30-day baseline</span>
          </div>
        </div>
        <p className="ink-sample__floor">
          The terminal state of every degradation ladder; must stay legible at this size.
        </p>
      </section>
    </>
  );
}

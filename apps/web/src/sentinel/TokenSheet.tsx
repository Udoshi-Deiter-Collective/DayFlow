/**
 * TokenSheet — the DayFlow design system specimen sheet across all six validated themes.
 *
 * Showcases Emberline UI surfaces, action tokens, typography hierarchy, interactive control states,
 * and the full Lumen quantitative data palette (categorical slots, ink ramp, chrome hairlines,
 * status pairs, sequential & diverging ramps, and the 2×1 stat-tile legibility floor).
 *
 * Accessibility contract (a11y.spec.ts):
 *   - exactly one <h1> (provided by App), descending heading levels (h2 → h3), no skipped levels
 *   - every <section> has aria-labelledby pointing at a real heading
 *   - swatch lists are <ul>/<li>, never bare divs
 *   - every colour sample carries a text equivalent beside the mark (never text in data colour)
 */

import type { JSX } from 'react';

interface SwatchEntry {
  readonly label: string;
  readonly token: string;
}

const EMBERLINE_UI_ROLES: readonly SwatchEntry[] = [
  { label: 'Primary action', token: '--df-ui-primary' },
  { label: 'Primary container', token: '--df-ui-primary-container' },
  { label: 'Secondary', token: '--df-ui-secondary' },
  { label: 'Tertiary / Info', token: '--df-ui-tertiary' },
  { label: 'Background', token: '--df-ui-background' },
  { label: 'Surface', token: '--df-ui-surface' },
  { label: 'Surface container', token: '--df-ui-surface-container' },
  { label: 'Surface high', token: '--df-ui-surface-container-high' },
];

const CATEGORICAL_SLOTS: readonly { slot: number; hue: string; token: string }[] = [
  { slot: 1, hue: 'blue', token: '--df-cat-1' },
  { slot: 2, hue: 'orange', token: '--df-cat-2' },
  { slot: 3, hue: 'aqua', token: '--df-cat-3' },
  { slot: 4, hue: 'yellow', token: '--df-cat-4' },
  { slot: 5, hue: 'magenta', token: '--df-cat-5' },
  { slot: 6, hue: 'green', token: '--df-cat-6' },
  { slot: 7, hue: 'violet', token: '--df-cat-7' },
  { slot: 8, hue: 'red', token: '--df-cat-8' },
];

const STATUS_ENTRIES: readonly {
  id: 'good' | 'warning' | 'serious' | 'critical';
  label: string;
  glyph: string;
  token: string;
}[] = [
  { id: 'good', label: 'Good', glyph: '✓', token: '--df-status-good' },
  { id: 'warning', label: 'Warning', glyph: '△', token: '--df-status-warning' },
  { id: 'serious', label: 'Serious', glyph: '◆', token: '--df-status-serious' },
  { id: 'critical', label: 'Critical', glyph: '✕', token: '--df-status-critical' },
];

const SEQUENTIAL_STEPS = [100, 200, 300, 400, 500, 600, 700] as const;

export function TokenSheet(): JSX.Element {
  return (
    <>
      <section className="section" aria-labelledby="emberline-ui-heading">
        <h2 id="emberline-ui-heading">Cool Abyssal Liquid Glass roles</h2>
        <p className="section__lede">
          Translucent abyssal-slate surfaces, specular rims, and luminous ice-azure actions from{' '}
          <code>packages/tokens</code>.
        </p>
        <ul className="swatch-grid">
          {EMBERLINE_UI_ROLES.map((entry) => (
            <li className="swatch" key={entry.token}>
              <span className="swatch__mark" style={{ background: `var(${entry.token})` }} />
              <span className="swatch__label">
                {entry.label}
                <small>{entry.token}</small>
              </span>
            </li>
          ))}
        </ul>

        <h3 id="controls-heading">Actions &amp; status badges</h3>
        <div className="specimen-row">
          <button type="button" className="df-btn df-btn--primary">
            Primary action
          </button>
          <button type="button" className="df-btn df-btn--secondary">
            Secondary
          </button>
          <button type="button" className="df-btn df-btn--outline">
            Outline
          </button>
          <button type="button" className="df-btn df-btn--ghost">
            Ghost
          </button>
          <button type="button" className="df-btn df-btn--destructive">
            Destructive
          </button>
          <button type="button" className="df-btn df-btn--primary" disabled>
            Disabled
          </button>
        </div>
        <div className="specimen-row specimen-row--badges">
          <span className="df-badge df-badge--neutral">Neutral</span>
          <span className="df-badge df-badge--brand">Selected</span>
          <span className="df-badge df-badge--success">Verified</span>
          <span className="df-badge df-badge--warning">Provisional</span>
          <span className="df-badge df-badge--error">Action needed</span>
          <span className="df-badge df-badge--info">Forecast</span>
        </div>
      </section>

      <section className="section" aria-labelledby="surfaces-heading">
        <h2 id="surfaces-heading">Data surfaces</h2>
        <ul className="swatch-grid">
          <li className="swatch">
            <span className="swatch__mark" style={{ background: 'var(--df-surface-chart)' }} />
            <span className="swatch__label">
              Chart plate
              <small>--df-surface-chart</small>
            </span>
          </li>
          <li className="swatch">
            <span className="swatch__mark" style={{ background: 'var(--df-surface-page)' }} />
            <span className="swatch__label">
              Page plane
              <small>--df-surface-page</small>
            </span>
          </li>
        </ul>
      </section>

      <section className="section" aria-labelledby="categorical-heading">
        <h2 id="categorical-heading">Categorical slots 1–8</h2>
        <p className="section__lede">
          Fixed slot order validated across normal vision and color-vision simulations (ADR-0011).
        </p>
        <ul className="swatch-grid">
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
        <h2 id="ink-heading">Ink ramp &amp; typography</h2>
        <div className="ink-stack">
          <p className="ink-sample--primary">
            <strong>Primary ink</strong> — values and headings.{' '}
            <span className="ink-sample__floor">role floor 4.5:1 · --df-ink-primary</span>
          </p>
          <p className="ink-sample--secondary">
            <strong>Secondary ink</strong> — labels and legends.{' '}
            <span className="ink-sample__floor">role floor 4.5:1 · --df-ink-secondary</span>
          </p>
          <p className="ink-sample--muted">
            <span className="ink-sample__chip" aria-hidden="true" />
            Muted ink — axis and caption chrome only, never body text.{' '}
            <span className="ink-sample__floor">role floor 3:1 · --df-ink-muted</span>
          </p>
        </div>

        <h3 id="chrome-heading">Chrome hairlines</h3>
        <p className="ink-sample__floor">
          Gridline and baseline hairlines are solid decorative chrome, exempt from contrast floors.
        </p>
        <div className="chrome-hairline chrome-hairline--gridline" />
        <p className="ink-sample__floor">--df-chrome-gridline (decorative)</p>
        <div className="chrome-hairline chrome-hairline--baseline" />
        <p className="ink-sample__floor">--df-chrome-baseline (decorative)</p>
      </section>

      <section className="section" aria-labelledby="status-heading">
        <h2 id="status-heading">Data status</h2>
        <p className="section__lede">
          Reserved data-status tokens always pair color with an explicit icon and label.
        </p>
        <ul className="status-grid">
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
        <p className="ink-sample__floor">One hue, light to dark — e.g. --df-seq-blue-500.</p>

        <h3 id="diverging-heading">Diverging poles with neutral midpoint</h3>
        <div className="diverging" role="img" aria-labelledby="diverging-heading">
          <span className="diverging__cell diverging__pole--blue" />
          <span className="diverging__cell diverging__mid" />
          <span className="diverging__cell diverging__pole--red" />
        </div>
        <p className="ink-sample__floor">
          Blue pole · neutral gray midpoint (--df-diverging-mid) · red pole.
        </p>
      </section>

      <section className="section" aria-labelledby="stat-tile-heading">
        <h2 id="stat-tile-heading">Stat-tile legibility strip (2×1 ≈ 148×72px)</h2>
        <div className="stat-strip">
          <div className="stat-tile">
            <span className="stat-tile__label">Spent this month</span>
            <span className="stat-tile__value">$4.2K</span>
            <span className="stat-tile__delta">
              <span className="up" aria-hidden="true">
                ▲
              </span>{' '}
              +12% vs last mo
            </span>
          </div>
          <div className="stat-tile">
            <span className="stat-tile__label">Resting HR</span>
            <span className="stat-tile__value">58</span>
            <span className="stat-tile__delta">−3 bpm vs 30d base</span>
          </div>
        </div>
        <p className="ink-sample__floor">
          The terminal state of every degradation ladder; must stay legible without overflow at this
          size.
        </p>
      </section>
    </>
  );
}

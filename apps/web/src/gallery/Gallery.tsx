/**
 * Gallery (D-01/D-03) — the permanent forms specimen sheet, reached via `?view=gallery&theme=<id>`.
 * This is the visual-regression subject (Plan 04 screenshots it) and the axe subject (Plan 04 scans
 * it), the human-UAT surface, and the later widget-developer reference. It mirrors Inspector.tsx:
 * one <main>, one <h1>, descending heading levels, aria-labelledby sections. Every colour is a
 * --wh-* token via gallery.css.
 *
 * Task 1 establishes the surface shell + renderer; Task 2 fills it with the full form × tier × data
 * state enumeration and the flip-to-twin cards; Task 3 adds the theme switcher and live preview.
 */

import type { JSX } from 'react';
import './gallery.css';

export function Gallery(): JSX.Element {
  return (
    <main className="gallery" data-testid="gallery">
      <h1>WidgetHub — forms gallery</h1>
      <p className="gallery__lede">
        The permanent specimen sheet for the nine-form grammar: every form across its size tiers and
        every data state (normal, forecast, stale, error, provisional). What CI screenshots is what
        a human inspects. Every colour is a <code>--wh-*</code> token; the forms render from the
        platform-agnostic <code>@widgethub/forms</code> tree through the thin React→SVG renderer.
      </p>

      <nav className="gallery-nav">
        <a href="?view=sentinel">← Token sheet (sentinel)</a>
      </nav>

      <section className="gallery-section" aria-labelledby="gallery-intro-heading">
        <h2 id="gallery-intro-heading">Specimens</h2>
        <p className="gallery-section__note">Specimen enumeration lands in Task 2.</p>
      </section>
    </main>
  );
}

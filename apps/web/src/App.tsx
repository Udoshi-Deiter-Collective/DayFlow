import type { JSX } from 'react';
import { Inspector } from './inspector/Inspector';
import { ThemeSwitcher } from './sentinel/ThemeSwitcher';
import { TokenSheet } from './sentinel/TokenSheet';

/**
 * App shell. Two surfaces live side-by-side: the Phase-1 sentinel token sheet (the default view the
 * visual-regression + a11y baselines depend on) and the Phase-2 signals inspector, reached via
 * `?view=inspector`. The inspector is the ONLY thing gated behind the query param — the default
 * render (no `view`, or `view=sentinel`) is byte-identical to the Phase-1 sheet, so the pinned
 * screenshots and the a11y heading/axe checks on `/?theme=…` are unchanged.
 */
function readView(): 'inspector' | 'sentinel' {
  if (typeof window === 'undefined') return 'sentinel';
  return new URLSearchParams(window.location.search).get('view') === 'inspector'
    ? 'inspector'
    : 'sentinel';
}

export function App(): JSX.Element {
  if (readView() === 'inspector') {
    return <Inspector />;
  }

  return (
    <main className="sheet">
      <h1>WidgetHub — Lumen token sheet</h1>
      <p className="sheet__lede">
        The Phase-1 visual-regression, accessibility, and performance subject. Every colour is
        consumed from a <code>--wh-*</code> token; the four surfaces render from the same typed
        theme objects the palette validator checks.
      </p>
      <ThemeSwitcher />
      <TokenSheet />
    </main>
  );
}

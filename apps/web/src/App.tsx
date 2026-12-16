import type { JSX } from 'react';
import { Gallery } from './gallery/Gallery';
import { Inspector } from './inspector/Inspector';
import { ThemeSwitcher } from './sentinel/ThemeSwitcher';
import { TokenSheet } from './sentinel/TokenSheet';
import { ThemeProvider } from './theme/ThemeProvider';

/**
 * App shell. Three surfaces live side-by-side: the Phase-1 sentinel token sheet (the default view
 * the visual-regression + a11y baselines depend on), the Phase-2 signals inspector (`?view=inspector`),
 * and the Phase-3 forms gallery (`?view=gallery`). Only the non-sentinel surfaces are gated behind
 * the query param — the default render (no `view`, or `view=sentinel`) is byte-identical to the
 * Phase-1 sheet, so the pinned screenshots and the a11y heading/axe checks on `/?theme=…` are
 * unchanged.
 *
 * The whole app is wrapped in ONE <ThemeProvider> (D-09): it emits no DOM of its own (a context
 * provider), so the sentinel's rendered markup stays byte-identical, while the sentinel's
 * ThemeSwitcher, the inspector, and the gallery all consume the one shared theme mechanism
 * (?theme= > localStorage > prefers-color-scheme).
 *
 * ROUTING NOTE (RESEARCH Pitfall 2): index.html runs `location.replace('/alpha/index.html')` when
 * `pathname === '/'` AND no `?theme=` is set, so the React app only mounts when `?theme=` is present.
 * The gallery MUST therefore be reached via `?view=gallery&theme=<id>` so the redirect guard is
 * bypassed and `readView()` dispatches here. A bare `/gallery` path would screenshot the orbit demo.
 */
function readView(): 'inspector' | 'sentinel' | 'gallery' {
  if (typeof window === 'undefined') return 'sentinel';
  const view = new URLSearchParams(window.location.search).get('view');
  if (view === 'inspector') return 'inspector';
  if (view === 'gallery') return 'gallery';
  return 'sentinel';
}

function Surface(): JSX.Element {
  const view = readView();
  if (view === 'inspector') {
    return <Inspector />;
  }
  if (view === 'gallery') {
    return <Gallery />;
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

export function App(): JSX.Element {
  return (
    <ThemeProvider>
      <Surface />
    </ThemeProvider>
  );
}

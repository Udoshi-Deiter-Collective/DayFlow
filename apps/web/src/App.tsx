import type { JSX } from 'react';
import { Gallery } from './gallery/Gallery';
import { Inspector } from './inspector/Inspector';
import { ThemeSwitcher } from './sentinel/ThemeSwitcher';
import { TokenSheet } from './sentinel/TokenSheet';
import { ThemeProvider } from './theme/ThemeProvider';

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
      <h1>
        <img className="df-brand-logo" src="/dayflow-logo.png" alt="" width={26} height={26} />
        DayFlow design system
      </h1>
      <p className="sheet__lede">
        Compare the six themes and inspect the colors used by the nine data forms.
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

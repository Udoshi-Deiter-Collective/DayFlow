import type { JSX } from 'react';
import { Gallery } from './gallery/Gallery';
import { Inspector } from './inspector/Inspector';
import { ThemeSwitcher } from './sentinel/ThemeSwitcher';
import { TokenSheet } from './sentinel/TokenSheet';
import { ThemeProvider } from './theme/ThemeProvider';
import { Shell } from './ui/Shell';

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
    <Shell activeView="sentinel" mainClassName="sheet">
      <div className="df-page__header">
        <div className="df-page__intro">
          <h1>DayFlow design system</h1>
          <p className="df-page__lede">
            Compare the six validated surfaces and inspect Cool Abyssal Liquid Glass roles alongside
            the nine Lumen data forms.
          </p>
        </div>
      </div>
      <ThemeSwitcher />
      <TokenSheet />
    </Shell>
  );
}

export function App(): JSX.Element {
  return (
    <ThemeProvider>
      <Surface />
    </ThemeProvider>
  );
}

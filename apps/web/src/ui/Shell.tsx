/**
 * Emberline shared product shell (DESIGN.md §2 nav-topbar, §5 12-column shell, §8 skip link).
 * Provides consistent navigation across Design System (sentinel), Forms Gallery, Signals
 * Inspector, and the standalone Orbit demo without adding any extra <h1> elements.
 */

import type { JSX, ReactNode } from 'react';
import { useTheme } from '../theme/useTheme.js';
import './shell.css';

export type ShellView = 'sentinel' | 'gallery' | 'inspector';

export interface ShellProps {
  readonly activeView: ShellView;
  readonly mainClassName?: string;
  readonly mainTestId?: string;
  readonly children: ReactNode;
}

export function Shell({
  activeView,
  mainClassName,
  mainTestId,
  children,
}: ShellProps): JSX.Element {
  const { theme } = useTheme();
  const hrefFor = (view: ShellView): string => `/?view=${view}&theme=${theme}`;

  return (
    <>
      <a className="df-skip" href="#df-main">
        Skip to content
      </a>
      <header className="df-topbar">
        <div className="df-topbar__inner">
          <a className="df-topbar__brand" href={hrefFor('sentinel')}>
            <img className="df-brand-logo" src="/dayflow-logo.png" alt="" width={26} height={26} />
            <span className="df-brand-wordmark">
              <span className="df-brand-wordmark__day">Day</span>
              <span className="df-brand-wordmark__flow">Flow</span>
            </span>
          </a>
          <nav className="df-topbar__nav" aria-label="Workspace views">
            <a
              className="df-topbar__link"
              href={hrefFor('sentinel')}
              aria-current={activeView === 'sentinel' ? 'page' : undefined}
            >
              Design system
            </a>
            <a
              className="df-topbar__link"
              href={hrefFor('gallery')}
              aria-current={activeView === 'gallery' ? 'page' : undefined}
            >
              Forms gallery
            </a>
            <a
              className="df-topbar__link"
              href={hrefFor('inspector')}
              aria-current={activeView === 'inspector' ? 'page' : undefined}
            >
              Signals inspector
            </a>
            <a className="df-topbar__link df-topbar__link--orbit" href="/alpha/index.html">
              Orbit demo ↗
            </a>
          </nav>
        </div>
      </header>
      <main
        id="df-main"
        className={mainClassName ? `df-page ${mainClassName}` : 'df-page'}
        data-testid={mainTestId}
        tabIndex={-1}
      >
        {children}
      </main>
    </>
  );
}

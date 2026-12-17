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
      <a className="wh-skip" href="#wh-main">
        Skip to content
      </a>
      <header className="wh-topbar">
        <div className="wh-topbar__inner">
          <a className="wh-topbar__brand" href={hrefFor('sentinel')}>
            <span className="wh-topbar__sigil" aria-hidden="true" />
            <span>WidgetHub</span>
          </a>
          <nav className="wh-topbar__nav" aria-label="Workspace views">
            <a
              className="wh-topbar__link"
              href={hrefFor('sentinel')}
              aria-current={activeView === 'sentinel' ? 'page' : undefined}
            >
              Design system
            </a>
            <a
              className="wh-topbar__link"
              href={hrefFor('gallery')}
              aria-current={activeView === 'gallery' ? 'page' : undefined}
            >
              Forms gallery
            </a>
            <a
              className="wh-topbar__link"
              href={hrefFor('inspector')}
              aria-current={activeView === 'inspector' ? 'page' : undefined}
            >
              Signals inspector
            </a>
            <a className="wh-topbar__link wh-topbar__link--orbit" href="/alpha/index.html">
              Orbit demo ↗
            </a>
          </nav>
        </div>
      </header>
      <main
        id="wh-main"
        className={mainClassName ? `wh-page ${mainClassName}` : 'wh-page'}
        data-testid={mainTestId}
        tabIndex={-1}
      >
        {children}
      </main>
    </>
  );
}

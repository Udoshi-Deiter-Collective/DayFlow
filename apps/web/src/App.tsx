import { type JSX, lazy, Suspense } from 'react';
import { ThemeSwitcher } from './sentinel/ThemeSwitcher';
import { TokenSheet } from './sentinel/TokenSheet';
import { ThemeProvider } from './theme/ThemeProvider';
import { Shell } from './ui/Shell';

const Gallery = lazy(() => import('./gallery/Gallery').then((m) => ({ default: m.Gallery })));
const Inspector = lazy(() =>
  import('./inspector/Inspector').then((m) => ({ default: m.Inspector })),
);
const AdminApp = lazy(() => import('./admin/AdminApp').then((m) => ({ default: m.AdminApp })));
const WorkspaceApp = lazy(() =>
  import('./workspace/WorkspaceApp').then((m) => ({ default: m.WorkspaceApp })),
);

function readView(): 'inspector' | 'sentinel' | 'gallery' | 'admin' | 'workspace' {
  if (typeof window === 'undefined') return 'sentinel';
  const { pathname, search } = window.location;
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return 'admin';
  }
  if (pathname === '/next' || pathname.startsWith('/next/')) {
    return 'workspace';
  }
  const params = new URLSearchParams(search);
  if (params.get('ui') === 'next') return 'workspace';
  const view = params.get('view');
  if (view === 'admin') return 'admin';
  if (view === 'inspector') return 'inspector';
  if (view === 'gallery') return 'gallery';
  return 'sentinel';
}

function ViewFallback({ view }: { view: 'inspector' | 'gallery' }): JSX.Element {
  return (
    <Shell activeView={view}>
      <p className="df-page__lede">Loading…</p>
    </Shell>
  );
}

function Surface(): JSX.Element {
  const view = readView();
  if (view === 'workspace') {
    return (
      <Suspense fallback={<div className="df-page__lede">Loading DayFlow…</div>}>
        <WorkspaceApp />
      </Suspense>
    );
  }
  if (view === 'admin') {
    return (
      <Suspense fallback={<div style={{ padding: 24 }}>Loading DayFlow Administration…</div>}>
        <AdminApp />
      </Suspense>
    );
  }
  if (view === 'inspector') {
    return (
      <Suspense fallback={<ViewFallback view="inspector" />}>
        <Inspector />
      </Suspense>
    );
  }
  if (view === 'gallery') {
    return (
      <Suspense fallback={<ViewFallback view="gallery" />}>
        <Gallery />
      </Suspense>
    );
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

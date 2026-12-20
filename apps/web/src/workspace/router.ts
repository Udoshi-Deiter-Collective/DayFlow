import { useCallback, useEffect, useState } from 'react';

export type WorkspaceRoute =
  'overview' | 'orbit' | 'watches' | 'saved' | 'login' | 'request-account';

const VALID_ROUTES: readonly WorkspaceRoute[] = [
  'overview',
  'orbit',
  'watches',
  'saved',
  'login',
  'request-account',
];

function isWorkspaceRoute(value: string): value is WorkspaceRoute {
  return (VALID_ROUTES as readonly string[]).includes(value);
}

/**
 * Pure parser converting pathname + hash into a canonical WorkspaceRoute.
 * Supports both `/next/<route>` paths and legacy `#<route>` hash links.
 */
export function parseWorkspaceRoute(pathname: string, hash: string): WorkspaceRoute {
  const cleanHash = hash.replace(/^#/, '').split('?')[0]?.trim().toLowerCase() ?? '';
  if (isWorkspaceRoute(cleanHash)) {
    return cleanHash;
  }

  const trimmedPath = pathname.replace(/\/+$/, '');
  const subPath = trimmedPath.startsWith('/next/')
    ? trimmedPath.slice('/next/'.length).toLowerCase()
    : trimmedPath === '/next'
      ? ''
      : trimmedPath.replace(/^\/+/, '').toLowerCase();

  const firstSegment = subPath.split('/')[0] ?? '';
  if (isWorkspaceRoute(firstSegment)) {
    return firstSegment;
  }

  return 'overview';
}

export function buildWorkspacePath(route: WorkspaceRoute, basePath = '/next'): string {
  const normalizedBase = basePath.replace(/\/+$/, '');
  return route === 'overview' ? `${normalizedBase}/overview` : `${normalizedBase}/${route}`;
}

function readWindowRoute(): WorkspaceRoute {
  if (typeof window === 'undefined') return 'overview';
  return parseWorkspaceRoute(window.location.pathname, window.location.hash);
}

export interface NavigateOptions {
  readonly replace?: boolean;
}

export interface WorkspaceRouterState {
  readonly route: WorkspaceRoute;
  readonly navigate: (next: WorkspaceRoute, options?: NavigateOptions) => void;
}

/**
 * Lightweight zero-dependency History API router for the React 19 workspace.
 * Listens to both `popstate` and `hashchange` so legacy hash links stay compatible.
 */
export function useWorkspaceRoute(basePath = '/next'): WorkspaceRouterState {
  const [route, setRoute] = useState<WorkspaceRoute>(readWindowRoute);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sync = (): void => setRoute(readWindowRoute());
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('popstate', sync);
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  const navigate = useCallback(
    (next: WorkspaceRoute, options?: NavigateOptions): void => {
      setRoute(next);
      if (typeof window === 'undefined') return;
      const targetPath = buildWorkspacePath(next, basePath);
      const search = window.location.search;
      const url = `${targetPath}${search}`;
      if (options?.replace) {
        window.history.replaceState(null, '', url);
      } else {
        window.history.pushState(null, '', url);
      }
    },
    [basePath],
  );

  return { route, navigate };
}

import { useCallback, useEffect, useState } from 'react';

export type WorkspaceRoute =
  'overview' | 'orbit' | 'watches' | 'saved' | 'hub' | 'messages' | 'login' | 'request-account';

export const WORKSPACE_ROUTES: readonly WorkspaceRoute[] = [
  'overview',
  'orbit',
  'watches',
  'saved',
  'hub',
  'messages',
  'login',
  'request-account',
];

function isWorkspaceRoute(value: string): value is WorkspaceRoute {
  return (WORKSPACE_ROUTES as readonly string[]).includes(value);
}

/**
 * Returns `'/next'` when running under the dual-run `/next/*` prefix, or `''` at root `/`.
 */
export function detectWorkspaceBasePath(pathname: string): '' | '/next' {
  const trimmed = pathname.replace(/\/+$/, '');
  return trimmed === '/next' || trimmed.startsWith('/next/') ? '/next' : '';
}

/**
 * Strict canonical parser converting pathname + hash into a WorkspaceRoute.
 * - Explicit canonical paths ALWAYS take precedence over hash fragments (`/login#saved` -> `'login'`).
 * - Nested unknown paths (`/orbit/typo`) do NOT silently match their first segment.
 * - Legacy hash routes (`/#login`, `/next#orbit`, `/#welcome`, `/#glance`) are honored ONLY on
 *   bare entry paths (`/` or `/next`).
 */
export function parseWorkspaceRoute(pathname: string, hash: string): WorkspaceRoute {
  const trimmedPath = pathname.replace(/\/+$/, '');
  const subPath = trimmedPath.startsWith('/next/')
    ? trimmedPath.slice('/next/'.length).toLowerCase()
    : trimmedPath === '/next'
      ? ''
      : trimmedPath.replace(/^\/+/, '').toLowerCase();

  if (subPath.length > 0) {
    // Only accept exact single-segment canonical workspace routes.
    if (!subPath.includes('/') && isWorkspaceRoute(subPath)) {
      return subPath;
    }
    return 'overview';
  }

  // Bare entry path (`/` or `/next`): inspect legacy hash target if present.
  const cleanHash = hash.replace(/^#/, '').split('?')[0]?.trim().toLowerCase() ?? '';
  if (isWorkspaceRoute(cleanHash)) {
    return cleanHash;
  }
  return 'overview';
}

export interface ProviderCallbackSignal {
  readonly status: 'ok' | 'cancelled';
}

function parseProviderCallback(
  paramName: string,
  search: string,
  hash: string,
): ProviderCallbackSignal | null {
  const searchParams = new URLSearchParams(search);
  const hashQ = hash.indexOf('?');
  const hashParams = hashQ !== -1 ? new URLSearchParams(hash.slice(hashQ + 1)) : null;
  const raw = searchParams.get(paramName) ?? hashParams?.get(paramName);
  if (raw === 'ok' || raw === 'cancelled') {
    return { status: raw };
  }
  return null;
}

/**
 * Extracts Google Workspace OAuth return signals from either `#glance?google=...` or `?google=...`.
 */
export function parseGoogleCallback(search: string, hash: string): ProviderCallbackSignal | null {
  return parseProviderCallback('google', search, hash);
}

/**
 * Extracts Microsoft 365 OAuth return signals from either `#hub?microsoft=...` or `?microsoft=...`.
 */
export function parseMicrosoftCallback(
  search: string,
  hash: string,
): ProviderCallbackSignal | null {
  return parseProviderCallback('microsoft', search, hash);
}

/**
 * Extracts Slack OAuth return signals from either `#hub?slack=...` or `?slack=...`.
 */
export function parseSlackCallback(search: string, hash: string): ProviderCallbackSignal | null {
  return parseProviderCallback('slack', search, hash);
}

/**
 * Extracts GitHub Workspace OAuth return signals from either `#hub?github=...` or `?github=...`.
 */
export function parseGithubCallback(search: string, hash: string): ProviderCallbackSignal | null {
  return parseProviderCallback('github', search, hash);
}

/**
 * Extracts Dropbox OAuth return signals from either `#hub?dropbox=...` or `?dropbox=...`.
 */
export function parseDropboxCallback(search: string, hash: string): ProviderCallbackSignal | null {
  return parseProviderCallback('dropbox', search, hash);
}

/**
 * Extracts Spotify OAuth return signals from `#overview?spotify=...`, `#hub?spotify=...`, or `?spotify=...`.
 */
export function parseSpotifyCallback(search: string, hash: string): ProviderCallbackSignal | null {
  return parseProviderCallback('spotify', search, hash);
}

export function buildWorkspacePath(route: WorkspaceRoute, basePath = ''): string {
  const normalizedBase = basePath.replace(/\/+$/, '');
  return normalizedBase ? `${normalizedBase}/${route}` : `/${route}`;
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
  readonly basePath: '' | '/next';
  readonly navigate: (next: WorkspaceRoute, options?: NavigateOptions) => void;
}

/**
 * Lightweight zero-dependency History API router for the React 19 workspace.
 * Automatically adapts between root `/` and `/next/*` compatibility base paths.
 */
export function useWorkspaceRoute(explicitBasePath?: '' | '/next'): WorkspaceRouterState {
  const [route, setRoute] = useState<WorkspaceRoute>(readWindowRoute);
  const basePath: '' | '/next' =
    explicitBasePath ??
    (typeof window !== 'undefined' ? detectWorkspaceBasePath(window.location.pathname) : '');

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

  return { route, basePath, navigate };
}

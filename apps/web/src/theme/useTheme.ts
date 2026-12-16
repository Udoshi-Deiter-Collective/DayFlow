/**
 * useTheme — the app-level theme context hook (D-09 / FORM-07).
 *
 * The single source of truth for the active theme across every surface (sentinel, inspector,
 * gallery). `ThemeProvider` owns the state and the persistence/application side effects; this hook
 * is the typed consumer handle: `{ theme, setTheme }`. Kept in its own module so a component can
 * import the hook without pulling the provider's React tree, and so the context object has a stable
 * identity for fast-refresh.
 */

import type { ThemeId } from '@widgethub/tokens';
import { createContext, useContext } from 'react';

export interface ThemeContextValue {
  readonly theme: ThemeId;
  setTheme(next: ThemeId): void;
}

/**
 * The theme context. The default throws if a consumer is mounted outside a ThemeProvider — a loud
 * programmer error (fail-loudly-in-dev), never a silent wrong-theme fallback.
 */
export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (ctx === null) {
    throw new Error('useTheme must be used within a <ThemeProvider>');
  }
  return ctx;
}

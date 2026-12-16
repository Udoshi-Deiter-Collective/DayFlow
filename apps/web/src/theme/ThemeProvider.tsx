/**
 * ThemeProvider (D-09 / FORM-07) — the app-level theme owner, promoting the sentinel's dev-only
 * ThemeSwitcher mechanism to the whole app. One mechanism now drives the sentinel, the inspector,
 * and the gallery.
 *
 * Initial-theme precedence (DO NOT reorder — the visual/a11y specs depend on #1 winning):
 *   1. `?theme=<id>` query param when it is a valid ThemeId — so Playwright pins a surface
 *      deterministically. This MUST override everything else.
 *   2. else the `localStorage` persisted manual choice, when present and valid.
 *   3. else the system preference: `prefers-color-scheme: dark ? 'emberline-dark' : 'emberline-light'`.
 *
 * `applyTheme` sets `data-wh-theme` on `document.documentElement` — the unchanged mechanism that
 * packages/tokens/generated/themes.css keys on. A manual `setTheme` persists to localStorage under
 * the stable key `wh-theme`. A tampered persisted value is validated against THEME_IDS and ignored
 * if invalid (T-03-10) — it can never inject a selector or CSS.
 */

import type { ThemeId } from '@widgethub/tokens';
import { THEME_IDS, THEMES } from '@widgethub/tokens';
import { type JSX, type ReactNode, useCallback, useMemo, useState } from 'react';
import { ThemeContext } from './useTheme.js';

/** The localStorage key the manual choice persists under (stable — tests and reloads rely on it). */
export const THEME_STORAGE_KEY = 'wh-theme';

function isThemeId(value: string | null): value is ThemeId {
  return value !== null && (THEME_IDS as readonly string[]).includes(value);
}

/** Read the `?theme=` query param, validated (precedence #1). */
function themeFromQuery(): ThemeId | null {
  if (typeof window === 'undefined') return null;
  const requested = new URLSearchParams(window.location.search).get('theme');
  return isThemeId(requested) ? requested : null;
}

/** Read the persisted manual choice, validated against THEME_IDS (precedence #2; T-03-10 guard). */
function themeFromStorage(): ThemeId | null {
  if (typeof window === 'undefined') return null;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return isThemeId(stored) ? stored : null;
  } catch {
    // A blocked/absent localStorage (private mode, SSR) is not an error — fall through to #3.
    return null;
  }
}

/** The system-preference default (precedence #3): dark surface iff the OS asks for dark. */
function themeFromSystem(): ThemeId {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'emberline-dark'
      : 'emberline-light';
  }
  return 'emberline-light';
}

/** Resolve the initial theme by the fixed precedence. */
function resolveInitialTheme(): ThemeId {
  return themeFromQuery() ?? themeFromStorage() ?? themeFromSystem();
}

/** Apply the theme to the document root — the mechanism themes.css keys on (unchanged). */
function applyTheme(theme: ThemeId): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-wh-theme', theme);
    document.documentElement.style.colorScheme = THEMES[theme].mode;
  }
}

export interface ThemeProviderProps {
  readonly children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps): JSX.Element {
  const [theme, setThemeState] = useState<ThemeId>(() => {
    const initial = resolveInitialTheme();
    applyTheme(initial);
    return initial;
  });

  const setTheme = useCallback((next: ThemeId): void => {
    applyTheme(next);
    // A `?theme=` override is for deterministic test pinning; a manual selection is the user's
    // choice and persists. Persisting does not change precedence on the NEXT load (query still wins).
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      }
    } catch {
      // Persistence is best-effort; a blocked store must never break the in-session switch.
    }
    setThemeState(next);
  }, []);

  const value = useMemo(() => ({ theme, setTheme }), [theme, setTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

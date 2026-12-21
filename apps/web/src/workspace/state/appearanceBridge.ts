import type { ThemeId } from '@dayflow/tokens';
import { THEME_IDS, THEMES } from '@dayflow/tokens';
import { useCallback, useEffect, useRef } from 'react';
import { THEME_STORAGE_KEY } from '../../theme/ThemeProvider';
import { useTheme } from '../../theme/useTheme';
import { STORAGE_KEYS, workspaceStorage } from './storage';

export type AppearanceMode = 'dark' | 'light';

export function themeToAppearance(theme: ThemeId): AppearanceMode {
  return THEMES[theme].mode === 'dark' ? 'dark' : 'light';
}

export function appearanceToTheme(mode: AppearanceMode, currentTheme: ThemeId): ThemeId {
  if (THEMES[currentTheme].mode === mode) return currentTheme;
  const family = currentTheme.replace(/-(dark|light)$/, '');
  const candidate = `${family}-${mode}` as ThemeId;
  if (candidate in THEMES) return candidate;
  return mode === 'dark' ? 'lumen-dark' : 'lumen-light';
}

function hasExplicitThemeOverride(): boolean {
  if (typeof window === 'undefined') return false;
  const requested = new URLSearchParams(window.location.search).get('theme');
  if (requested && (THEME_IDS as readonly string[]).includes(requested)) return true;
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored && (THEME_IDS as readonly string[]).includes(stored)) return true;
  } catch {
    /* Ignore restricted storage */
  }
  return false;
}

export interface AppearanceBridge {
  readonly appearance: AppearanceMode;
  readonly theme: ThemeId;
  readonly setAppearance: (mode: AppearanceMode) => void;
  readonly toggleAppearance: () => void;
}

/**
 * Keeps React's `ThemeProvider` (`df-theme` / `data-df-theme`) and legacy Alpha's
 * `df-alpha-appearance` (`data-appearance`) synchronized in both directions.
 * Defaults the Workspace surface to Cool Abyssal Dark Glass (`lumen-dark`) when no
 * explicit `?theme=` or persisted `df-theme` / `df-alpha-appearance=light` exists.
 */
export function useAppearanceBridge(): AppearanceBridge {
  const { theme, setTheme } = useTheme();
  const appearance = themeToAppearance(theme);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    if (hasExplicitThemeOverride()) return;
    const savedAlpha = workspaceStorage.getItem(STORAGE_KEYS.appearance);
    const desiredMode: AppearanceMode = savedAlpha === 'light' ? 'light' : 'dark';
    if (THEMES[theme].mode !== desiredMode) {
      setTheme(desiredMode === 'dark' ? 'lumen-dark' : 'lumen-light');
    }
  }, [setTheme, theme]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.dataset['appearance'] = appearance;
    }
  }, [appearance]);

  const setAppearance = useCallback(
    (mode: AppearanceMode): void => {
      const nextTheme = appearanceToTheme(mode, theme);
      setTheme(nextTheme);
      workspaceStorage.setItem(STORAGE_KEYS.appearance, mode);
      if (typeof document !== 'undefined') {
        document.documentElement.dataset['appearance'] = mode;
      }
    },
    [setTheme, theme],
  );

  const toggleAppearance = useCallback((): void => {
    setAppearance(appearance === 'dark' ? 'light' : 'dark');
  }, [appearance, setAppearance]);

  return { appearance, theme, setAppearance, toggleAppearance };
}

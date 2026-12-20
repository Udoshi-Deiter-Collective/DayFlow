import type { ThemeId } from '@dayflow/tokens';
import { THEMES } from '@dayflow/tokens';
import { useCallback, useEffect } from 'react';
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

export interface AppearanceBridge {
  readonly appearance: AppearanceMode;
  readonly theme: ThemeId;
  readonly setAppearance: (mode: AppearanceMode) => void;
  readonly toggleAppearance: () => void;
}

/**
 * Keeps React's `ThemeProvider` (`df-theme` / `data-df-theme`) and legacy Alpha's
 * `df-alpha-appearance` (`data-appearance`) synchronized in both directions.
 */
export function useAppearanceBridge(): AppearanceBridge {
  const { theme, setTheme } = useTheme();
  const appearance = themeToAppearance(theme);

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

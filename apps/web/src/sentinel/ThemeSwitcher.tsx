/** The segmented theme picker follows the shared, validated six-theme registry. */
import { THEME_IDS, THEMES } from '@widgethub/tokens';
import type { JSX } from 'react';
import { useTheme } from '../theme/useTheme.js';

export function ThemeSwitcher(): JSX.Element {
  const { theme, setTheme } = useTheme();

  return (
    <fieldset className="theme-switcher">
      <legend>Theme surface</legend>
      <span className="theme-switcher__title" aria-hidden="true">
        Theme
      </span>
      {THEME_IDS.map((id) => (
        <label key={id}>
          <input
            type="radio"
            name="wh-theme"
            value={id}
            checked={theme === id}
            onChange={() => setTheme(id)}
          />
          <span>{THEMES[id].label}</span>
        </label>
      ))}
    </fieldset>
  );
}

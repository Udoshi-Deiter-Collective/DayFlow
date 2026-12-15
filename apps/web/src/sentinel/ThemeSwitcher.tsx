/**
 * ThemeSwitcher — a <fieldset> of four radios, one per THEME_IDS entry.
 *
 * Radios rather than a <select> so all four surfaces are simultaneously visible to the
 * visual-regression baseline and individually reachable by keyboard. The initial value is read
 * from the URL query parameter `?theme=` so the Playwright specs can navigate directly to a
 * surface; it falls back to `lumen-light`. Selecting a radio sets data-wh-theme on
 * document.documentElement, which is the attribute packages/tokens/generated/themes.css keys on.
 */

import type { ThemeId } from '@widgethub/tokens';
import { THEME_IDS } from '@widgethub/tokens';
import type { JSX } from 'react';
import { useState } from 'react';

const THEME_LABELS: Record<ThemeId, string> = {
  'lumen-light': 'Lumen Light',
  'lumen-dark': 'Lumen Dark',
  'paper-light': 'Paper Light',
  'carbon-dark': 'Carbon Dark',
};

const DEFAULT_THEME: ThemeId = 'lumen-light';

function isThemeId(value: string | null): value is ThemeId {
  return value !== null && (THEME_IDS as readonly string[]).includes(value);
}

function readInitialTheme(): ThemeId {
  if (typeof window === 'undefined') {
    return DEFAULT_THEME;
  }
  const requested = new URLSearchParams(window.location.search).get('theme');
  return isThemeId(requested) ? requested : DEFAULT_THEME;
}

function applyTheme(theme: ThemeId): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-wh-theme', theme);
  }
}

export function ThemeSwitcher(): JSX.Element {
  const [theme, setTheme] = useState<ThemeId>(() => {
    const initial = readInitialTheme();
    applyTheme(initial);
    return initial;
  });

  const onSelect = (next: ThemeId): void => {
    applyTheme(next);
    setTheme(next);
  };

  return (
    <fieldset className="theme-switcher">
      <legend>Theme surface</legend>
      {THEME_IDS.map((id) => (
        <label key={id}>
          <input
            type="radio"
            name="wh-theme"
            value={id}
            checked={theme === id}
            onChange={() => onSelect(id)}
          />
          {THEME_LABELS[id]}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * ThemeSwitcher — a <fieldset> of four radios, one per THEME_IDS entry.
 *
 * Radios rather than a <select> so all four surfaces are simultaneously visible to the
 * visual-regression baseline and individually reachable by keyboard. D-09 promotes the theme
 * mechanism to the app level: the switcher now consumes the SHARED `useTheme()` state (owned by
 * ThemeProvider) so the sentinel, inspector, and gallery all drive one mechanism with a single
 * precedence (?theme= > localStorage > prefers-color-scheme).
 *
 * CRITICAL (T-03-12): the RENDERED DOM here is byte-identical to the Phase-1 sentinel baseline —
 * same <fieldset class="theme-switcher">, same <legend>, same four labels in THEME_IDS order, same
 * input names/values/checked logic. Only the STATE SOURCE changed (local useState → useTheme). The
 * initial-theme read and the applyTheme side effect moved into ThemeProvider; the markup did not
 * change, so the pinned screenshots and the a11y heading spec still pass.
 */

import type { ThemeId } from '@widgethub/tokens';
import { THEME_IDS } from '@widgethub/tokens';
import type { JSX } from 'react';
import { useTheme } from '../theme/useTheme.js';

const THEME_LABELS: Record<ThemeId, string> = {
  'lumen-light': 'Lumen Light',
  'lumen-dark': 'Lumen Dark',
  'paper-light': 'Paper Light',
  'carbon-dark': 'Carbon Dark',
};

export function ThemeSwitcher(): JSX.Element {
  const { theme, setTheme } = useTheme();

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
            onChange={() => setTheme(id)}
          />
          {THEME_LABELS[id]}
        </label>
      ))}
    </fieldset>
  );
}

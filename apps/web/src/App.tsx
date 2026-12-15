import type { JSX } from 'react';
import { ThemeSwitcher } from './sentinel/ThemeSwitcher';
import { TokenSheet } from './sentinel/TokenSheet';

export function App(): JSX.Element {
  return (
    <main className="sheet">
      <h1>WidgetHub — Lumen token sheet</h1>
      <p className="sheet__lede">
        The Phase-1 visual-regression, accessibility, and performance subject. Every colour is
        consumed from a <code>--wh-*</code> token; the four surfaces render from the same typed
        theme objects the palette validator checks.
      </p>
      <ThemeSwitcher />
      <TokenSheet />
    </main>
  );
}

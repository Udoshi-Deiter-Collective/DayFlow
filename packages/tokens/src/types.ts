export type Hex = `#${string}`;

export type ThemeMode = 'light' | 'dark';

export type ThemeId =
  | 'lumen-light'
  | 'lumen-dark'
  | 'paper-light'
  | 'carbon-dark'
  | 'emberline-light'
  | 'emberline-dark';

/** The eight categorical identity slots, in fixed order. Order is the CVD-safety mechanism. */
export type CategoricalRamp = readonly [Hex, Hex, Hex, Hex, Hex, Hex, Hex, Hex];

export interface SurfacePair {
  /** The plate a form is drawn on. */
  readonly chart: Hex;
  /** The page behind the plates. */
  readonly page: Hex;
}

export interface InkRamp {
  /** Values, headings. Body-text role: 4.5:1 floor. */
  readonly primary: Hex;
  /** Labels, legends. Body-text role: 4.5:1 floor. */
  readonly secondary: Hex;
  /** Axis and caption chrome. Non-body role: 3:1 floor. Never use for body text. */
  readonly muted: Hex;
}

export interface ChromeRamp {
  /** Solid hairline, one step off surface, recessive. Decorative - exempt from contrast floors. */
  readonly gridline: Hex;
  /** The single baseline a form grows from. Decorative - exempt from contrast floors. */
  readonly baseline: Hex;
}

export interface Theme {
  readonly id: ThemeId;
  readonly label: string;
  readonly mode: ThemeMode;
  readonly surface: SurfacePair;
  readonly ink: InkRamp;
  readonly chrome: ChromeRamp;
  /** Becomes categorical slot 1 (DESIGN.md, Theming). */
  readonly accent: Hex;
  readonly categorical: CategoricalRamp;
  /** Neutral gray midpoint for the diverging ramp. Never a hue (normative rule: Diverging). */
  readonly divergingMidpoint: Hex;
  /** Card radius in px. A theme may set the radius scale. */
  readonly radiusPx: number;
}

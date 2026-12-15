import { SEQUENTIAL_BLUE } from '../palette/sequential.js';
import { STATUS, type StatusToken } from '../palette/status.js';
import type { Theme, ThemeId } from '../types.js';
import { type Cvd, contrast, deltaE, oklabOf, simulate } from './color.js';

/**
 * The eleven named palette rules, as pure functions over a Theme.
 *
 * Every threshold here is calibrated against the values measured with culori@4.0.2 on the shipped
 * palette and recorded in 01-04-PLAN.md <measured_palette> and in 01-04-SUMMARY.md. Do not round
 * them, do not loosen them, and do not tighten them without re-measuring - a threshold edit is a
 * reviewable diff in the gated PR (threat T-04-01). The `rationale` on each rule cites its normative
 * source in docs/DESIGN_SYSTEM.md.
 */

export interface RuleFinding {
  readonly ruleId: string;
  readonly themeId: ThemeId;
  /** e.g. 'cat-4|cat-5|trit' or 'ink.primary|surface.page' - stable, used as the exemption key. */
  readonly subject: string;
  readonly measured: number;
  readonly threshold: number;
  readonly message: string;
}

export interface PaletteRule {
  readonly id: string;
  readonly rationale: string;
  /** true: a finding fails the build. false: a finding is reported and ratcheted. */
  readonly blocking: boolean;
  readonly evaluate: (theme: Theme) => readonly RuleFinding[];
}

export interface ThemeValidation {
  readonly themeId: ThemeId;
  readonly blocking: readonly RuleFinding[];
  readonly reported: readonly RuleFinding[];
}

/**
 * chrome.gridline and chrome.baseline are decorative recessive hairlines
 * (DESIGN_SYSTEM.md Marks: "one step off surface, solid hairline, recessive").
 * Measured 1.24-1.39 and 1.48-1.75 against their own surfaces. They are exempt from every
 * contrast floor BY ROLE. Listed here so the exemption is visible, not silent.
 */
export const CONTRAST_EXEMPT_BY_ROLE = ['chrome.gridline', 'chrome.baseline'] as const;

/** The two surfaces every contrast rule evaluates against, in fixed order. */
const SURFACES = ['chart', 'page'] as const;

/** The three dichromacies, in the fixed order findings are emitted in. */
const CVDS: readonly Exclude<Cvd, 'normal'>[] = ['prot', 'deuter', 'trit'];

/** Round to two decimals for stable, readable finding output. */
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** The eight valid categorical slot indices — a literal union so tuple access yields Hex, never undefined. */
const SLOT_INDICES = [0, 1, 2, 3, 4, 5, 6, 7] as const;
type SlotIndex = (typeof SLOT_INDICES)[number];

/** The 7 adjacent categorical slot index pairs: (0,1) through (6,7). */
const ADJACENT_PAIRS: readonly (readonly [SlotIndex, SlotIndex])[] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [4, 5],
  [5, 6],
  [6, 7],
];

/** All 28 unordered categorical slot pairs, in deterministic (i<j) order. */
const ALL_PAIRS: readonly (readonly [SlotIndex, SlotIndex])[] = SLOT_INDICES.flatMap((i) =>
  SLOT_INDICES.filter((j) => j > i).map((j) => [i, j] as const),
);

const STATUS_TOKENS = Object.keys(STATUS) as StatusToken[];
const SEQUENTIAL_STEPS = [100, 200, 300, 400, 500, 600, 700] as const;

// --- Blocking rules (8) ---------------------------------------------------------------------------

const lightnessBand: PaletteRule = {
  id: 'lightness-band',
  rationale:
    'DESIGN_SYSTEM.md normative rule 4: every categorical slot must sit in a controlled lightness band. Measured L*100 range is 43.3 to 76.4, so [40, 80] has margin at both ends while still rejecting a near-white or near-black categorical slot that would vanish against a surface.',
  blocking: true,
  evaluate: (theme) =>
    theme.categorical.flatMap((hex, i) => {
      const { l } = oklabOf(hex);
      if (l >= 40 && l <= 80) {
        return [];
      }
      return [
        {
          ruleId: 'lightness-band',
          themeId: theme.id,
          subject: `cat-${i + 1}`,
          measured: r2(l),
          threshold: l < 40 ? 40 : 80,
          message: `categorical slot ${i + 1} (${hex}) has OKLab L*100 ${r2(l)}, outside the [40, 80] band`,
        },
      ];
    }),
};

const chromaFloor: PaletteRule = {
  id: 'chroma-floor',
  rationale:
    'DESIGN_SYSTEM.md normative rule 4: every categorical slot must carry enough chroma to read as a color. Measured floor is 12.8, so a >= 12 floor rejects a desaturated slot that would read as gray next to a real data series.',
  blocking: true,
  evaluate: (theme) =>
    theme.categorical.flatMap((hex, i) => {
      const { c } = oklabOf(hex);
      if (c >= 12) {
        return [];
      }
      return [
        {
          ruleId: 'chroma-floor',
          themeId: theme.id,
          subject: `cat-${i + 1}`,
          measured: r2(c),
          threshold: 12,
          message: `categorical slot ${i + 1} (${hex}) has chroma*100 ${r2(c)}, below the 12 floor`,
        },
      ];
    }),
};

const normalVisionSeparation: PaletteRule = {
  id: 'normal-vision-separation',
  rationale:
    'DESIGN_SYSTEM.md normative rule 4 verbatim: adjacent categorical slots must separate by dE >= 15 (OKLab x100) under normal vision. Measured minimum across all four themes is 19.3.',
  blocking: true,
  evaluate: (theme) =>
    ADJACENT_PAIRS.flatMap(([i, j]) => {
      const d = deltaE(theme.categorical[i], theme.categorical[j]);
      if (d >= 15) {
        return [];
      }
      return [
        {
          ruleId: 'normal-vision-separation',
          themeId: theme.id,
          subject: `cat-${i + 1}|cat-${j + 1}|normal`,
          measured: r2(d),
          threshold: 15,
          message: `adjacent slots ${i + 1} and ${j + 1} separate by dE ${r2(d)} under normal vision, below the 15 floor`,
        },
      ];
    }),
};

const cvdAdjacentSeparation: PaletteRule = {
  id: 'cvd-adjacent-separation',
  rationale:
    'DESIGN_SYSTEM.md normative rule 4 verbatim: adjacent categorical slots must separate by dE >= 8 (OKLab x100) under each dichromacy. Known to fail on slots 4-5 under tritanopia (7.5 light, 6.1 dark); that single pair carries a named, dated exemption in palette-exemptions.json. Do NOT weaken this rule to make the build green - the exemption, not a loosened threshold, is the sanctioned escape.',
  blocking: true,
  evaluate: (theme) =>
    ADJACENT_PAIRS.flatMap(([i, j]) =>
      CVDS.flatMap((cvd) => {
        const a = simulate(cvd, theme.categorical[i]);
        const b = simulate(cvd, theme.categorical[j]);
        const d = deltaE(a, b);
        if (d >= 8) {
          return [];
        }
        return [
          {
            ruleId: 'cvd-adjacent-separation',
            themeId: theme.id,
            subject: `cat-${i + 1}|cat-${j + 1}|${cvd}`,
            measured: r2(d),
            threshold: 8,
            message: `adjacent slots ${i + 1} and ${j + 1} separate by dE ${r2(d)} under ${cvd}, below the 8 floor`,
          },
        ];
      }),
    ),
};

const textContrastFloor: PaletteRule = {
  id: 'text-contrast-floor',
  rationale:
    'WCAG 2.2 AA normal text: ink.primary and ink.secondary are typed as body-text roles in packages/tokens/src/types.ts and must reach >= 4.5:1 against both the chart and page surfaces. Measured worst case 7.11, so the whole palette clears this with margin.',
  blocking: true,
  evaluate: (theme) =>
    (['primary', 'secondary'] as const).flatMap((role) =>
      SURFACES.flatMap((surface) => {
        const ratio = contrast(theme.ink[role], theme.surface[surface]);
        if (ratio >= 4.5) {
          return [];
        }
        return [
          {
            ruleId: 'text-contrast-floor',
            themeId: theme.id,
            subject: `ink.${role}|surface.${surface}`,
            measured: r2(ratio),
            threshold: 4.5,
            message: `ink.${role} (${theme.ink[role]}) on surface.${surface} (${theme.surface[surface]}) is ${r2(ratio)}:1, below the 4.5:1 WCAG AA text floor`,
          },
        ];
      }),
    ),
};

const chromeContrastFloor: PaletteRule = {
  id: 'chrome-contrast-floor',
  // The floor is 3.0, not 4.5, by role. docs/DESIGN_SYSTEM.md types this token as "Muted (axis)",
  // i.e. axis and caption chrome, and packages/tokens/src/types.ts documents it: "Never use for
  // body text". A 4.5 floor here would fail the shipped light palette at 3.24. WCAG 1.4.11
  // non-text / UI floor is 3:1, which is the correct contract for a non-body role.
  rationale:
    'ink.muted is typed "Muted (axis)" in docs/DESIGN_SYSTEM.md and "Never use for body text" in packages/tokens/src/types.ts, so its floor is the 3:1 WCAG 1.4.11 non-text contract, not the 4.5:1 body-text floor. Measured range 3.24 to 5.53; a 4.5 floor would fail the shipped light palette.',
  blocking: true,
  evaluate: (theme) =>
    SURFACES.flatMap((surface) => {
      const ratio = contrast(theme.ink.muted, theme.surface[surface]);
      if (ratio >= 3) {
        return [];
      }
      return [
        {
          ruleId: 'chrome-contrast-floor',
          themeId: theme.id,
          subject: `ink.muted|surface.${surface}`,
          measured: r2(ratio),
          threshold: 3,
          message: `ink.muted (${theme.ink.muted}) on surface.${surface} (${theme.surface[surface]}) is ${r2(ratio)}:1, below the 3:1 non-text floor`,
        },
      ];
    }),
};

const divergingNeutralMidpoint: PaletteRule = {
  id: 'diverging-neutral-midpoint',
  rationale:
    'DESIGN_SYSTEM.md normative Diverging rule: "Never a hue at the midpoint". The midpoint must be a genuine neutral gray, enforced as chroma*100 < 2. Measured 0.4 (light) and 0.5 (dark), so the rule passes with margin and still catches any hue slipped into the midpoint.',
  blocking: true,
  evaluate: (theme) => {
    const { c } = oklabOf(theme.divergingMidpoint);
    if (c < 2) {
      return [];
    }
    return [
      {
        ruleId: 'diverging-neutral-midpoint',
        themeId: theme.id,
        subject: 'divergingMidpoint',
        measured: r2(c),
        threshold: 2,
        message: `divergingMidpoint (${theme.divergingMidpoint}) has chroma*100 ${r2(c)}, not neutral (must be < 2)`,
      },
    ];
  },
};

const sequentialMonotonicLightness: PaletteRule = {
  id: 'sequential-monotonic-lightness',
  rationale:
    'DESIGN_SYSTEM.md normative Sequential rule: "One hue, light to dark. Never a rainbow." The SEQUENTIAL_BLUE ramp (steps 100 through 700) must be strictly decreasing in OKLab L. Measured 93.1 down to 40.0, strictly monotonic.',
  blocking: true,
  // SEQUENTIAL_BLUE is theme-independent, so this rule reports against the current theme id for a
  // uniform finding shape but reads the single shared ramp.
  evaluate: (theme) => {
    const findings: RuleFinding[] = [];
    for (let k = 1; k < SEQUENTIAL_STEPS.length; k += 1) {
      const prevStep = SEQUENTIAL_STEPS[k - 1] as (typeof SEQUENTIAL_STEPS)[number];
      const step = SEQUENTIAL_STEPS[k] as (typeof SEQUENTIAL_STEPS)[number];
      const prevL = oklabOf(SEQUENTIAL_BLUE[prevStep]).l;
      const curL = oklabOf(SEQUENTIAL_BLUE[step]).l;
      if (curL < prevL) {
        continue;
      }
      findings.push({
        ruleId: 'sequential-monotonic-lightness',
        themeId: theme.id,
        subject: `seq-${prevStep}|seq-${step}`,
        measured: r2(curL),
        threshold: r2(prevL),
        message: `sequential step ${step} (L ${r2(curL)}) is not darker than step ${prevStep} (L ${r2(prevL)}); the ramp must be strictly decreasing`,
      });
    }
    return findings;
  },
};

// --- Reported and ratcheted, not blocking (3) ----------------------------------------------------

const categoricalSurfaceContrast: PaletteRule = {
  id: 'categorical-surface-contrast',
  rationale:
    "Reported, not blocked: categorical fills are data marks separated by the mark spec's 2 px surface gap, its 2 px surface ring, and the adjacent-pair dE rules - not by surface contrast. Measured 2.11 to 8.33. Ratcheted so a slot can never silently get closer to its surface than it is today.",
  blocking: false,
  evaluate: (theme) =>
    theme.categorical.map((hex, i) => {
      const ratio = contrast(hex, theme.surface.chart);
      return {
        ruleId: 'categorical-surface-contrast',
        themeId: theme.id,
        subject: `cat-${i + 1}|surface.chart`,
        measured: r2(ratio),
        threshold: 0,
        message: `categorical slot ${i + 1} (${hex}) contrast against surface.chart is ${r2(ratio)}:1 (reported, ratcheted)`,
      };
    }),
};

const statusSurfaceContrast: PaletteRule = {
  id: 'status-surface-contrast',
  rationale:
    'Reported, not blocked: DESIGN_SYSTEM.md requires status to ship "with an icon and a text label so state never rides on hue alone", so hue is redundant and WCAG 1.4.11 does not bite. Measured 1.79 to 10.59. Phase 3 owns enforcing the icon-plus-label requirement in the forms layer; here the values are measured and ratcheted.',
  blocking: false,
  evaluate: (theme) =>
    STATUS_TOKENS.flatMap((token) =>
      SURFACES.map((surface) => {
        const ratio = contrast(STATUS[token], theme.surface[surface]);
        return {
          ruleId: 'status-surface-contrast',
          themeId: theme.id,
          subject: `status.${token}|surface.${surface}`,
          measured: r2(ratio),
          threshold: 0,
          message: `status ${token} (${STATUS[token]}) contrast against surface.${surface} is ${r2(ratio)}:1 (reported, ratcheted; icon+label enforced in Phase 3)`,
        };
      }),
    ),
};

const cvdAllPairsSeparation: PaletteRule = {
  id: 'cvd-all-pairs-separation',
  rationale:
    'Reported, not blocked: DESIGN_SYSTEM.md normative rule 3 explicitly accepts that "the full eight cannot clear all-pairs colorblind separation" and caps scatter/bubble/small-multiple forms at three series instead. Measuring all 28 pairs under each dichromacy gives Phase 3 the data to pick the safe three. Ratcheted so the achievable separation never silently degrades.',
  blocking: false,
  evaluate: (theme) =>
    ALL_PAIRS.flatMap(([i, j]) =>
      CVDS.map((cvd) => {
        const a = simulate(cvd, theme.categorical[i]);
        const b = simulate(cvd, theme.categorical[j]);
        const d = deltaE(a, b);
        return {
          ruleId: 'cvd-all-pairs-separation',
          themeId: theme.id,
          subject: `cat-${i + 1}|cat-${j + 1}|${cvd}`,
          measured: r2(d),
          threshold: 0,
          message: `slots ${i + 1} and ${j + 1} separate by dE ${r2(d)} under ${cvd} (reported, ratcheted)`,
        };
      }),
    ),
};

/**
 * The eleven rules in evaluation order: the eight blocking rules first, then the three reported.
 * validateTheme iterates this array in order, so findings are emitted deterministically.
 */
export const PALETTE_RULES: readonly PaletteRule[] = [
  lightnessBand,
  chromaFloor,
  normalVisionSeparation,
  cvdAdjacentSeparation,
  textContrastFloor,
  chromeContrastFloor,
  divergingNeutralMidpoint,
  sequentialMonotonicLightness,
  categoricalSurfaceContrast,
  statusSurfaceContrast,
  cvdAllPairsSeparation,
];

/**
 * Run every rule against one theme. Pure: reads no clock, mutates no input, and emits findings in a
 * deterministic order (PALETTE_RULES in array order; within a rule, slots in index order and CVDs in
 * the fixed order prot, deuter, trit).
 */
export const validateTheme = (theme: Theme): ThemeValidation => {
  const blocking: RuleFinding[] = [];
  const reported: RuleFinding[] = [];
  for (const rule of PALETTE_RULES) {
    const findings = rule.evaluate(theme);
    if (rule.blocking) {
      blocking.push(...findings);
    } else {
      reported.push(...findings);
    }
  }
  return { themeId: theme.id, blocking, reported };
};

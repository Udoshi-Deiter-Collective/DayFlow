import { describe, expect, it } from 'vitest';
import { SEQUENTIAL_BLUE } from '../palette/sequential.js';
import { STATUS } from '../palette/status.js';
import { THEME_IDS, THEMES } from './index.js';

const HEX = /^#[0-9a-f]{6}$/;

describe('theme registry', () => {
  it('THEME_IDS has length 6 and the exact six ids in order', () => {
    expect(THEME_IDS).toHaveLength(6);
    expect([...THEME_IDS]).toEqual([
      'lumen-light',
      'lumen-dark',
      'paper-light',
      'carbon-dark',
      'emberline-light',
      'emberline-dark',
    ]);
  });

  it('exactly three themes are light and exactly three are dark', () => {
    const modes = THEME_IDS.map((id) => THEMES[id].mode);
    expect(modes.filter((m) => m === 'light')).toHaveLength(3);
    expect(modes.filter((m) => m === 'dark')).toHaveLength(3);
  });

  it('every THEME_IDS entry resolves to a theme whose id matches its key', () => {
    for (const id of THEME_IDS) {
      expect(THEMES[id].id).toBe(id);
    }
  });
});

describe('per-theme invariants', () => {
  // Driven from THEME_IDS so a seventh theme added later is automatically covered.
  for (const id of THEME_IDS) {
    const theme = THEMES[id];

    describe(id, () => {
      it('categorical ramp has length 8', () => {
        expect(theme.categorical).toHaveLength(8);
      });

      it('every hex value is lowercase, six digits, no shorthand, no alpha', () => {
        const hexes = [
          theme.surface.chart,
          theme.surface.page,
          theme.ink.primary,
          theme.ink.secondary,
          theme.ink.muted,
          theme.chrome.gridline,
          theme.chrome.baseline,
          theme.accent,
          theme.divergingMidpoint,
          ...theme.categorical,
        ];
        for (const hex of hexes) {
          expect(hex).toMatch(HEX);
        }
      });

      it('categorical slot 1 equals the declared accent (the accent becomes slot 1)', () => {
        expect(theme.categorical[0]).toBe(theme.accent);
      });
    });
  }
});

describe('status is unthemeable', () => {
  it('STATUS is byte-identical when read through all six themes', () => {
    // A theme cannot reference a different status set: STATUS is a single frozen const outside the
    // Theme interface. Assert the object every theme would surface is the same reference and values.
    for (const id of THEME_IDS) {
      // THEMES carries no status field - the only status source is the shared const.
      expect('status' in THEMES[id]).toBe(false);
    }
    expect(STATUS).toEqual({
      good: '#0ca30c',
      warning: '#fab219',
      serious: '#ec835a',
      critical: '#d03b3b',
    });
  });
});

describe('sequential ramp agrees with the categorical slot', () => {
  it('SEQUENTIAL_BLUE has 7 steps keyed 100..700 and step 500 is the normative slot-1 light blue', () => {
    expect(Object.keys(SEQUENTIAL_BLUE)).toEqual(['100', '200', '300', '400', '500', '600', '700']);
    expect(SEQUENTIAL_BLUE[500]).toBe('#2a78d6');
    expect(SEQUENTIAL_BLUE[500]).toBe(THEMES['lumen-light'].accent);
  });
});

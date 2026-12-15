import { describe, expect, it } from 'vitest';

import { contrast, deltaE, oklabOf, simulate } from './color.js';

describe('oklabOf', () => {
  it('returns L approximately 57.5 and chroma approximately 16.3 on the x100 scale for #2a78d6', () => {
    const { l, c } = oklabOf('#2a78d6');
    expect(l).toBeCloseTo(57.53, 1);
    expect(c).toBeCloseTo(16.26, 1);
  });

  it('reports a near-neutral gray as very low chroma', () => {
    // The light diverging midpoint: measured chroma*100 = 0.41.
    expect(oklabOf('#f0efec').c).toBeLessThan(2);
  });
});

describe('deltaE', () => {
  it('returns approximately 33.6 for the blue/orange pair in OKLab x100 units', () => {
    expect(deltaE('#2a78d6', '#eb6834')).toBeCloseTo(33.59, 1);
  });

  it('is zero for identical colors', () => {
    expect(deltaE('#2a78d6', '#2a78d6')).toBeCloseTo(0, 5);
  });
});

describe('contrast', () => {
  it('returns approximately 19.17 for near-black ink on the light chart surface', () => {
    expect(contrast('#0b0b0b', '#fcfcfb')).toBeCloseTo(19.17, 1);
  });
});

describe('simulate', () => {
  it('normal vision is the identity: its dE to the raw color is zero', () => {
    expect(deltaE(simulate('normal', '#eda100'), '#eda100')).toBeCloseTo(0, 5);
  });

  it('separates the slot-4 yellow / slot-5 magenta pair by approximately 7.5 under tritanopia - the known failing pair', () => {
    // This is the load-bearing measurement: 7.50, NOT the 4.42 a hex round-trip would yield.
    // It is the value recorded in palette-exemptions.json measuredAtGrant and the Task 3 table.
    const d = deltaE(simulate('trit', '#eda100'), simulate('trit', '#e87ba4'));
    expect(d).toBeCloseTo(7.5, 1);
  });

  it('separates the same pair comfortably under protanopia and deuteranopia', () => {
    // Measured: prot 20.2, deuter 18.8 for this pair - well above the dE >= 8 floor.
    expect(deltaE(simulate('prot', '#eda100'), simulate('prot', '#e87ba4'))).toBeGreaterThan(8);
    expect(deltaE(simulate('deuter', '#eda100'), simulate('deuter', '#e87ba4'))).toBeGreaterThan(8);
  });
});

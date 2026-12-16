import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { FORM_IDS } from '../tree/form-ids.js';
import { LADDERS, ladder, SIZE_TIERS, type SizeTier } from './ladder.js';

describe('ladder — the degradation function (FORM-04 / D-06)', () => {
  it('renders the full form at the hero tier', () => {
    expect(ladder('flow', 'hero')).toBe('flow');
    expect(ladder('baseline-band', 'hero')).toBe('baseline-band');
    expect(ladder('arc-meter', 'hero')).toBe('arc-meter');
  });

  it('steps a long ladder down toward its terminal as the tier shrinks', () => {
    expect(ladder('flow', 'hero')).toBe('flow');
    expect(ladder('flow', 'primary')).toBe('stacked-bar');
    expect(ladder('flow', 'standard')).toBe('top3-status-list');
    expect(ladder('flow', 'compact')).toBe('stat-tile');
    expect(ladder('flow', 'shelved')).toBe('stat-tile');
  });

  it('terminates every form at stat-tile EXCEPT status-list', () => {
    for (const formId of FORM_IDS) {
      const terminal = ladder(formId, 'shelved');
      if (formId === 'status-list') {
        expect(terminal).toBe('count-and-severity-dot');
      } else {
        expect(terminal).toBe('stat-tile');
      }
    }
  });

  it('status-list degrades to count-and-severity-dot, never stat-tile', () => {
    expect(ladder('status-list', 'hero')).toBe('status-list');
    expect(ladder('status-list', 'compact')).toBe('count-and-severity-dot');
    expect(ladder('status-list', 'shelved')).toBe('count-and-severity-dot');
  });

  it('clamps a short ladder (stat-tile has one rung at every tier)', () => {
    for (const tier of SIZE_TIERS) {
      expect(ladder('stat-tile', tier)).toBe('stat-tile');
    }
  });

  const tierArb = fc.constantFrom<SizeTier>(...SIZE_TIERS);
  const formArb = fc.constantFrom(...FORM_IDS);

  it('property: result is always a member of the form ladder', () => {
    fc.assert(
      fc.property(formArb, tierArb, (formId, tier) => {
        const step = ladder(formId, tier);
        return LADDERS[formId].includes(step);
      }),
    );
  });

  it('property: monotone — a smaller tier never steps back UP the ladder', () => {
    fc.assert(
      fc.property(formArb, (formId) => {
        const rungs = LADDERS[formId];
        let prevIndex = -1;
        for (const tier of SIZE_TIERS) {
          const index = rungs.indexOf(ladder(formId, tier));
          if (index < prevIndex) return false;
          prevIndex = index;
        }
        return true;
      }),
    );
  });
});

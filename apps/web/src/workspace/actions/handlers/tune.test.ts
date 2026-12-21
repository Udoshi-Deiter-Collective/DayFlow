import { describe, expect, it } from 'vitest';
import { CORE_BASE_PROFILE } from '../../state/tuningBridge';
import { toggleFaucet } from './tune';

describe('toggleFaucet', () => {
  it('closes and reopens a desk through the desk:<desk> convention, immutably', () => {
    const closed = toggleFaucet(CORE_BASE_PROFILE, 'world');
    expect(closed.intake.intentionalGate.gatedSourceIds).toEqual(['desk:world']);
    expect(CORE_BASE_PROFILE.intake.intentionalGate.gatedSourceIds).toEqual([]);
    const two = toggleFaucet(closed, 'tech');
    expect(two.intake.intentionalGate.gatedSourceIds).toEqual(['desk:world', 'desk:tech']);
    const reopened = toggleFaucet(two, 'world');
    expect(reopened.intake.intentionalGate.gatedSourceIds).toEqual(['desk:tech']);
    // The faucet list is independent of the mindful gate switch.
    expect(reopened.intake.intentionalGate.enabled).toBe(false);
  });
});

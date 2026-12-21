import { describe, expect, it } from 'vitest';
import { CORE_BASE_PROFILE } from '../../state/tuningBridge';
import { KEEP_STILL_REASON, RELEASE_STILL_REASON } from './board';
import { sensoryReason, toggleFaucet, withSensory, withTriage } from './tune';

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

describe('Sensory Governor and rapid triage (05-26)', () => {
  it('records the board keep-still reasons for Still and for leaving Still', () => {
    expect(sensoryReason('standard', 'still')).toBe(KEEP_STILL_REASON);
    expect(sensoryReason('texture_first', 'still')).toBe(KEEP_STILL_REASON);
    expect(sensoryReason('still', 'standard')).toBe(RELEASE_STILL_REASON);
    expect(sensoryReason('texture_first', 'standard')).toBe('Sensory: standard');
    expect(sensoryReason('still', 'texture_first')).toBe('Sensory: texture first');
  });

  it('withSensory and withTriage return new profiles', () => {
    const still = withSensory(CORE_BASE_PROFILE, 'still');
    expect(still.attention.sensory).toBe('still');
    expect(CORE_BASE_PROFILE.attention.sensory).toBe('standard');
    const triage = withTriage(CORE_BASE_PROFILE, true);
    expect(triage.attention.rapidKeyboardTriage).toBe(true);
    expect(CORE_BASE_PROFILE.attention.rapidKeyboardTriage).toBe(false);
    expect(triage).not.toBe(CORE_BASE_PROFILE);
  });
});

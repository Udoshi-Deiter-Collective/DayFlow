import { describe, expect, it } from 'vitest';
import { FREEZE_REASONS } from '../orbit/motionFreeze';
import { type GlanceMotionInput, glanceMotion } from './glanceMotion';

const idle: GlanceMotionInput = {
  state: 'idle',
  open: false,
  stillMotion: false,
  halted: false,
  reasons: [],
};
const ACTIVE = ['listening', 'live', 'thinking', 'speaking'] as const;

describe('glanceMotion (ADR-0014 exemption 5)', () => {
  it('lets the idle loops run only while nothing holds them', () => {
    expect(glanceMotion(idle)).toBe('ambient');
    expect(glanceMotion({ ...idle, open: true })).toBe('frozen');
    expect(glanceMotion({ ...idle, stillMotion: true })).toBe('frozen');
    expect(glanceMotion({ ...idle, halted: true })).toBe('frozen');
  });

  it.each(FREEZE_REASONS)('holds the idle loops on %s', (reason) => {
    expect(glanceMotion({ ...idle, reasons: [reason] })).toBe('frozen');
  });

  it.each(ACTIVE)('shows %s while the user points at or types into the page', (state) => {
    const active = { ...idle, state, open: true };
    expect(glanceMotion(active)).toBe('active');
    expect(glanceMotion({ ...active, reasons: ['pointer', 'focus'] })).toBe('active');
  });

  it.each(ACTIVE)('holds %s on every other trigger', (state) => {
    const active = { ...idle, state, open: true };
    expect(glanceMotion({ ...active, stillMotion: true })).toBe('frozen');
    expect(glanceMotion({ ...active, halted: true })).toBe('frozen');
    for (const reason of FREEZE_REASONS.filter((r) => r !== 'pointer' && r !== 'focus')) {
      expect(glanceMotion({ ...active, reasons: ['pointer', reason] }), reason).toBe('frozen');
    }
  });
});

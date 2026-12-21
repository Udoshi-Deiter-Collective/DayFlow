import { describe, expect, it } from 'vitest';
import { engineStatusLabel } from './WorkspaceShell';

describe('engine status chip words (05-13)', () => {
  it('hides the chip when the stub was chosen', () => {
    expect(engineStatusLabel('stub', null)).toBeNull();
    expect(engineStatusLabel(undefined, undefined)).toBeNull();
  });

  it('says what the engine is doing, honestly', () => {
    expect(engineStatusLabel('starting', null)).toBe('Starting…');
    expect(engineStatusLabel('failed', null)).toBe('Simple ordering');
    expect(engineStatusLabel('live', 0)).toBe('Learning your usual · day 1 of 7');
    expect(engineStatusLabel('follower', 6)).toBe('Learning your usual · day 7 of 7');
    expect(engineStatusLabel('live', 7)).toBe('Live');
    expect(engineStatusLabel('live', null)).toBe('Live');
  });
});

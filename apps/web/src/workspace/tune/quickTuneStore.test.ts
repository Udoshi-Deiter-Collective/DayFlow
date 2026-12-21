import { afterEach, describe, expect, it } from 'vitest';
import { quickTune } from './quickTuneStore';

describe('quickTune (L0 popover open state, D-10)', () => {
  afterEach(() => quickTune.close());

  it('starts closed and toggles', () => {
    expect(quickTune.isOpen()).toBe(false);
    quickTune.toggle();
    expect(quickTune.isOpen()).toBe(true);
    quickTune.toggle();
    expect(quickTune.isOpen()).toBe(false);
  });

  it('notifies only on a real transition', () => {
    let calls = 0;
    const off = quickTune.subscribe(() => {
      calls += 1;
    });
    quickTune.open();
    quickTune.open();
    quickTune.close();
    quickTune.close();
    off();
    quickTune.open();
    expect(calls).toBe(2);
  });
});

import { describe, expect, it, vi } from 'vitest';
import { historyRequest } from './historyRequest';

describe('historyRequest', () => {
  it('is taken once per request and notifies subscribers', () => {
    const fn = vi.fn();
    const off = historyRequest.subscribe(fn);
    expect(historyRequest.take()).toBe(false);
    historyRequest.request();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(historyRequest.take()).toBe(true);
    expect(historyRequest.take()).toBe(false);
    off();
    historyRequest.request();
    expect(fn).toHaveBeenCalledTimes(1);
    expect(historyRequest.take()).toBe(true);
  });
});

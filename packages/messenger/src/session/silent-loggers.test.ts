import 'matrix-js-sdk';
import loglevel from 'loglevel';
import { logger } from 'matrix-js-sdk/lib/logger.js';
import { afterEach, expect, it, vi } from 'vitest';
import { silenceGlobalLoggers, silentLogger } from './silent-loggers.js';

const METHODS = ['log', 'trace', 'debug', 'info', 'warn', 'error'] as const;
afterEach(() => vi.restoreAllMocks());

it('silences the global logger, the children that exist, and those made later', () => {
  const spies = METHODS.map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
  const calls = (): number => spies.reduce((sum, spy) => sum + spy.mock.calls.length, 0);
  const levels = ['trace', 'debug', 'info', 'warn', 'error'] as const;
  const early = logger.getChild('early');
  early.warn('!room:x');
  // Without this the test would also pass if the SDK stopped using the console.
  expect(calls()).toBe(1);
  // The SDK made some when it was loaded.
  expect(Object.keys(loglevel.getLoggers()).length).toBeGreaterThan(2);

  silenceGlobalLoggers();
  const all = [logger, early, early.getChild('x'), logger.getChild('late'), silentLogger];
  for (const one of [...all, ...Object.values(loglevel.getLoggers()), silentLogger.getChild('x')]) {
    for (const level of levels) one[level]('!room:x');
  }
  expect(calls()).toBe(1);
});

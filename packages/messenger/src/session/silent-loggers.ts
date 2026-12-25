import loglevel from 'loglevel';
import type { Logger } from 'matrix-js-sdk/lib/logger.js';

const nothing = (): void => undefined;

/** For `createClient`. The SDK writes user, device and room IDs into its log (D-09). */
export const silentLogger: Logger = {
  trace: nothing,
  debug: nothing,
  info: nothing,
  warn: nothing,
  error: nothing,
  getChild: () => silentLogger,
};

/**
 * Many parts of the SDK ignore the client's logger and use a global one, or a child of it made when
 * the module was loaded. New children take over the parent's method factory, but not its level, so
 * the factory is what must be replaced.
 */
export function silenceGlobalLoggers(): void {
  for (const logger of Object.values(loglevel.getLoggers())) {
    logger.methodFactory = () => nothing;
    logger.rebuild();
  }
}

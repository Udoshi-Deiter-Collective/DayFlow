import { randomBytes } from 'node:crypto';
import type { MatrixDevice } from './store.js';

const randomHex = (): string => randomBytes(16).toString('hex');

/**
 * Random, so a Matrix ID says nothing about the account behind it. The leading `u` keeps the
 * localpart from ever being all digits.
 */
export function newMatrixIdentifiers(): MatrixDevice {
  return { localpart: `u${randomHex()}`, matrixDeviceId: randomHex() };
}

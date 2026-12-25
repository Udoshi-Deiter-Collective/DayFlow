import { preloadRustCrypto } from 'matrix-js-sdk';
import type { MessengerOptions, OpenResult } from './contract.js';

/**
 * Without Web Locks two tabs could write to one encryption store, so there is no degraded mode
 * (D-07).
 */
const isSupported = (): boolean =>
  globalThis.navigator?.locks !== undefined &&
  globalThis.indexedDB !== undefined &&
  globalThis.WebAssembly !== undefined;

export async function createMessengerClient(_options: MessengerOptions): Promise<OpenResult> {
  if (!isSupported()) return { kind: 'unsupported' };
  await preloadRustCrypto().catch(() => undefined);
  return { kind: 'unavailable' };
}

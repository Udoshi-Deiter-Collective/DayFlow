import type { MessengerStart } from './devicesPlace';
import { createObservable } from './observable';

/**
 * A place that the messages page opens next, asked for from outside it: O1's "Make a new recovery
 * key". The page takes it once, and forgets it when it closes.
 */
export const placeRequest = createObservable<MessengerStart | null>(null);

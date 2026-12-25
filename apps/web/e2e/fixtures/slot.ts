import { readTestSlot, slotPort } from '../../../../scripts/test-slot.mjs';

/**
 * Where the pages of a browser run are. `DAYFLOW_TEST_SLOT` shifts the ports, so that several runs
 * can share one machine; without it these are the ports that `apps/web` names itself.
 */
export const TEST_SLOT = readTestSlot(process.env);
export const WEB_PORT = slotPort(TEST_SLOT, 4173);
export const STATES_PORT = slotPort(TEST_SLOT, 4174);
/** The built app. */
export const WEB_URL = `http://127.0.0.1:${WEB_PORT}`;
/** The same server by name: browsers refuse passkeys on a bare IP address. */
export const WEB_NAMED_URL = `http://localhost:${WEB_PORT}`;
/** The messenger's screens with prepared data (`e2e/messenger-states`). */
export const STATES_URL = `http://127.0.0.1:${STATES_PORT}`;

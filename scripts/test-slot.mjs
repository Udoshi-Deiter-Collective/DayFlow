/**
 * scripts/test-slot.mjs — lets several test runs share one machine.
 *
 *   DAYFLOW_TEST_SLOT=3 pnpm test:messenger:integration <files>
 *
 * The slot, a whole number from 0 to 5, shifts every host port and marks every container, Compose
 * project and folder that a run takes. Without the variable it is slot 0, which is what the runs
 * were before there were slots. Used by test-messenger-integration.mjs, test-relay-database.mjs and
 * playwright.config.ts.
 */

const VARIABLE = 'DAYFLOW_TEST_SLOT';
/** Far enough apart that no port of one slot is a port of another (test-slot.test.mjs). */
export const PORT_STEP = 100;

/** Throws for anything but a slot: a mistyped value must never end up in another run's slot. */
export function readTestSlot(env = process.env) {
  const value = env[VARIABLE];
  if (value === undefined) return 0;
  if (!/^[0-5]$/.test(value)) {
    throw new Error(`${VARIABLE} must be a whole number from 0 to 5, not "${value}"`);
  }
  return Number(value);
}

/** For a script: the message alone, without a stack. */
export function testSlotOrExit(env = process.env) {
  try {
    return readTestSlot(env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    return process.exit(1);
  }
}

export const slotPort = (slot, port) => port + slot * PORT_STEP;

/** Of a container, a Compose project or a folder. */
export const slotName = (slot, name) => (slot === 0 ? name : `${name}-s${slot}`);

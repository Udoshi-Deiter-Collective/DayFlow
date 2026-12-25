/** node --test scripts/test-slot.test.mjs */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PORT_STEP, readTestSlot, slotName, slotPort } from './test-slot.mjs';

/** Every host port that a test run takes, as slot 0 uses it. */
const BASE_PORTS = [
  4173, 4174, 28008, 28025, 28080, 28081, 28082, 28173, 28432, 28460, 28461, 28787,
];
const SLOTS = [0, 1, 2, 3, 4, 5];

test('no variable means slot 0', () => {
  assert.equal(readTestSlot({}), 0);
});

test('reads every slot from 0 to 5', () => {
  for (const slot of SLOTS) assert.equal(readTestSlot({ DAYFLOW_TEST_SLOT: String(slot) }), slot);
});

test('refuses everything else, and says what is allowed', () => {
  for (const value of ['', ' ', '6', '-1', '1.5', '01', '1 ', 'one', '0x1', '10', 'NaN']) {
    assert.throws(
      () => readTestSlot({ DAYFLOW_TEST_SLOT: value }),
      (error) => error.message.includes('DAYFLOW_TEST_SLOT') && error.message.includes('0 to 5'),
      `"${value}" must be refused`,
    );
  }
});

test('slot 0 keeps every port and name as it was', () => {
  for (const port of BASE_PORTS) assert.equal(slotPort(0, port), port);
  assert.equal(slotName(0, 'dayflow-messenger-test'), 'dayflow-messenger-test');
});

test('another slot shifts ports by a fixed step and marks names', () => {
  assert.equal(slotPort(4, 28432), 28432 + 4 * PORT_STEP);
  assert.equal(slotName(4, 'dayflow-messenger-test'), 'dayflow-messenger-test-s4');
});

test('no two slots share a port', () => {
  const taken = SLOTS.flatMap((slot) => BASE_PORTS.map((port) => slotPort(slot, port)));
  assert.equal(new Set(taken).size, taken.length);
});

test('every port stays below the range that the system hands out by itself', () => {
  for (const port of BASE_PORTS) assert.ok(slotPort(5, port) < 32768);
});

test('no name of one slot is the start of a name of another', () => {
  const names = SLOTS.map((slot) => slotName(slot, 'dayflow-messenger-test'));
  assert.equal(new Set(names).size, names.length);
  for (const slot of SLOTS.slice(1)) assert.match(slotName(slot, 'x'), /^x-s[1-5]$/);
});

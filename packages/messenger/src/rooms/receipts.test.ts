import { type MatrixClient, MatrixEvent, type Room } from 'matrix-js-sdk';
import { describe, expect, it } from 'vitest';
import { createReceipts } from './receipts.js';

const [ANN, BEN] = ['@ann:t', '@ben:t'];

function setUp(isSynced: boolean, setting?: boolean) {
  const sent: string[] = [];
  const matrix = {
    ...{ getSafeUserId: () => ANN, on: () => undefined, isInitialSyncComplete: () => isSynced },
    getAccountData: () =>
      setting === undefined ? undefined : new MatrixEvent({ content: { read_marks: setting } }),
    sendReceipt: async (_event: MatrixEvent, type: string) => void sent.push(type),
  };
  // The first sync tells what the setting is.
  matrix.on = ((_name: string, listener: () => void) => {
    if (listener.length === 0) listener();
  }) as never;
  const asked: (boolean | undefined)[] = [];
  const room = {
    getJoinedMembers: () => [{ userId: ANN }, { userId: BEN }],
    getEventReadUpTo: (_userId: string, ignoreSynthesized?: boolean) => {
      asked.push(ignoreSynthesized);
      return '$2';
    },
  } as unknown as Room;
  const receipts = createReceipts(matrix as unknown as MatrixClient, () => undefined);
  return { receipts, sent, room, asked };
}
const event = new MatrixEvent({ event_id: '$2', room_id: '!r' });
const positions = new Map([['$2', 7]]);

describe('read marks', () => {
  it.each([
    [false, undefined, 'm.read.private'],
    [true, undefined, 'm.read'],
    [true, true, 'm.read'],
    [true, false, 'm.read.private'],
  ])('synced %s, setting %s: %s, and once only', async (isSynced, setting, type) => {
    const { receipts, sent } = setUp(isSynced, setting);
    await receipts.mark(event);
    await receipts.mark(event);
    expect(sent).toEqual([type]);
  });

  it('work both ways, and never guess from a message that someone has read', () => {
    const on = setUp(true);
    expect(on.receipts.readsOf(on.room, positions)).toEqual([{ userId: BEN, position: 7 }]);
    expect(on.asked).toEqual([true]);
    const off = setUp(true, false);
    expect(off.receipts.readsOf(off.room, positions)).toEqual([]);
  });
});

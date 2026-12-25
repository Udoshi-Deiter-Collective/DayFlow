import { ClientEvent, type MatrixClient, type MatrixEvent, type Room } from 'matrix-js-sdk';
import { ReceiptType } from 'matrix-js-sdk/lib/@types/read_receipts.js';
import type { Readable } from '../contract.js';
import { createObservable } from '../observable.js';

/** Account data of this person: the server can read it, so it holds one boolean and nothing else. */
const SETTINGS = 'my.dayflow.messenger_settings';
const READ_MARKS = 'read_marks';

export interface Receipts {
  /** On unless it was turned off (D-04). */
  readonly readMarks: Readable<boolean>;
  setReadMarks(on: boolean): Promise<void>;
  /** Public only if read marks are certainly on. */
  mark(event: MatrixEvent): Promise<void>;
  /** How far the others have read, by the position of the event. Empty while read marks are off. */
  readsOf(
    room: Room,
    positionOf: ReadonlyMap<string, number>,
  ): readonly { readonly userId: string; readonly position: number }[];
  /** The last thing that I have read or written, or -1. */
  myPosition(room: Room, positionOf: ReadonlyMap<string, number>): number;
}

export function createReceipts(matrix: MatrixClient, onChange: () => void): Receipts {
  const me = matrix.getSafeUserId();
  const readMarks = createObservable(true);
  const marked = new Map<string, string>();
  type DataType = Parameters<MatrixClient['getAccountData']>[0];
  const type = SETTINGS as DataType;

  const update = (): void => {
    readMarks.set(matrix.getAccountData(type)?.getContent<object>()[READ_MARKS as never] !== false);
  };
  matrix.on(ClientEvent.AccountData, (event) => {
    if (event.getType() !== SETTINGS) return;
    update();
    onChange();
  });
  matrix.on(ClientEvent.Sync, update);

  return {
    readMarks,
    setReadMarks: async (on) => {
      const write = matrix.setAccountData as (type: string, content: object) => Promise<unknown>;
      await write.call(matrix, SETTINGS, { [READ_MARKS]: on });
    },
    mark: async (event) => {
      const isPublic = matrix.isInitialSyncComplete() && readMarks.getSnapshot();
      const receipt = isPublic ? ReceiptType.Read : ReceiptType.ReadPrivate;
      const [roomId, mark] = [event.getRoomId() ?? '', `${receipt} ${event.getId()}`];
      if (marked.get(roomId) === mark) return;
      await matrix.sendReceipt(event, receipt, {}, true);
      marked.set(roomId, mark);
    },
    readsOf: (room, positionOf) => {
      if (!readMarks.getSnapshot()) return [];
      return room.getJoinedMembers().flatMap(({ userId }) => {
        if (userId === me) return [];
        // The SDK takes a message as a sign that its sender read all before. Whoever hides their
        // read marks would be shown nevertheless.
        const position = positionOf.get(room.getEventReadUpTo(userId, true) ?? '');
        return position === undefined ? [] : [{ userId, position }];
      });
    },
    myPosition: (room, positionOf) => positionOf.get(room.getEventReadUpTo(me) ?? '') ?? -1,
  };
}

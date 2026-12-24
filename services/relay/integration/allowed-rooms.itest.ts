import { describe, expect, it } from 'vitest';
import { type Member, questionsIn, synapseLog, useRealRelay } from './real-relay.js';
import { createRoom } from './rooms.js';
import { type Answer, createRoomBody } from './support.js';

/**
 * In Phase 1, one live run got a 403 for a room that was allowed, and the cause was never found. So
 * the allowed case runs many times here, and keep-logs.ts saves the logs if it is refused.
 */

const relay = useRealRelay();

const PEOPLE = 40;
const ROOMS_EACH = 9; // Synapse allows 10 in a row

/** Every answer that was not a new room, as status and code. */
const failed: string[] = [];
const check = ({ status, json }: Answer): void => {
  if (status !== 200) failed.push(`${new Date().toISOString()} ${status} ${json['errcode']}`);
};
describe('a room that is allowed', () => {
  it('is never refused, one after another and several at once', async () => {
    const pairs: (readonly [Member, Member])[] = [];
    for (let i = 0; i < PEOPLE; i += 2) {
      const pair = [await relay.newMember(), await relay.newMember()] as const;
      await relay.connect(...pair);
      pairs.push(pair);
    }
    const roomsOf = async (by: Member, invitee: Member | null): Promise<void> => {
      if (invitee) {
        check(await createRoom(by, createRoomBody('direct', [invitee.userId])));
      }
      for (let i = invitee ? 1 : 0; i < ROOMS_EACH; i += 1) check(await createRoom(by));
    };
    const half = pairs.length / 2;
    for (const [one, other] of pairs.slice(0, half)) {
      await roomsOf(one, other);
      await roomsOf(other, null);
    }
    await Promise.all(
      pairs.slice(half).map(async ([one, other]) => {
        await Promise.all([roomsOf(one, other), roomsOf(other, null)]);
      }),
    );
    expect(failed).toEqual([]);
    expect(questionsIn(await relay.log())).toBeGreaterThan(PEOPLE * ROOMS_EACH);
    expect(await synapseLog()).not.toContain('Policy check failed');
  }, 300_000);

  it('works right after the relay has started again', async () => {
    for (let i = 0; i < 5; i += 1) {
      const ann = await relay.newMember();
      check(await createRoom(ann)); // leaves a connection open that the restart then ends
      await relay.stop();
      await relay.start();
      check(await createRoom(ann));
    }
    expect(failed).toEqual([]);
  }, 300_000);
});

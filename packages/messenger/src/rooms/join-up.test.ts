import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ReadContent, SentContent } from './content.js';
import { joinUp, type Received, trailOf } from './join-up.js';

const [ANN, BEN, CEM] = ['@ann:t', '@ben:t', '@cem:t'];
let ids = 0;
const nextId = (): string => (++ids).toString(16).padStart(32, '0');

const at = (
  position: number,
  senderId: string,
  content: SentContent | Exclude<Received['content'], ReadContent>,
  over: Partial<Received> = {},
): Received => ({
  ...{ eventId: `$${position}`, senderId, at: position * 10, position, delivery: 'sent' },
  content: content.kind === 'removed' ? content : ({ id: nextId(), ...content } as never),
  ...over,
});
const text = (position: number, senderId: string, words: string, replyTo?: string): Received =>
  at(position, senderId, {
    ...{ kind: 'text', text: words },
    ...(replyTo === undefined ? {} : { replyTo }),
  });
const edit = (position: number, senderId: string, target: string, words: string): Received =>
  at(position, senderId, { kind: 'edit', target, text: words });
const heart = (position: number, senderId: string, target: string): Received =>
  at(position, senderId, { kind: 'reaction', target, reaction: 'heart' });
const REMOVED = { kind: 'removed' } as const;
const join = (received: readonly Received[]) => joinUp(received, { me: ANN }).items;

describe('joining up', () => {
  it('takes the last edit of the author, and nobody else’s', () => {
    const items = join([
      text(1, ANN, 'one'),
      edit(2, ANN, '$1', 'two'),
      edit(3, ANN, '$1', 'three'),
      edit(4, BEN, '$1', 'forged'),
    ]);
    expect(items).toMatchObject([
      { eventId: '$1', body: { kind: 'text', text: 'three' }, isEdited: true },
    ]);
    expect(join([text(1, BEN, 'one'), edit(2, ANN, '$1', 'x')])[0]?.isEdited).toBe(false);
  });

  it('shows a deleted message only if its author announced it, and no edit brings it back', () => {
    const removed = at(1, BEN, REMOVED);
    const deletion = (from: string) => at(3, from, { kind: 'deletion', target: '$1' });
    const late = edit(4, BEN, '$1', 'late');
    expect(join([removed, late])).toEqual([]);
    expect(join([removed, deletion(CEM)])).toEqual([]);
    expect(join([removed, deletion(BEN), late, heart(5, CEM, '$1')])).toMatchObject([
      { body: { kind: 'deleted' }, isEdited: false, reactions: [], senderId: BEN },
    ]);
    // Announced, but the server still has it.
    expect(join([text(1, BEN, 'here'), deletion(BEN)])[0]?.body.kind).toBe('text');
  });

  it('counts one reaction for each person and kind, and none without its message', () => {
    const items = join([
      text(1, ANN, 'x'),
      heart(2, BEN, '$1'),
      heart(3, BEN, '$1'),
      heart(4, CEM, '$1'),
      heart(5, CEM, '$none'),
      at(6, ANN, { kind: 'reaction', target: '$1', reaction: 'thumbs_up' }),
    ]);
    expect(items).toHaveLength(1);
    expect(items[0]?.reactions).toEqual([
      { reaction: 'thumbs_up', userIds: [ANN] },
      { reaction: 'heart', userIds: [BEN, CEM] },
    ]);
  });

  it('quotes a message as it stands now', () => {
    const quote = (received: readonly Received[]) => join(received).at(-1)?.replyTo;
    const reply = text(9, BEN, 'yes', '$1');
    const base = { eventId: '$1', senderId: ANN };
    expect(quote([text(1, ANN, 'a'), edit(2, ANN, '$1', 'b'), reply])).toEqual({
      ...{ ...base, text: 'b' },
    });
    expect(quote([at(1, ANN, REMOVED), reply])).toEqual({ ...base, text: null });
    expect(quote([reply])).toEqual({ ...base, senderId: null, text: null });
  });

  it('shows a message that arrived twice once, but not if another person copied its ID', () => {
    const first = text(1, ANN, 'x');
    const again = { ...first, eventId: '$2', position: 2 };
    const copied = { ...first, eventId: '$3', position: 3, senderId: BEN };
    expect(join([first, again, copied]).map((i) => i.eventId)).toEqual(['$1', '$3']);
    // What hangs on the copy hangs on the message.
    expect(join([first, again, heart(4, BEN, '$2')])[0]?.reactions).toHaveLength(1);
  });

  it('shows the state of my message, or of my last edit, and who has read it', () => {
    const waiting = { eventId: null, position: Infinity, delivery: 'waiting' } as const;
    const received = [
      text(1, ANN, 'x'),
      text(2, ANN, 'y'),
      at(9, ANN, { kind: 'edit', target: '$1', text: 'z' }, waiting),
    ];
    const reads = [{ userId: BEN, position: 1 }];
    const { items } = joinUp(received, { me: ANN, reads });
    expect(items).toMatchObject([
      { body: { text: 'z' }, delivery: 'waiting', readBy: [BEN] },
      { body: { text: 'y' }, delivery: 'sent', readBy: [] },
    ]);
  });

  it('takes the newest group name, and no time from the future', () => {
    const name = (position: number, from: string, words: string, setAt: number) =>
      at(position, from, { kind: 'group_name', name: words, setAt });
    const joined = joinUp(
      [name(1, ANN, 'A', 10), name(2, BEN, 'A', 10), name(3, BEN, 'B', 9e9), name(4, ANN, 'C', 40)],
      { me: ANN },
    );
    expect(joined.name).toEqual({ name: 'C', setAt: 40 });
    expect(joined.items.map((i) => i.body)).toEqual([
      { kind: 'renamed', name: 'B' },
      { kind: 'renamed', name: 'C' },
    ]);
  });

  it('shows the same name and the same line for two names of the same moment', () => {
    const name = (position: number, from: string, words: string, setAt: number) =>
      at(position, from, { kind: 'group_name', name: words, setAt });
    const events = [name(1, ANN, 'A', 10), name(2, BEN, 'B', 20), name(3, ANN, 'C', 20)];
    for (const order of [events, [...events].reverse()]) {
      const joined = joinUp(order, { me: ANN });
      expect(joined.name?.name).toBe('C');
      expect(joined.items.map((i) => i.body).at(-1)).toEqual({ kind: 'renamed', name: 'C' });
    }
  });

  it('does not depend on the order in which events arrive', () => {
    const target = fc.constantFrom('$0', '$1', '$2', '$3');
    const kind = fc.oneof(
      fc.record({ kind: fc.constant('text' as const), text: fc.string(), replyTo: target }),
      fc.record({ kind: fc.constant('edit' as const), text: fc.string(), target }),
      fc.record({
        ...{ kind: fc.constant('reaction' as const), target },
        reaction: fc.constantFrom('heart' as const, 'sad' as const),
      }),
      fc.record({ kind: fc.constant('deletion' as const), target }),
      fc.constant(REMOVED),
    );
    const events = fc
      .array(fc.tuple(fc.constantFrom(ANN, BEN), kind), { maxLength: 12 })
      .map((all) => all.map(([from, content], i) => at(i, from, content)))
      .chain((all) =>
        fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length })),
      );
    fc.assert(
      fc.property(events, ([inOrder, shuffled]) => {
        expect(join(shuffled)).toEqual(join(inOrder));
      }),
    );
  });
});

describe('what hangs on a message', () => {
  it('names copies, edits and reactions of mine that are left', () => {
    const first = text(1, ANN, 'x');
    const received = [
      first,
      { ...first, eventId: '$2', position: 2 },
      edit(3, ANN, '$2', 'y'),
      at(4, ANN, REMOVED),
      heart(5, ANN, '$1'),
      heart(6, BEN, '$1'),
      edit(7, BEN, '$1', 'forged'),
    ];
    expect(trailOf(received, ANN, '$1')).toEqual({
      ...{ rest: ['$2', '$3'], isMine: true, isRemoved: false, isAnnounced: false },
      reactions: [{ reaction: 'heart', eventId: '$5' }],
    });
    expect(trailOf(received, ANN, '$none')).toBeNull();
  });
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MESSAGE_TYPE,
  newMessageId,
  REACTIONS,
  readContent,
  type SentContent,
  writeContent,
} from './content.js';

const ID = '0123456789abcdef0123456789abcdef';
const T = '$target';
const samples: readonly SentContent[] = [
  { kind: 'text', text: 'Hello' },
  { kind: 'text', text: 'Yes', replyTo: T },
  { kind: 'edit', target: T, text: 'At nine' },
  { kind: 'reaction', target: T, reaction: 'heart' },
  { kind: 'deletion', target: T },
  { kind: 'group_name', name: 'Hiking', setAt: 5 },
];
const read = (content: unknown) => readContent(MESSAGE_TYPE, content);

describe('the content of a message', () => {
  it.each(samples)('$kind is read as it was written, and hides its relation', (content) => {
    const wire = writeContent(ID, content);
    expect(read(JSON.parse(JSON.stringify(wire)))).toEqual({ ...content, id: ID });
    // The SDK would copy the first into the readable part. The second names people there.
    expect(wire).not.toHaveProperty(['m.relates_to']);
    expect(wire).not.toHaveProperty(['m.mentions']);
  });

  it('gets an ID that is accepted', () => {
    expect(read(writeContent(newMessageId(), { kind: 'text', text: 'x' })).id).not.toBeNull();
  });

  it('reads a text without an ID', () => {
    expect(read({ msgtype: 'm.text', body: 'x' })).toEqual({ kind: 'text', id: null, text: 'x' });
  });

  it.each([
    [{ msgtype: 'm.image', body: 'x' }, 'unsupported'],
    [{ msgtype: 'm.text', body: 5 }, 'unsupported'],
    [{ msgtype: 'm.text', body: 'x', 'm.relates_to': {} }, 'unsupported'],
    [{ msgtype: 'm.text', body: 'x', 'my.dayflow.relation': null }, 'unsupported'],
    [
      { msgtype: 'm.text', body: 'x', 'my.dayflow.relation': { kind: 'reply', event_id: 'x' } },
      'unsupported',
    ],
    [
      {
        msgtype: 'my.dayflow.reaction',
        'my.dayflow.relation': { kind: 'reaction', event_id: T, reaction: 'a text' },
      },
      'nothing',
    ],
    [{ msgtype: 'my.dayflow.group_name', name: ' ', set_at: 1 }, 'nothing'],
    [{ msgtype: 'my.dayflow.group_name', name: 'x', set_at: '1' }, 'nothing'],
    [null, 'unsupported'],
  ])('%j: %s', (content, kind) => {
    expect(read(content).kind).toBe(kind);
  });

  it('never throws', () => {
    const relation = fc.record(
      {
        kind: fc.oneof(fc.constantFrom('reply', 'edit', 'reaction', 'deletion'), fc.anything()),
        event_id: fc.oneof(fc.constant(T), fc.anything()),
        reaction: fc.oneof(fc.constantFrom(...REACTIONS), fc.anything()),
      },
      { requiredKeys: [] },
    );
    const content = fc.record(
      {
        msgtype: fc.oneof(
          fc.constantFrom('m.text', 'my.dayflow.reaction', 'my.dayflow.group_name'),
          fc.anything(),
        ),
        body: fc.anything(),
        'my.dayflow.relation': fc.oneof(relation, fc.anything()),
        name: fc.anything(),
        set_at: fc.anything(),
      },
      { requiredKeys: [] },
    );
    fc.assert(fc.property(fc.oneof(content, fc.anything()), (c) => void read(c)));
  });
});

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { SentFile } from '../chat/files.js';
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
const FILE: SentFile = {
  ...{ kind: 'file', name: 'photo.jpg', text: 'Look', size: 1_024, type: 'image/jpeg' },
  source: {
    url: 'mxc://dayflow.test/AbCdEf123',
    key: 'A'.repeat(43),
    iv: 'B'.repeat(22),
    sha256: 'C'.repeat(43),
  },
};
const samples: readonly SentContent[] = [
  { kind: 'text', text: 'Hello' },
  { kind: 'text', text: 'Yes', replyTo: T },
  { kind: 'edit', target: T, text: 'At nine' },
  { kind: 'reaction', target: T, reaction: 'heart' },
  { kind: 'deletion', target: T },
  { kind: 'group_name', name: 'Hiking', setAt: 5 },
  FILE,
  { ...FILE, text: '', type: 'application/octet-stream', replyTo: T },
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

  describe('a file', () => {
    const wire = () =>
      JSON.parse(JSON.stringify(writeContent(ID, FILE))) as Record<string, unknown>;
    const file = (over: object) => ({
      ...wire(),
      file: { ...(wire()['file'] as object), ...over },
    });

    it('holds name, type, size and key only inside the message', () => {
      expect(wire()).toMatchObject({
        ...{ msgtype: 'm.file', body: 'Look', filename: 'photo.jpg' },
        info: { mimetype: 'image/jpeg', size: 1_024 },
        file: { v: 'v2', key: { kty: 'oct', alg: 'A256CTR', k: FILE.source.key } },
      });
    });

    it.each([
      ['a path in the name', { ...wire(), filename: '../../photo\u202Egpj.exe' }, 'photogpj.exe'],
      ['no name', { ...wire(), filename: '' }, 'file'],
    ])('with %s gets a safe one', (_case, content, name) => {
      expect(read(content)).toMatchObject({ kind: 'file', name });
    });

    it('with a type we never show only downloads', () => {
      for (const mimetype of ['image/svg+xml', 'text/html', 'application/pdf', 5, undefined]) {
        const content = { ...wire(), info: { size: 1, mimetype } };
        expect(read(content)).toMatchObject({ type: 'application/octet-stream' });
      }
    });

    it.each([
      ['another server', file({ url: 'https://elsewhere.test/x' })],
      ['a path in the address', file({ url: 'mxc://dayflow.test/../admin' })],
      ['a short key', file({ key: { kty: 'oct', alg: 'A256CTR', k: 'AAAA' } })],
      ['another cipher', file({ key: { kty: 'oct', alg: 'A128CBC', k: 'A'.repeat(43) } })],
      ['no hash', file({ hashes: {} })],
      ['an old version', file({ v: 'v1' })],
      ['no size', { ...wire(), info: {} }],
      ['a size over 100 MB', { ...wire(), info: { size: 104_857_601 } }],
      ['a negative size', { ...wire(), info: { size: -1 } }],
      ['no key at all', { ...wire(), file: null }],
      ['a readable relation', { ...wire(), 'm.relates_to': {} }],
      [
        'a relation that is no reply',
        { ...wire(), 'my.dayflow.relation': { kind: 'edit', event_id: T } },
      ],
    ])('with %s is not shown', (_case, content) => {
      expect(read(content).kind).toBe('unsupported');
    });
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
          fc.constantFrom('m.text', 'm.file', 'my.dayflow.reaction', 'my.dayflow.group_name'),
          fc.anything(),
        ),
        body: fc.anything(),
        'my.dayflow.relation': fc.oneof(relation, fc.anything()),
        name: fc.anything(),
        set_at: fc.anything(),
        filename: fc.anything(),
        info: fc.anything(),
        file: fc.oneof(
          fc.record({ v: fc.anything(), url: fc.anything(), key: fc.anything() }),
          fc.anything(),
        ),
      },
      { requiredKeys: [] },
    );
    fc.assert(fc.property(fc.oneof(content, fc.anything()), (c) => void read(c)));
  });
});

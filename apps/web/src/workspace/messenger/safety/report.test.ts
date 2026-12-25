import type { TimelineItem } from '@dayflow/messenger';
import fc from 'fast-check';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  CATEGORIES,
  cutText,
  keepSeen,
  type ReportCategory,
  type ReportDraft,
  readPreview,
  reportable,
  writeReport,
} from './report';

/** The relay's own check. Loaded by its address, because the app's types end at the app. */
const RELAY = '../../../../../../services/relay/src/messenger/reports.ts';
let readReport: (raw: Uint8Array, serverName: string) => ReportDraft | null;
beforeAll(async () => {
  const url = new URL(RELAY, import.meta.url).pathname;
  ({ readReport } = (await import(/* @vite-ignore */ url)) as { readReport: typeof readReport });
});

/** Of Node, which the app's types leave out. */
const { Buffer } = globalThis as unknown as {
  readonly Buffer: { from(bytes: Uint8Array): Uint8Array };
};
const USER = (n: number) => `@u${String(n).padStart(32, '0')}:example.test`;
const EVENT = (n: number) => `$${String(n).padStart(43, 'a')}`;
const nameOf = (userId: string) => `Name of ${userId}`;

const text = fc.oneof(
  fc.string({ unit: 'binary' }),
  // Halves of characters too.
  fc.array(fc.integer({ min: 0, max: 0xffff })).map((codes) => String.fromCharCode(...codes)),
  fc.constantFrom('', '👩‍👩‍👧\n"\\\u2028', '__proto__', '\u0000', 'x'.repeat(8192)),
  fc.integer({ min: 8180, max: 8200 }).map((n) => `${'x'.repeat(n)}😀😀😀`),
);
const draft: fc.Arbitrary<ReportDraft> = fc.record({
  reportedUserId: fc.integer({ min: 0, max: 5 }).map(USER),
  category: fc.constantFrom(...(Object.keys(CATEGORIES) as ReportCategory[])),
  reason: text.map((t) => `x${t}`),
  messages: fc
    .array(
      fc.record({
        senderId: fc.integer({ min: 0, max: 5 }).map(USER),
        sentAt: fc.integer({ min: 0, max: Date.UTC(2100, 0) }),
        text,
      }),
      { minLength: 1, maxLength: 50 },
    )
    .map((all) => all.map((message, n) => ({ ...message, eventId: EVENT(n) }))),
});

describe('a report', () => {
  it('is accepted by the relay, and the preview shows all of it and nothing else', () => {
    fc.assert(
      fc.property(draft, (d) => {
        const written = writeReport(d);
        if (!('bytes' in written)) throw new Error(written.problem);
        const sent = readReport(Buffer.from(written.bytes), 'example.test');
        if (sent === null) throw new Error('refused by the relay');
        // Only the user IDs become names, and the category its sentence. The event IDs stay as keys.
        const { reportedUserId, category, reason, messages } = sent;
        expect(readPreview(written.bytes, nameOf)).toEqual({
          about: nameOf(reportedUserId),
          topic: CATEGORIES[category ?? 'other'],
          reason,
          messages: messages.map((m) => ({
            ...{ id: m.eventId, sender: nameOf(m.senderId), sentAt: m.sentAt, text: m.text },
            isShortened: 'isShortened' in m,
          })),
        });
        d.messages.forEach((m, n) => {
          const shown = messages[n]?.text ?? '';
          expect(m.text.startsWith(shown)).toBe(true);
          expect('isShortened' in (messages[n] ?? {})).toBe(shown !== m.text);
        });
      }),
      { numRuns: 200 },
    );
  });

  const one = { eventId: EVENT(1), senderId: USER(1), sentAt: 0, text: 'x' };
  const good: ReportDraft = {
    ...{ reportedUserId: USER(1), category: 'threat', reason: 'why' },
    messages: [one],
  };
  it.each([
    ['no_topic', { category: null }],
    ['no_reason', { reason: ' \n' }],
    ['no_messages', { messages: [] }],
    [
      'too_many',
      { messages: Array.from({ length: 51 }, (_, n) => ({ ...one, eventId: EVENT(n) })) },
    ],
  ] as const)('says what is missing: %s', (problem, over) => {
    expect(writeReport({ ...good, ...over })).toEqual({ problem });
  });

  it('cuts at a whole character', () => {
    expect(cutText('ab😀', 3)).toBe('ab');
    expect(cutText('ab😀', 4)).toBe('ab😀');
  });
});

describe('which messages can be chosen', () => {
  const item = (n: number, over: Partial<TimelineItem> = {}): TimelineItem => ({
    ...{ key: `k${n}`, eventId: EVENT(n), senderId: USER(1), isMine: false, sentAt: n },
    ...{ body: { kind: 'text', text: `t${n}` }, delivery: null, replyTo: null, isEdited: false },
    ...{ readBy: [], reactions: [], ...over },
  });

  it('leaves out what is not sent, deleted or unreadable', () => {
    const items = [
      item(1),
      item(2, { body: { kind: 'deleted' } }),
      item(3, { body: { kind: 'unreadable' } }),
      item(4, { eventId: null, isMine: true, delivery: 'waiting' }),
      item(5, { isMine: true, delivery: 'not_sent' }),
      item(6, { isMine: true, delivery: 'sent' }),
    ];
    expect(reportable(items).map((m) => m.text)).toEqual(['t1', 't6']);
  });

  it('names a file, and holds neither the file nor anything that opens it', () => {
    const file = { kind: 'file', size: 9, shows: 'picture', mayRun: false, until: 0 } as const;
    const items = [
      item(1, { body: { ...file, name: 'photo.jpg', text: '' } }),
      item(2, { body: { ...file, name: 'plan.pdf', text: 'Read this' } }),
    ];
    const messages = reportable(items);
    expect(messages.map((m) => m.text)).toEqual([
      'File: photo.jpg. The file itself isn’t sent.',
      'File: plan.pdf. The file itself isn’t sent.\nRead this',
    ]);
    const written = writeReport({
      ...{ reportedUserId: USER(1), category: 'spam', reason: 'x', messages },
    });
    if (!('bytes' in written)) throw new Error('not written');
    // The preview is read from the bytes, and the relay takes them.
    expect(readPreview(written.bytes, nameOf).messages.map((m) => m.text)).toEqual(
      messages.map((m) => m.text),
    );
    expect(readReport(Buffer.from(written.bytes), 'example.test')).not.toBeNull();
    const sent = new TextDecoder().decode(written.bytes);
    expect(sent).not.toMatch(/mxc:|"key"|"url"|sha256/);
  });

  it('keeps what was seen when it is deleted or changed meanwhile', () => {
    const seen = reportable([item(5), item(6)]);
    const later = [item(2), item(5, { body: { kind: 'deleted' } })];
    const changed = item(6, { body: { kind: 'text', text: 'harmless' } });
    const kept = keepSeen(seen, reportable([...later, changed]));
    expect(kept.map((m) => m.text)).toEqual(['t2', 't5', 't6']);
    expect(keepSeen(kept, seen)).toBe(kept);
  });
});

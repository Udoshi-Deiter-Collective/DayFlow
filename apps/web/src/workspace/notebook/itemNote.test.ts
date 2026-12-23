import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import type { ContentClient } from '../../content-host/content-client';
import { bodyText, bodyToJson } from '../../content-host/page-body';
import { isId } from '../../content-host/task-guards';
import type { HubCalendarEvent, HubEmailItem } from '../hub/hubApi';
import { type NoteSource, noteBody, noteId, noteStart } from './itemNote';
import { newPage } from './notebookModel';
import { openItemNote } from './openItemNote';

vi.mock('../ui/Toast', () => ({ showToast: vi.fn(), showUndoToast: vi.fn() }));

const event = (over: Partial<HubCalendarEvent> = {}): NoteSource => ({
  kind: 'event',
  event: {
    id: 'e1',
    title: 'Ward round',
    start: '2026-12-24T09:00:00',
    end: '2026-12-24T09:30:00',
    allDay: false,
    location: 'Room 4',
    description: 'PRIVATE AGENDA',
    url: 'https://calendar.example/e1',
    meetingUrl: 'https://meet.example/x',
    organizer: 'Ana Ruiz',
    attendees: [
      { name: 'ana ruiz', email: 'ana@example.org', status: 'accepted' },
      { name: '', email: 'bo@example.org', status: 'accepted' },
      { name: 'Me', email: 'me@example.org', status: 'accepted', self: true },
    ],
    source: 'google',
    ...over,
  },
});
const email = (over: Partial<HubEmailItem> = {}): NoteSource => ({
  kind: 'email',
  email: {
    id: 'm1',
    threadId: 't1',
    from: 'Cy <cy@example.org>',
    to: 'me@example.org',
    subject: 'Results',
    date: '2026-12-23T15:00:00',
    snippet: 'PRIVATE BODY',
    source: 'gmail',
    url: 'https://mail.example/t1',
    ...over,
  },
});
/** IMAP messages have no thread, and are numbered per folder. */
const unthreaded = (folder: string): NoteSource => {
  const { email: item } = email({ source: 'imap', accountId: 'a', folder }) as {
    email: HubEmailItem;
  };
  const { threadId: _, ...rest } = item;
  return { kind: 'email', email: rest };
};
const textOf = (source: NoteSource): string => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, noteBody(noteStart(source)));
  return bodyText(bodyToJson(doc));
};
const idOf = (source: NoteSource): Promise<string> => noteId(noteStart(source).key);

describe('what a note starts with', () => {
  it('copies time, place, people and link from an event, and nothing else', () => {
    expect(textOf(event())).toBe(
      [
        'When: Thursday, December 24, 2026, 9:00 AM to 9:30 AM',
        'Where: Room 4',
        'People: Ana Ruiz, bo@example.org',
        'Open the event',
        '',
      ].join('\n'),
    );
  });

  it('copies people, date and link from an email, never its text', () => {
    const text = textOf(email());
    expect(text).toContain('From: Cy <cy@example.org>');
    expect(text).toContain('Date: Wednesday, December 23, 2026, 3:00 PM');
    expect(text).not.toContain('PRIVATE');
  });

  it('names the days of an all-day event as people do', () => {
    const day = { allDay: true, start: '2026-12-24', end: '2026-12-25' };
    expect(textOf(event(day))).toContain('When: Thursday, December 24, 2026\n');
    expect(textOf(event({ ...day, end: '2026-12-26' }))).toContain(
      'When: Thursday, December 24, 2026 to Friday, December 25, 2026',
    );
  });

  it('drops links that are not web addresses, and empty lines', () => {
    const start = noteStart(event({ url: 'javascript:alert(1)', location: ' ' }));
    expect(start.link).toBeNull();
    expect(start.lines.map((l) => l.label)).toEqual(['When', 'People']);
  });
});

describe('one note per item', () => {
  it('gives an item one id, and different items different ids', async () => {
    const id = await idOf(event());
    expect(isId(id)).toBe(true);
    expect(await idOf(event({ title: 'Renamed', start: '2026-12-25T09:00:00' }))).toBe(id);
    const ids = await Promise.all(
      [
        event(),
        event({ id: 'e2' }),
        event({ source: 'ics' }),
        // A feed repeats one id for every occurrence.
        event({ source: 'ics', start: '2026-12-31T09:00:00' }),
        email(),
        email({ threadId: 't2' }),
        email({ source: 'imap', accountId: 'a' }),
        email({ source: 'imap', accountId: 'b' }),
        unthreaded('INBOX'),
        unthreaded('Sent'),
      ].map(idOf),
    );
    expect(new Set(ids).size).toBe(ids.length);
    expect(await idOf(email({ id: 'reply' }))).toBe(await idOf(email()));
  });

  const run = async (
    answer: (type: string, payload: { command?: { op: string } }) => unknown,
  ): Promise<{ ops: string[]; open: ReturnType<typeof vi.fn> }> => {
    const ops: string[] = [];
    const open = vi.fn();
    const request = async (type: string, payload: object): Promise<unknown> => {
      const { command } = payload as { command?: { op: string } };
      if (command !== undefined) ops.push(command.op);
      return answer(type, payload);
    };
    const client = { request } as unknown as ContentClient;
    await openItemNote('guest', event(), { client, open });
    return { ops, open };
  };

  it('starts, reopens or restores', async () => {
    const id = await idOf(event());
    const page = newPage({ title: 'Ward round' }, [], id, 1);
    const none = { before: [], after: [], created: [] };
    const answers = (pages: readonly object[]) => (type: string) =>
      type === 'pages-list' ? pages : none;
    const started = await run(answers([]));
    expect(started.ops).toEqual(['create']);
    expect(started.open).toHaveBeenCalledWith(id);
    expect((await run(answers([page]))).ops).toEqual([]);
    const restored = await run(answers([{ ...page, deletedAt: 5 }]));
    expect(restored.ops).toEqual(['untrash']);
    expect(restored.open).toHaveBeenCalledWith(id);
  });

  it('opens the note another click just made, and opens nothing when saving failed', async () => {
    const id = await idOf(event());
    let lists = 0;
    const raced = await run((type) => {
      if (type !== 'pages-list') throw new Error('duplicate page');
      lists += 1;
      return lists === 1 ? [] : [newPage({}, [], id, 1)];
    });
    expect(raced.open).toHaveBeenCalledWith(id);
    const failed = await run((type) => {
      if (type !== 'pages-list') throw new Error('no answer');
      return [];
    });
    expect(failed.open).not.toHaveBeenCalled();
  });
});

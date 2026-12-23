/** What a note about a calendar event or email starts with. Message bodies are never copied. */

import * as Y from 'yjs';
import { BODY_FIELD } from '../../content-host/page-body';
import type { HubCalendarEvent, HubEmailItem } from '../hub/hubApi';
import { parseEventBounds } from '../hub/hubStudioUtils';
import { toLinkUrl } from './editor/links';

export type NoteSource =
  | { readonly kind: 'event'; readonly event: HubCalendarEvent }
  | { readonly kind: 'email'; readonly email: HubEmailItem };

interface NoteLine {
  readonly label: string;
  readonly text: string;
}
export interface NoteStart {
  /** Identifies the item: the same event occurrence or email thread always gives the same key. */
  readonly key: readonly string[];
  readonly title: string;
  readonly lines: readonly NoteLine[];
  readonly link: { readonly text: string; readonly href: string } | null;
}

const DAY = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' } as const;
const TIME = { hour: 'numeric', minute: '2-digit' } as const;
const dayText = (d: Date): string => d.toLocaleDateString('en-US', DAY);
const timeText = (d: Date): string => d.toLocaleTimeString('en-US', TIME);

const whenText = (event: HubCalendarEvent): string => {
  const bounds = parseEventBounds(event);
  if (bounds === null) return '';
  const { startDate, endDate } = bounds;
  // An all-day event ends at the start of the day after its last one.
  const last = event.allDay ? new Date(Math.max(+startDate, +endDate - 1)) : endDate;
  const sameDay = last.toDateString() === startDate.toDateString();
  if (event.allDay) {
    return sameDay ? dayText(startDate) : `${dayText(startDate)} to ${dayText(last)}`;
  }
  const until = sameDay ? timeText(last) : `${dayText(last)}, ${timeText(last)}`;
  return `${dayText(startDate)}, ${timeText(startDate)} to ${until}`;
};

const distinct = (names: readonly (string | undefined)[]): string => {
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = raw?.trim() ?? '';
    if (name !== '' && !seen.has(name.toLowerCase())) seen.set(name.toLowerCase(), name);
  }
  return [...seen.values()].join(', ');
};

const linkTo = (text: string, url: string): NoteStart['link'] => {
  const href = toLinkUrl(url);
  return href === null ? null : { text, href };
};
const filled = (lines: readonly NoteLine[]): readonly NoteLine[] =>
  lines.filter((line) => line.text.trim() !== '');

export const noteStart = (source: NoteSource): NoteStart => {
  if (source.kind === 'event') {
    const { event } = source;
    const people = [
      event.organizer,
      ...(event.attendees ?? []).filter((a) => !a.self).map((a) => a.name || a.email),
    ];
    return {
      // Every occurrence of a repeating event in a calendar feed has the same id.
      key: ['event', event.source, event.id, event.source === 'ics' ? event.start : ''],
      title: event.title,
      lines: filled([
        { label: 'When', text: whenText(event) },
        { label: 'Where', text: event.location },
        { label: 'People', text: distinct(people) },
      ]),
      link: event.url
        ? linkTo('Open the event', event.url)
        : linkTo('Join the meeting', event.meetingUrl),
    };
  }
  const { email } = source;
  const sent = new Date(email.date);
  // IMAP numbers messages per folder, so the number alone could name two different emails.
  const message = email.messageIdHeader || `${email.folder ?? ''} ${email.id}`;
  return {
    key: ['email', email.source, email.accountId ?? '', email.threadId ?? `message ${message}`],
    title: email.subject,
    lines: filled([
      { label: 'From', text: email.from },
      { label: 'To', text: distinct([email.to, email.cc]) },
      { label: 'Date', text: Number.isNaN(+sent) ? '' : `${dayText(sent)}, ${timeText(sent)}` },
    ]),
    link: linkTo('Open the email', email.url),
  };
};

/** The page id for an item, so asking twice, even from two tabs, never makes two notes. */
export const noteId = async (key: readonly string[]): Promise<string> => {
  const bytes = new TextEncoder().encode(JSON.stringify(key));
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return `note-${[...hash.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
};

/** The first text as a page body, written the way the editor stores it. */
export const noteBody = ({ lines, link }: NoteStart): Uint8Array => {
  const paragraph = (...runs: readonly (readonly [string, object?])[]): Y.XmlElement => {
    const text = new Y.XmlText();
    let at = 0;
    for (const [words, marks] of runs) {
      text.insert(at, words, marks ?? {});
      at += words.length;
    }
    const element = new Y.XmlElement('paragraph');
    if (at > 0) element.insert(0, [text]);
    return element;
  };
  const doc = new Y.Doc();
  doc
    .getXmlFragment(BODY_FIELD)
    .push([
      ...lines.map(({ label, text }) => paragraph([`${label}: `, { bold: {} }], [text])),
      ...(link === null ? [] : [paragraph([link.text, { link: { href: link.href } }])]),
      paragraph(),
    ]);
  return Y.encodeStateAsUpdate(doc);
};

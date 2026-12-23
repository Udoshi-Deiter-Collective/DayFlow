import { describe, expect, it, vi } from 'vitest';
import type { HubCalendarEvent, HubEmailItem } from '../hub/hubApi';
import {
  buildMeetingPrepDossier,
  computeOverlappingEventIds,
  findCalendarConflicts,
} from './glanceMeetingPrep';

const SAMPLE_EVENTS: readonly HubCalendarEvent[] = [
  {
    id: 'ev-1',
    title: 'Design Review with Priya',
    start: '2026-12-23T15:00:00Z',
    end: '2026-12-23T16:00:00Z',
    allDay: false,
    location: 'Room 4B',
    url: 'https://calendar.google.com/event/1',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
    attendees: [{ email: 'priya@acme.com', name: 'Priya Patel', status: 'accepted' }],
    source: 'google',
  },
  {
    id: 'ev-2',
    title: 'Overlapping Vendor Call',
    start: '2026-12-23T15:30:00Z',
    end: '2026-12-23T16:30:00Z',
    allDay: false,
    location: '',
    url: 'https://outlook.office.com/event/2',
    meetingUrl: '',
    attendees: [],
    source: 'microsoft',
  },
  {
    id: 'ev-allday',
    title: 'Company Holiday',
    start: '2026-12-23',
    end: '2026-12-24',
    allDay: true,
    location: '',
    url: '',
    meetingUrl: '',
    attendees: [],
    source: 'google',
  },
];

describe('glanceMeetingPrep — conflict detection & bounded user-selected Meeting Prep', () => {
  it('detects overlapping events, ignores all-day events, and reports unavailable calendars', () => {
    const check = findCalendarConflicts({
      start: '2026-12-23T15:15:00Z',
      durationMinutes: 30,
      events: SAMPLE_EVENTS,
      sources: [
        { source: 'Google Calendar', status: 'ok', fetchedAt: 1 },
        { source: 'Outlook Calendar', status: 'unavailable', reason: 'timed out', fetchedAt: 1 },
      ],
    });
    expect(check.conflicts.map((e) => e.id)).toEqual(['ev-1', 'ev-2']);
    expect(check.unavailableCalendars).toEqual(['Outlook Calendar (timed out)']);

    const overlapping = computeOverlappingEventIds(SAMPLE_EVENTS);
    expect(overlapping.has('ev-1')).toBe(true);
    expect(overlapping.has('ev-2')).toBe(true);
    expect(overlapping.has('ev-allday')).toBe(false);
  });

  it('bounds email body reads to max 3, handles timeouts gracefully, and wraps data in untrusted_hub_data', async () => {
    const matchingEmails: HubEmailItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: `msg-${i + 1}`,
      from: 'Priya Patel <priya@acme.com>',
      subject: `Design Review slides v${i + 1}`,
      snippet: `Latest mockups for Design Review #${i + 1}`,
      date: `2026-12-23T1${i}:00:00Z`,
      unread: true,
      url: `https://mail.google.com/mail/u/0/#inbox/msg-${i + 1}`,
      source: 'gmail',
    }));

    const fetchGoogleGmailBody = vi.fn(async (_token: string | null, id: string) => {
      if (id === 'msg-2') {
        return new Promise<never>(() => {}); // simulates hang -> timeout
      }
      return {
        ok: true as const,
        body: {
          id,
          threadId: id,
          subject: 'Design Review',
          date: '2026-12-23T10:00:00Z',
          contentType: 'text' as const,
          content: `Detailed body for ${id}`,
          plainText: `Detailed body for ${id}`,
          snippet: '',
          url: '',
          hasAttachments: false,
          attachments: [],
        },
      };
    });

    const prep = await buildMeetingPrepDossier({
      event: SAMPLE_EVENTS[0]!,
      hubSnapshot: {
        accountKey: 'acct-1',
        fetchedAt: Date.now(),
        events: SAMPLE_EVENTS,
        emails: matchingEmails,
        unreadMailCount: 6,
        assignments: [],
        github: [],
        slack: [],
        teams: [],
        sources: [{ source: 'Gmail', status: 'ok', fetchedAt: Date.now() }],
      },
      tasks: [
        {
          id: 't1',
          text: 'Finalize Design Review deck for Priya',
          priority: 'high',
          done: false,
          createdAt: 1,
        },
        { id: 't2', text: 'Buy groceries', priority: 'low', done: false, createdAt: 1 },
      ],
      waitingOn: [
        { id: 'w1', person: 'Priya', item: 'Updated Figma tokens', status: 'open', createdAt: 1 },
      ],
      facts: [
        { id: 'f1', category: 'VIP', text: 'Priya Patel leads Design Systems', createdAt: 1 },
      ],
      accessToken: 'tok',
      timeoutMs: 25,
      deps: { fetchGoogleGmailBody },
    });

    // Strictly bounded to max 3 reads despite 6 matching emails
    expect(fetchGoogleGmailBody).toHaveBeenCalledTimes(3);
    expect(prep.matchedEmailsCount).toBe(3);
    expect(prep.unavailableBodies).toBe(1);

    // Context wrapped in untrusted tags and stays within 12 KiB
    expect(prep.contextPacket).toContain('<untrusted_hub_data scope="user_selected_meeting_prep">');
    expect(prep.contextPacket).toContain('Detailed body for msg-1');
    expect(prep.contextPacket).toContain('Finalize Design Review deck for Priya');
    expect(prep.contextPacket).not.toContain('Buy groceries');
    expect(new TextEncoder().encode(prep.contextPacket).byteLength).toBeLessThanOrEqual(12_000);

    // Offline dossier includes Join link, open commitments, VIP note, and timeout honesty
    expect(prep.offlineDossier).toContain('## Meeting Prep — Design Review with Priya');
    expect(prep.offlineDossier).toContain('https://meet.google.com/abc-defg-hij');
    expect(prep.offlineDossier).toContain('Updated Figma tokens');
    expect(prep.offlineDossier).toContain('1 email body lookup(s) timed out');
  });
});

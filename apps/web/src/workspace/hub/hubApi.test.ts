import { describe, expect, it } from 'vitest';
import {
  findUpNextEvent,
  type HubCalendarEvent,
  mergeAndSortCalendarEvents,
  validateIcsSubscriptionUrl,
} from './hubApi';
import { filterHubShortcuts } from './hubData';

describe('Hub Suite helpers (Phase 5.2 Wave S1)', () => {
  it('validates HTTPS-only ICS subscription URLs and rejects unsafe schemes', () => {
    expect(validateIcsSubscriptionUrl('https://canvas.university.edu/feeds/user.ics')).toBe(
      'https://canvas.university.edu/feeds/user.ics',
    );
    expect(validateIcsSubscriptionUrl('http://canvas.university.edu/feed.ics')).toBeNull();
    expect(
      validateIcsSubscriptionUrl('https://user:pass@canvas.university.edu/feed.ics'),
    ).toBeNull();
    expect(validateIcsSubscriptionUrl('javascript:alert(1)')).toBeNull();
  });

  it('merges, deduplicates, sorts calendar events and selects the next active/upcoming event', () => {
    const now = Date.parse('2026-12-20T15:00:00Z');
    const a: HubCalendarEvent = {
      id: 'past',
      title: 'Past standup',
      start: '2026-12-20T13:00:00Z',
      end: '2026-12-20T13:30:00Z',
      allDay: false,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'google',
    };
    const b: HubCalendarEvent = {
      id: 'next',
      title: 'CS 201 Lecture',
      start: '2026-12-20T16:00:00Z',
      end: '2026-12-20T17:00:00Z',
      allDay: false,
      location: 'Zoom',
      url: '',
      meetingUrl: 'https://zoom.us/j/999',
      source: 'ics',
      feedLabel: 'Canvas',
    };
    const merged = mergeAndSortCalendarEvents([[b, a], [b]]);
    expect(merged.map((e) => e.id)).toEqual(['past', 'next']);
    expect(findUpNextEvent(merged, now)?.id).toBe('next');
  });

  it('filters Business & School App Dock shortcuts cleanly by active scenario', () => {
    const school = filterHubShortcuts(['school']);
    const work = filterHubShortcuts(['work']);
    expect(school.some((s) => s.id === 'canvas')).toBe(true);
    expect(school.some((s) => s.id === 'workday')).toBe(false);
    expect(work.some((s) => s.id === 'slack')).toBe(true);
    expect(work.some((s) => s.id === 'gradescope')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  parseDropboxCallback,
  parseGithubCallback,
  parseMicrosoftCallback,
  parseSlackCallback,
  parseSpotifyCallback,
} from '../router';
import {
  findUpNextEvent,
  type HubCalendarEvent,
  mergeAndSortCalendarEvents,
  validateIcsSubscriptionUrl,
} from './hubApi';
import { filterHubShortcuts } from './hubData';

describe('Hub Suite helpers (Phase 5.2 Waves S1–S2)', () => {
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

  it('merges, deduplicates, sorts Google + Microsoft + ICS calendar events and selects up next', () => {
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
    const ms: HubCalendarEvent = {
      id: 'teams-sync',
      title: 'Architecture Review',
      start: '2026-12-20T15:30:00Z',
      end: '2026-12-20T16:00:00Z',
      allDay: false,
      location: 'Microsoft Teams',
      url: 'https://outlook.office.com/calendar/item/1',
      meetingUrl: 'https://teams.microsoft.com/l/meetup-join/123',
      source: 'microsoft',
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
    const merged = mergeAndSortCalendarEvents([[b, a], [ms], [b]]);
    expect(merged.map((e) => e.id)).toEqual(['past', 'teams-sync', 'next']);
    expect(findUpNextEvent(merged, now)?.id).toBe('teams-sync');

    const allDay: HubCalendarEvent = {
      id: 'sprint-week',
      title: 'Design Sprint Week',
      start: '2026-12-20T00:00:00Z',
      end: '2026-12-20T23:59:00Z',
      allDay: true,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'google',
    };
    expect(findUpNextEvent([allDay, ms], now)?.id).toBe('teams-sync');
    expect(findUpNextEvent([allDay], now)?.id).toBe('sprint-week');
  });

  it('parses Microsoft 365, Slack, and GitHub OAuth callback status from hash or query', () => {
    expect(parseMicrosoftCallback('', '#hub?microsoft=ok')).toEqual({ status: 'ok' });
    expect(parseMicrosoftCallback('', '#hub?microsoft=cancelled')).toEqual({
      status: 'cancelled',
    });
    expect(parseMicrosoftCallback('?microsoft=ok', '')).toEqual({ status: 'ok' });
    expect(parseMicrosoftCallback('', '#hub')).toBeNull();
    expect(parseSlackCallback('', '#hub?slack=ok')).toEqual({ status: 'ok' });
    expect(parseSlackCallback('', '#hub?slack=cancelled')).toEqual({ status: 'cancelled' });
    expect(parseGithubCallback('', '#hub?github=ok')).toEqual({ status: 'ok' });
    expect(parseDropboxCallback('', '#hub?dropbox=ok')).toEqual({ status: 'ok' });
    expect(parseSpotifyCallback('', '#overview?spotify=ok')).toEqual({ status: 'ok' });
    expect(parseGithubCallback('', '#hub?github=cancelled')).toEqual({ status: 'cancelled' });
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

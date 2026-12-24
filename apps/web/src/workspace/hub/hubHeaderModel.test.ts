import { describe, expect, it } from 'vitest';
import {
  EMPTY_CANVAS_HUB_STATUS,
  EMPTY_DROPBOX_HUB_STATUS,
  EMPTY_GITHUB_HUB_STATUS,
  EMPTY_GOOGLE_HUB_STATUS,
  EMPTY_IMAP_HUB_STATUS,
  EMPTY_MICROSOFT_HUB_STATUS,
  EMPTY_SLACK_HUB_STATUS,
} from './hubApi';
import {
  formatCompactUpNextMeta,
  formatHubSuiteTitle,
  summarizeHubConnections,
} from './hubHeaderModel';

describe('hubHeaderModel', () => {
  it('formats concise suite titles for all, single, and combined scenarios', () => {
    expect(formatHubSuiteTitle(['all'])).toBe('DayFlow Hub');
    expect(formatHubSuiteTitle([])).toBe('DayFlow Hub');
    expect(formatHubSuiteTitle(['work'])).toBe('Work Hub');
    expect(formatHubSuiteTitle(['school'])).toBe('School Hub');
    expect(formatHubSuiteTitle(['personal'])).toBe('Personal Hub');
    expect(formatHubSuiteTitle(['work', 'school'])).toBe('Work & School Hub');
    expect(formatHubSuiteTitle(['personal', 'work', 'school'])).toBe('DayFlow Hub');
  });

  it('summarizes hub connections cleanly and respects Privacy Curtain masking', () => {
    const empty = summarizeHubConnections({
      googleStatus: EMPTY_GOOGLE_HUB_STATUS,
      microsoftStatus: EMPTY_MICROSOFT_HUB_STATUS,
      imapStatus: EMPTY_IMAP_HUB_STATUS,
      icsSubscriptions: [],
      canvasStatus: EMPTY_CANVAS_HUB_STATUS,
      slackStatus: EMPTY_SLACK_HUB_STATUS,
      githubStatus: EMPTY_GITHUB_HUB_STATUS,
      dropboxStatus: EMPTY_DROPBOX_HUB_STATUS,
      masked: false,
    });
    expect(empty.connectedCount).toBe(0);
    expect(empty.triggerLabel).toBe('Connect');
    expect(empty.items).toHaveLength(9);

    const single = summarizeHubConnections({
      googleStatus: {
        ...EMPTY_GOOGLE_HUB_STATUS,
        configured: true,
        connected: true,
        email: 'maya@dayflow.app',
      },
      microsoftStatus: EMPTY_MICROSOFT_HUB_STATUS,
      imapStatus: EMPTY_IMAP_HUB_STATUS,
      icsSubscriptions: [],
      canvasStatus: EMPTY_CANVAS_HUB_STATUS,
      slackStatus: EMPTY_SLACK_HUB_STATUS,
      githubStatus: EMPTY_GITHUB_HUB_STATUS,
      dropboxStatus: EMPTY_DROPBOX_HUB_STATUS,
      masked: false,
    });
    expect(single.connectedCount).toBe(1);
    expect(single.triggerLabel).toBe('Google');
    expect(single.items.find((i) => i.section === 'google')?.detail).toBe('maya@dayflow.app');

    const maskedMulti = summarizeHubConnections({
      googleStatus: {
        ...EMPTY_GOOGLE_HUB_STATUS,
        configured: true,
        connected: true,
        email: 'maya@dayflow.app',
      },
      microsoftStatus: {
        ...EMPTY_MICROSOFT_HUB_STATUS,
        configured: true,
        connected: true,
        email: 'maya@corp.example',
      },
      imapStatus: EMPTY_IMAP_HUB_STATUS,
      icsSubscriptions: [
        { id: '1', label: 'CS 101', url: 'https://uni.edu/cal.ics', scenario: 'school' },
      ],
      canvasStatus: EMPTY_CANVAS_HUB_STATUS,
      slackStatus: EMPTY_SLACK_HUB_STATUS,
      dropboxStatus: { configured: true, connected: true, email: 'box@example.com' },
      spotifyStatus: {
        configured: true,
        connected: true,
        displayName: 'Maya Lin',
        email: 'maya@spotify.example',
        product: 'premium',
        avatarUrl: null,
        canStream: true,
      },
      githubStatus: {
        ...EMPTY_GITHUB_HUB_STATUS,
        configured: true,
        connected: true,
        login: 'mayalin',
      },
      masked: true,
    });
    expect(maskedMulti.connectedCount).toBe(6);
    expect(maskedMulti.triggerLabel).toBe('6 connected');
    expect(maskedMulti.items.find((i) => i.section === 'google')?.detail).toBe('Connected');
    expect(maskedMulti.items.find((i) => i.section === 'github')?.detail).toBe('Connected');
    expect(maskedMulti.items.find((i) => i.section === 'dropbox')?.detail).toBe('Connected');
    expect(maskedMulti.items.find((i) => i.section === 'spotify')?.detail).toBe('Connected');
    expect(maskedMulti.items.find((i) => i.section === 'ics')?.detail).toBe('1 feed');
  });

  it('avoids repeating times when countdown already includes clock time and masks locations', () => {
    const start = new Date(2026, 11, 22, 15, 0, 0).toISOString();
    expect(
      formatCompactUpNextMeta({ start, allDay: false, location: 'Room 4B' }, 'In 15 min', false),
    ).toBe('Room 4B');
    expect(
      formatCompactUpNextMeta({ start, allDay: false, location: 'Room 4B' }, 'In 15 min', true),
    ).toBe('••••');
    expect(
      formatCompactUpNextMeta({ start, allDay: false, location: '' }, 'Today · 3:00 PM', false),
    ).toBe('');
    expect(
      formatCompactUpNextMeta({ start, allDay: false, location: '' }, 'In 15 min', false),
    ).toMatch(/3:00\s*PM/i);
    expect(formatCompactUpNextMeta({ start, allDay: true, location: '' }, 'Today', false)).toBe(
      'All day',
    );
  });
});

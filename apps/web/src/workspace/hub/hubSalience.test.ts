import { describe, expect, it } from 'vitest';
import { formatHubContextForGlance, matchHubSlashCommand } from '../glance/glanceHubCommands';
import { alphaStubBoardEngine } from '../state/boardEnginePort';
import { evaluateHubSalience } from './hubSalience';

describe('Hub Salience Promotion & Glance Commands (Phase 5.2 Wave S4)', () => {
  const now = Date.parse('2026-12-20T18:00:00Z');

  it('stays completely calm (emits zero promoted watches) when no thresholds are crossed', () => {
    const signals = evaluateHubSalience({
      nowMs: now,
      unreadCount: 4,
      emails: [
        {
          id: 'm1',
          from: 'News',
          subject: 'Weekly digest',
          date: '2026-12-20T17:00:00Z',
          snippet: 'Hello',
          source: 'gmail',
          url: 'https://mail.google.com/',
        },
      ],
      calendarEvents: [
        {
          id: 'ev1',
          title: 'Tomorrow standup',
          start: '2026-12-21T14:00:00Z',
          end: '2026-12-21T14:30:00Z',
          allDay: false,
          location: '',
          url: '',
          meetingUrl: '',
          source: 'google',
        },
      ],
      assignments: [
        {
          id: 'a1',
          courseName: 'CS 301',
          title: 'Next week lab',
          dueAt: '2026-12-26T23:59:00Z',
          url: 'https://canvas.university.edu/',
          source: 'canvas',
        },
      ],
      githubItems: [
        {
          id: 'gh1',
          kind: 'notification',
          repo: 'acme/app',
          title: 'Release published',
          number: null,
          updatedAt: '2026-12-20T15:00:00Z',
          url: 'https://github.com/acme/app',
        },
      ],
    });
    expect(signals).toEqual([]);
  });

  it('promotes imminent meetings, 24h assignments, PR reviews, and unread spikes into BoardEnginePort', () => {
    const signals = evaluateHubSalience({
      nowMs: now,
      unreadCount: 18,
      emails: [
        {
          id: 'm1',
          from: 'Dean Office',
          subject: 'Spring registration notice',
          date: '2026-12-20T17:50:00Z',
          snippet: 'Opens tomorrow',
          source: 'outlook',
          url: 'https://outlook.office.com/mail/',
        },
      ],
      calendarEvents: [
        {
          id: 'ev-soon',
          title: 'Architecture Sync',
          start: '2026-12-20T18:12:00Z',
          end: '2026-12-20T18:45:00Z',
          allDay: false,
          location: 'Microsoft Teams',
          url: 'https://outlook.office.com/calendar/1',
          meetingUrl: 'https://teams.microsoft.com/l/meetup-join/xyz',
          source: 'microsoft',
        },
      ],
      assignments: [
        {
          id: 'a-due',
          courseName: 'CS 301',
          title: 'Lab 4: Virtual Memory',
          dueAt: '2026-12-21T02:00:00Z',
          url: 'https://canvas.university.edu/courses/42/assignments/1001',
          source: 'canvas',
        },
      ],
      githubItems: [
        {
          id: 'gh-r1',
          kind: 'review',
          repo: 'acme/dayflow',
          title: 'Add Wave S4 salience bridge',
          number: 415,
          updatedAt: '2026-12-20T17:55:00Z',
          url: 'https://github.com/acme/dayflow/pull/415',
        },
        {
          id: 'gh-r2',
          kind: 'review',
          repo: 'acme/dayflow',
          title: 'Fix dark glass contrast',
          number: 416,
          updatedAt: '2026-12-20T17:40:00Z',
          url: 'https://github.com/acme/dayflow/pull/416',
        },
      ],
    });

    expect(signals.map((s) => s.id)).toEqual([
      'hub-meeting-up-next',
      'hub-assignment-due',
      'hub-pr-reviews',
      'hub-inbox-spike',
    ]);
    expect(signals[0]?.whyHint).toContain('Starts in 12 min');
    expect(signals[0]?.whyHint).toContain('1-click Join ready');

    // Verify BoardEnginePort naturally promotes urgent Hub signals above calm baseline watches
    const snapshot = alphaStubBoardEngine.rank(
      [
        { id: 'culture', name: 'Culture', urgent: false, updateCount: 2, latestAt: now - 3600_000 },
        ...signals.map((s) => ({
          id: s.id,
          name: s.name,
          urgent: s.urgent,
          updateCount: s.updateCount,
          latestAt: s.latestAt,
          whyHint: s.whyHint,
        })),
      ],
      { now },
    );
    expect(snapshot.heroId).toBe('hub-pr-reviews');
    const meetingRank = snapshot.items.find((i) => i.id === 'hub-meeting-up-next');
    expect(meetingRank?.tier).toBe('primary');
    expect(meetingRank?.whySummary).toContain('1-click Join ready');
  });

  it('matches Glance Hub slash commands and redacts Hub context under Privacy Curtain', () => {
    expect(matchHubSlashCommand('/inbox')).toBe('/inbox');
    expect(matchHubSlashCommand('  /NEXT ')).toBe('/next');
    expect(matchHubSlashCommand('/due')).toBe('/due');
    expect(matchHubSlashCommand('/prs')).toBe('/prs');
    expect(matchHubSlashCommand('/brief')).toBeNull();

    const signals = evaluateHubSalience({
      nowMs: now,
      unreadCount: 0,
      emails: [],
      calendarEvents: [
        {
          id: 'ev-secret',
          title: 'Confidential Board Review',
          start: '2026-12-20T18:10:00Z',
          end: '2026-12-20T18:40:00Z',
          allDay: false,
          location: '',
          url: '',
          meetingUrl: '',
          source: 'google',
        },
      ],
      assignments: [],
      githubItems: [],
    });

    const visibleCtx = formatHubContextForGlance(signals, false);
    expect(visibleCtx).toContain('Confidential Board Review');

    const maskedCtx = formatHubContextForGlance(signals, true);
    expect(maskedCtx).toContain('Privacy Curtain');
    expect(maskedCtx).not.toContain('Confidential Board Review');
  });
});

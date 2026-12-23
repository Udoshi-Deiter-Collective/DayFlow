import { describe, expect, it } from 'vitest';
import { makeTask } from '../../content-host/task-fixtures.test-support';
import type { HubAssignment, HubCalendarEvent, HubEmailItem, HubGithubItem } from './hubApi';
import {
  buildAppLauncherModel,
  buildCommandQueue,
  buildTodayAgenda,
  emailCanonicalId,
  isItemHidden,
  nextLocalMidnightMs,
} from './hubCommandModel';

describe('hubCommandModel: Action Queue', () => {
  const nowMs = Date.parse('2026-12-22T15:00:00Z');

  it('groups due-within-24h assignments above waiting PRs/mentions/action mail and caps inbox floods', () => {
    const dueAssignment: HubAssignment = {
      id: 'a1',
      title: 'Lab 4 Report',
      courseName: 'CS 310',
      dueAt: new Date(nowMs + 5 * 3_600_000).toISOString(),
      url: 'https://canvas.edu/1',
      source: 'canvas',
    };
    const pr: HubGithubItem = {
      id: 'gh1',
      kind: 'review',
      repo: 'dayflow/web',
      number: 412,
      title: 'Rework Hub Command view',
      url: 'https://github.com/dayflow/web/pull/412',
      updatedAt: new Date(nowMs - 10 * 60_000).toISOString(),
    };
    const emails: HubEmailItem[] = Array.from({ length: 14 }, (_, i) => ({
      id: `m${i}`,
      from: `Sender ${i} <s${i}@example.com>`,
      subject: i < 10 ? `Action required: Review item ${i}` : `Weekly newsletter ${i}`,
      date: new Date(nowMs - i * 60_000).toISOString(),
      snippet: 'Preview snippet',
      unread: true,
      hasUnsubscribe: i >= 10,
      source: 'gmail',
      url: 'https://mail.google.com/',
    }));

    const queue = buildCommandQueue({
      emails,
      assignments: [dueAssignment],
      githubItems: [pr],
      slackMentions: [
        {
          id: 'sl1',
          channel: '#design',
          sender: 'Alex',
          text: 'Can you review the Liquid Glass tokens?',
          timestamp: new Date(nowMs - 5 * 60_000).toISOString(),
          url: 'https://app.slack.com/',
          source: 'slack',
        },
      ],
      teamsChats: [],
      hiddenMap: {},
      filter: 'all',
      nowMs,
    });

    expect(queue.groups.map((g) => g.id)).toEqual(['due_soon', 'waiting', 'later']);
    expect(queue.groups[0]?.items[0]?.kind).toBe('assignment');
    // PR and Slack mention stay ahead of capped action mail in 'waiting'
    const waitingItems = queue.groups[1]?.items ?? [];
    expect(waitingItems.some((i) => i.kind === 'github')).toBe(true);
    expect(waitingItems.some((i) => i.kind === 'slack')).toBe(true);
    expect(waitingItems.filter((i) => i.kind === 'email').length).toBeLessThanOrEqual(8);
    expect(queue.overflowMailCount).toBeGreaterThan(0);
  });

  it('hides read-only items locally until tomorrow and resurfaces them on new activity', () => {
    const untilMs = nextLocalMidnightMs(nowMs);
    const pr: HubGithubItem = {
      id: 'gh1',
      kind: 'review',
      repo: 'dayflow/web',
      number: 99,
      title: 'Fix sync',
      url: 'https://github.com/dayflow/web/pull/99',
      updatedAt: '2026-12-22T14:00:00Z',
    };
    const fp = `${pr.updatedAt}|${pr.title}`;
    expect(isItemHidden({ untilMs, fingerprint: fp }, fp, nowMs)).toBe(true);
    // Routine sync with same fingerprint stays hidden
    const hiddenQueue = buildCommandQueue({
      emails: [],
      assignments: [],
      githubItems: [pr],
      slackMentions: [],
      teamsChats: [],
      hiddenMap: { 'github:gh1': { untilMs, fingerprint: fp } },
      filter: 'all',
      nowMs,
    });
    expect(hiddenQueue.totalVisible).toBe(0);
    expect(hiddenQueue.hiddenCount).toBe(1);

    // New activity (updatedAt changed) automatically breaks the hide
    const updatedQueue = buildCommandQueue({
      emails: [],
      assignments: [],
      githubItems: [{ ...pr, updatedAt: '2026-12-22T14:55:00Z' }],
      slackMentions: [],
      teamsChats: [],
      hiddenMap: { 'github:gh1': { untilMs, fingerprint: fp } },
      filter: 'all',
      nowMs,
    });
    expect(updatedQueue.totalVisible).toBe(1);
    expect(updatedQueue.hiddenCount).toBe(0);
  });

  it('excludes optimistically archived emails by canonical ID', () => {
    const msg: HubEmailItem = {
      id: 'abc',
      from: 'Alex <alex@acme.com>',
      subject: 'Hello',
      date: '2026-12-22T14:00:00Z',
      snippet: 'Quick note',
      unread: true,
      source: 'outlook',
      url: 'https://outlook.office.com/',
    };
    const queue = buildCommandQueue({
      emails: [msg],
      assignments: [],
      githubItems: [],
      slackMentions: [],
      teamsChats: [],
      hiddenMap: {},
      archivedEmailIds: new Set([emailCanonicalId(msg)]),
      filter: 'all',
      nowMs,
    });
    expect(queue.totalVisible).toBe(0);
  });
});

describe('hubCommandModel: Today Agenda & App Launcher', () => {
  it('merges overlapping events, excludes declined/all-day from gaps, and inserts live Now marker', () => {
    const day = new Date(2026, 11, 22, 0, 0, 0);
    const nowMs = new Date(2026, 11, 22, 10, 15, 0).getTime();
    const mk = (
      id: string,
      h1: number,
      m1: number,
      h2: number,
      m2: number,
      extra: Partial<HubCalendarEvent> = {},
    ): HubCalendarEvent => ({
      id,
      title: `Event ${id}`,
      start: new Date(2026, 11, 22, h1, m1).toISOString(),
      end: new Date(2026, 11, 22, h2, m2).toISOString(),
      allDay: false,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'google',
      ...extra,
    });

    const agenda = buildTodayAgenda({
      selectedDay: day,
      nowMs,
      events: [
        mk('allday', 0, 0, 23, 59, { allDay: true, title: 'Winter Break' }),
        mk('declined', 11, 0, 12, 0, { status: 'declined' }),
        mk('morning', 9, 0, 10, 0),
        mk('overlap1', 10, 0, 11, 0),
        mk('overlap2', 10, 30, 11, 30),
        mk('afternoon', 14, 0, 15, 0),
      ],
    });

    expect(agenda.allDayEvents).toHaveLength(1);
    expect(agenda.rows.some((r) => r.kind === 'event' && r.event.id === 'declined')).toBe(false);
    expect(agenda.rows.some((r) => r.kind === 'now')).toBe(true);
    // Expect an open gap between 11:30 and 14:00 (2h 30m) and 15:00 to 18:00 (3h)
    const gaps = agenda.rows.filter((r) => r.kind === 'gap');
    expect(gaps.map((g) => g.durationMin)).toEqual([150, 180]);
  });

  it('builds a lean App Launcher and reports out-of-scenario search matches', () => {
    const base = buildAppLauncherModel({
      activeScenarios: ['work'],
      customServices: [],
      query: '',
      includeAllScenarios: false,
    });
    expect(base.quickMeetings.map((m) => m.id)).toEqual(['teams', 'zoom', 'gmeet']);
    expect(base.pinnedApps.length).toBeLessThanOrEqual(8);

    // Searching for "canvas" while in Work scenario surfaces hidden match count instead of looking deleted
    const searchWork = buildAppLauncherModel({
      activeScenarios: ['work'],
      customServices: [],
      query: 'canvas',
      includeAllScenarios: false,
    });
    expect(searchWork.pinnedApps).toHaveLength(0);
    expect(searchWork.otherScenarioMatches).toBeGreaterThan(0);

    const searchAll = buildAppLauncherModel({
      activeScenarios: ['work'],
      customServices: [],
      query: 'canvas',
      includeAllScenarios: true,
    });
    expect(searchAll.pinnedApps.some((s) => s.id === 'canvas')).toBe(true);
    expect(searchAll.otherScenarioMatches).toBe(0);
  });
});

describe('hubCommandModel: tasks', () => {
  const nowMs = new Date(2026, 11, 23, 10, 0).getTime();
  const due = (date: string, time: string | null = null) => ({ due: { date, time } });
  const queueOf = (
    tasks: readonly ReturnType<typeof makeTask>[],
    filter: 'all' | 'mail' | 'work' = 'all',
  ) =>
    buildCommandQueue({
      emails: [],
      assignments: [],
      githubItems: [],
      slackMentions: [],
      teamsChats: [],
      hiddenMap: {},
      tasks,
      filter,
      nowMs,
    });
  const idsOf = (q: ReturnType<typeof buildCommandQueue>) =>
    q.groups.flatMap((g) => g.items.map((i) => `${g.id}/${i.id}`));

  it('keeps overdue tasks however old, and leaves out what is not due within a day', () => {
    const q = queueOf([
      makeTask({ id: 'today', ...due('2026-12-23') }),
      makeTask({ id: 'ancient', ...due('2026-01-02') }),
      makeTask({ id: 'in-23h', ...due('2026-12-24', '09:00') }),
      makeTask({ id: 'in-25h', ...due('2026-12-24', '11:00') }),
      makeTask({ id: 'undated' }),
      makeTask({ id: 'done', ...due('2026-12-23'), doneAt: 1 }),
      makeTask({ id: 'deleted', ...due('2026-12-23'), deletedAt: 1 }),
    ]);
    expect(idsOf(q)).toEqual([
      'due_soon/task:ancient',
      'due_soon/task:today',
      'due_soon/task:in-23h',
    ]);
  });

  it('counts tasks as work', () => {
    const tasks = [makeTask({ ...due('2026-12-23') })];
    expect(queueOf(tasks).counts).toEqual({ all: 1, mail: 0, mentions: 0, work: 1 });
    expect(queueOf(tasks, 'work').totalVisible).toBe(1);
    expect(queueOf(tasks, 'mail').totalVisible).toBe(0);
  });

  it('leaves a snoozed task out until the snooze ends', () => {
    const at = (snoozedUntil: number) =>
      queueOf([makeTask({ ...due('2026-12-23'), snoozedUntil })]).totalVisible;
    expect(at(nowMs + 1)).toBe(0);
    expect(at(nowMs)).toBe(1);
  });

  it('shows timed tasks in the agenda without closing an open gap', () => {
    const tasks = [
      makeTask({ id: 'noon', ...due('2026-12-23', '12:00') }),
      makeTask({ id: 'any-time', ...due('2026-12-23') }),
      makeTask({ id: 'other-day', ...due('2026-12-24', '12:00') }),
    ];
    const base = { events: [], selectedDay: new Date(nowMs), nowMs };
    const agenda = buildTodayAgenda({ ...base, tasks });
    const gapsOf = (a: typeof agenda) => a.rows.filter((r) => r.kind === 'gap');
    expect(gapsOf(agenda)).toEqual(gapsOf(buildTodayAgenda(base)));
    expect(agenda.rows.filter((r) => r.kind === 'task').map((r) => r.id)).toEqual(['task:noon']);
    expect(agenda.eventCount).toBe(0);
  });
});

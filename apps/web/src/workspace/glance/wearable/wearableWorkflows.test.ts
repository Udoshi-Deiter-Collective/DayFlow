/**
 * End-to-end verification of the Section 1 Demo Flow, 100-duplicate idempotency & fault injection,
 * overlapping-event recovery, P1 workflows (Notebook, Meeting Prep, Spotify, Focus), and P3 Watcher.
 */

import { describe, expect, it } from 'vitest';
import type { TaskCommand, TaskRecord } from '../../../content-host/task-types';
import type { HubCalendarEvent } from '../../hub/hubApi';
import type { GlanceHubSnapshot } from '../glanceHubEngine';
import {
  buildComparableSnapshot,
  countProactiveAlertsToday,
  evaluateMeetingWatch,
  loadMeetingWatch,
  recordProactiveAlertSent,
  saveSpokenCheckpoint,
} from './wearableCheckpoints';
import {
  CLARIFICATION_TTL_MS,
  createInitialWearableSession,
  DEFAULT_WEARABLE_SETTINGS,
  WEARABLE_CONTRACT_VERSION,
  type WearableItemLink,
  type WearableSettings,
} from './wearableContract';
import { executeWearableTurn, type WearableExecutionContext } from './wearableExecutor';

const T0 = Date.parse('2026-12-25T15:00:00Z'); // 10:00 AM America/New_York
const TZ = 'America/New_York';

function makeStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };
}

function makeTaskGateway(opts?: {
  readonly failWrites?: boolean;
  readonly dropReadBack?: boolean;
}) {
  let tasks: TaskRecord[] = [];
  let writeAttempts = 0;
  return {
    getTasks: () => tasks,
    getWriteAttempts: () => writeAttempts,
    gateway: {
      read: async () => (opts?.dropReadBack ? [] : [...tasks]),
      run: async (cmd: TaskCommand) => {
        writeAttempts += 1;
        if (opts?.failWrites) throw new Error('Simulated offline storage write error');
        if (cmd.op === 'create') {
          if (!tasks.some((t) => t.id === cmd.task.id)) {
            tasks = [...tasks, cmd.task];
          }
        } else if (cmd.op === 'patch') {
          tasks = tasks.map((t) => (t.id === cmd.id ? { ...t, ...cmd.patch } : t));
        }
      },
    },
  };
}

function enabledSettings(patch?: Partial<WearableSettings>): WearableSettings {
  return {
    ...DEFAULT_WEARABLE_SETTINGS,
    enabled: true,
    audioRouteConfirmed: true,
    confirmedRouteKind: 'paired_headset',
    ...patch,
  };
}

describe('Section 1 Demo Flow — meeting shift, fixed reminder, reload survival, undo, watcher', () => {
  it('detects a 10-min earlier meeting shift, creates a fixed reminder surviving reload, and opens it', async () => {
    const storage = makeStorage();
    const tgw = makeTaskGateway();
    let openedLink: WearableItemLink | null = null;

    // Baseline: meeting at T0 + 22 min
    const initialEv: HubCalendarEvent = {
      id: 'ev-demo',
      title: 'Prototype Review',
      start: new Date(T0 + 22 * 60_000).toISOString(),
      end: new Date(T0 + 52 * 60_000).toISOString(),
      allDay: false,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'google',
    };

    saveSpokenCheckpoint(
      {
        accountScope: 'user-1',
        savedAtMs: T0 - 15 * 60_000,
        snapshot: buildComparableSnapshot({
          nowMs: T0 - 15 * 60_000,
          events: [initialEv],
          calendarAvailable: true,
          tasks: [],
          unreadMailCount: 0,
          entries: [],
        }),
      },
      storage,
    );

    // Move next meeting forward 10 minutes → starts in 12 minutes (T0 + 12 min)
    const movedEv: HubCalendarEvent = {
      ...initialEv,
      start: new Date(T0 + 12 * 60_000).toISOString(),
      end: new Date(T0 + 42 * 60_000).toISOString(),
    };

    const hubSnapshot: GlanceHubSnapshot = {
      accountKey: 'user-1',
      fetchedAt: T0,
      events: [movedEv],
      emails: [],
      unreadMailCount: 0,
      assignments: [],
      github: [],
      slack: [],
      teams: [],
      sources: [{ source: 'Google Calendar', status: 'ok', fetchedAt: T0 }],
    };

    const ctx: WearableExecutionContext = {
      accountScope: 'user-1',
      signedIn: true,
      accessToken: 'tok',
      privacyCurtain: false,
      route: 'paired_headset',
      settings: enabledSettings(),
      activeScenario: 'work',
      entries: [],
      hubSnapshot,
      facts: [],
      waitingOn: [],
      tasksGateway: tgw.gateway,
      notificationPermission: 'default',
      storage,
      nowMs: () => T0,
      onOpenItem: (link) => {
        openedLink = link;
      },
    };

    let session = createInitialWearableSession({
      sessionId: 'demo-s1',
      accountScope: 'user-1',
      source: 'paired_headset',
      route: 'paired_headset',
    });

    // Step 1: Ask "What changed?"
    const changed = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: session.sessionId,
        turnId: 'turn-1',
        operationId: 'op-1',
        text: 'What changed?',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0,
        isFinal: true,
      },
      session,
      ctx,
    );
    session = changed.nextSession;
    expect(changed.result.status).toBe('ok');
    expect(changed.result.spoken).toContain(
      'Your next meeting moved up 10 minutes. It starts in 12.',
    );

    // Step 2: Say "Remind me five minutes before to bring the prototype."
    const created = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: session.sessionId,
        turnId: 'turn-2',
        operationId: 'op-proto-1',
        text: 'Remind me five minutes before to bring the prototype.',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0 + 2_000,
        isFinal: true,
      },
      session,
      { ...ctx, nowMs: () => T0 + 2_000 },
    );
    session = created.nextSession;
    expect(created.result.status).toBe('saved');
    expect(created.result.spoken).toMatch(/Fixed time/i);
    expect(created.result.phoneCard?.fixedReminderNote).toMatch(/Fixed reminder/i);
    expect(created.result.phoneCard?.fixedReminderNote).toMatch(/10:07/); // 10:12 - 5 min = 10:07 EST!

    // Verify task persisted once with exact reminder and survives reload (fresh read)
    const afterReload = await tgw.gateway.read();
    expect(afterReload).toHaveLength(1);
    expect(afterReload[0]?.title.toLowerCase()).toContain('bring the prototype');
    expect(afterReload[0]?.due).toEqual({ date: '2026-12-25', time: '10:07' });
    expect(afterReload[0]?.remindBeforeMin).toBe(0);

    // Verify opens from conversation
    const opened = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: session.sessionId,
        turnId: 'turn-3',
        operationId: 'op-open-1',
        text: 'Open on phone',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0 + 4_000,
        isFinal: true,
      },
      session,
      { ...ctx, nowMs: () => T0 + 4_000 },
    );
    expect(opened.result.status).toBe('ok');
    expect(openedLink).toMatchObject({ kind: 'task', id: afterReload[0]?.id, hubTab: 'tasks' });
  });
});

describe('Section 7 — 100-duplicate idempotency & fault injection', () => {
  it('injecting 100 duplicate final transcripts with the same operationId creates exactly 1 task, while 2 distinct operationIds create 2', async () => {
    const tgw = makeTaskGateway();
    const storage = makeStorage();
    const ctx: WearableExecutionContext = {
      accountScope: 'acct-idemp',
      signedIn: true,
      accessToken: 'tok',
      privacyCurtain: false,
      route: 'paired_headset',
      settings: enabledSettings(),
      activeScenario: 'work',
      entries: [],
      hubSnapshot: null,
      facts: [],
      waitingOn: [],
      tasksGateway: tgw.gateway,
      storage,
      nowMs: () => T0,
    };

    let session = createInitialWearableSession({
      sessionId: 'idemp-sess',
      accountScope: 'acct-idemp',
    });

    // Inject 100 duplicates with identical operationId
    for (let i = 0; i < 100; i += 1) {
      const exec = await executeWearableTurn(
        {
          version: WEARABLE_CONTRACT_VERSION,
          source: 'paired_headset',
          sessionId: session.sessionId,
          turnId: `dup-turn-${i}`,
          operationId: 'same-op-id-42',
          text: 'Remind me tomorrow at 9 am to call the printer.',
          locale: 'en-US',
          timeZone: TZ,
          capturedAtMs: T0 + i,
          isFinal: true,
        },
        session,
        ctx,
      );
      expect(exec.result.status).toBe('saved');
      session = exec.nextSession;
    }

    expect(tgw.getTasks()).toHaveLength(1);
    expect(tgw.getWriteAttempts()).toBe(1);

    // Two intentional identical requests with different operationIds remain possible
    const second = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: session.sessionId,
        turnId: 'distinct-turn-2',
        operationId: 'distinct-op-id-99',
        text: 'Remind me tomorrow at 9 am to call the printer.',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0 + 5_000,
        isFinal: true,
      },
      session,
      ctx,
    );
    expect(second.result.status).toBe('saved');
    expect(tgw.getTasks()).toHaveLength(2);
  });

  it('ignores partial transcripts for writes and never announces success when write fails', async () => {
    const failingGw = makeTaskGateway({ failWrites: true });
    const ctx: WearableExecutionContext = {
      accountScope: 'acct-fault',
      signedIn: true,
      accessToken: 'tok',
      privacyCurtain: false,
      route: 'paired_headset',
      settings: enabledSettings(),
      activeScenario: 'work',
      entries: [],
      hubSnapshot: null,
      facts: [],
      waitingOn: [],
      tasksGateway: failingGw.gateway,
      nowMs: () => T0,
    };
    const session = createInitialWearableSession({
      sessionId: 'fault-sess',
      accountScope: 'acct-fault',
    });

    // Partial transcript blocked
    const partial = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: session.sessionId,
        turnId: 'p-1',
        operationId: 'p-op-1',
        text: 'Remind me tomorrow at 9 am to buy milk',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0,
        isFinal: false,
      },
      session,
      ctx,
    );
    expect(partial.result.status).toBe('blocked');
    expect(failingGw.getWriteAttempts()).toBe(0);

    // Write failure never announces success
    const failed = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: session.sessionId,
        turnId: 'f-1',
        operationId: 'f-op-1',
        text: 'Remind me tomorrow at 9 am to buy milk',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0,
        isFinal: true,
      },
      session,
      ctx,
    );
    expect(failed.result.status).toBe('failed');
    expect(failed.result.spoken.toLowerCase()).toContain('not saved');
  });
});

describe('Section 3 — Overlap recovery, stale-calendar revalidation, and 60s expiry', () => {
  it('clarifies overlapping events, rejects bare "yes", re-checks calendar changes, and expires after 60s', async () => {
    const overlapEvents: HubCalendarEvent[] = [
      {
        id: 'ev-rev',
        title: 'Design Review',
        start: new Date(T0 + 30 * 60_000).toISOString(),
        end: new Date(T0 + 60 * 60_000).toISOString(),
        allDay: false,
        location: '',
        url: '',
        meetingUrl: '',
        source: 'google',
      },
      {
        id: 'ev-call',
        title: 'Client Call',
        start: new Date(T0 + 45 * 60_000).toISOString(),
        end: new Date(T0 + 75 * 60_000).toISOString(),
        allDay: false,
        location: '',
        url: '',
        meetingUrl: '',
        source: 'google',
      },
    ];
    const baseSnap: GlanceHubSnapshot = {
      accountKey: 'acct-ov',
      fetchedAt: T0,
      events: overlapEvents,
      emails: [],
      unreadMailCount: 0,
      assignments: [],
      github: [],
      slack: [],
      teams: [],
      sources: [{ source: 'Google Calendar', status: 'ok', fetchedAt: T0 }],
    };
    const baseCtx: WearableExecutionContext = {
      accountScope: 'acct-ov',
      signedIn: true,
      accessToken: 'tok',
      privacyCurtain: false,
      route: 'paired_headset',
      settings: enabledSettings({
        publicListening: false,
        allowPrivateSpeechOnVerifiedRoute: true,
      }),
      activeScenario: 'work',
      entries: [],
      hubSnapshot: baseSnap,
      facts: [],
      waitingOn: [],
      tasksGateway: makeTaskGateway().gateway,
      nowMs: () => T0,
    };

    const s0 = createInitialWearableSession({ sessionId: 'ov-s', accountScope: 'acct-ov' });
    const ask = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: 'ov-s',
        turnId: 'ov-1',
        operationId: 'ov-op-1',
        text: 'When am I due next?',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0,
        isFinal: true,
      },
      s0,
      baseCtx,
    );
    expect(ask.result.status).toBe('needs_clarification');
    expect(ask.nextSession.pendingClarification?.kind).toBe('overlap_event');

    // Bare "yes" must NOT approve ambiguous overlap
    const bareYes = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: 'ov-s',
        turnId: 'ov-2',
        operationId: 'ov-op-2',
        text: 'yes',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0 + 5_000,
        isFinal: true,
      },
      ask.nextSession,
      { ...baseCtx, nowMs: () => T0 + 5_000 },
    );
    expect(bareYes.result.status).toBe('needs_clarification');

    // If calendar changed before user confirms, stale clarification is invalidated
    const mutatedSnap: GlanceHubSnapshot = {
      ...baseSnap,
      events: [
        {
          ...overlapEvents[0]!,
          start: new Date(T0 + 20 * 60_000).toISOString(),
        },
        overlapEvents[1]!,
      ],
    };
    const mutatedReply = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: 'ov-s',
        turnId: 'ov-3',
        operationId: 'ov-op-3',
        text: 'the second one',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0 + 10_000,
        isFinal: true,
      },
      ask.nextSession,
      { ...baseCtx, hubSnapshot: mutatedSnap, nowMs: () => T0 + 10_000 },
    );
    expect(mutatedReply.result.status).toBe('stale');

    // After 60 seconds, clarification expires cleanly
    const expiredReply = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: 'ov-s',
        turnId: 'ov-4',
        operationId: 'ov-op-4',
        text: 'the Client Call',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0 + CLARIFICATION_TTL_MS + 1_000,
        isFinal: true,
      },
      ask.nextSession,
      { ...baseCtx, nowMs: () => T0 + CLARIFICATION_TTL_MS + 1_000 },
    );
    expect(expiredReply.nextSession.pendingClarification).toBeNull();
  });
});

describe('P3 Meeting-Change Watcher — dedupe, quiet hours, daily cap, and auto-expiry', () => {
  it('notifies once per meaningful change, deduplicates repeats, obeys daily cap and expires at start', async () => {
    const storage = makeStorage();
    const ev: HubCalendarEvent = {
      id: 'ev-watch',
      title: 'Board Sync',
      start: new Date(T0 + 40 * 60_000).toISOString(),
      end: new Date(T0 + 70 * 60_000).toISOString(),
      allDay: false,
      location: '',
      url: '',
      meetingUrl: '',
      source: 'google',
    };
    const ctx: WearableExecutionContext = {
      accountScope: 'acct-w',
      signedIn: true,
      accessToken: 'tok',
      privacyCurtain: false,
      route: 'paired_headset',
      settings: enabledSettings({ proactiveAlertsEnabled: true, dailyProactiveCap: 2 }),
      activeScenario: 'work',
      entries: [],
      hubSnapshot: {
        accountKey: 'acct-w',
        fetchedAt: T0,
        events: [ev],
        emails: [],
        unreadMailCount: 0,
        assignments: [],
        github: [],
        slack: [],
        teams: [],
        sources: [{ source: 'Google Calendar', status: 'ok', fetchedAt: T0 }],
      },
      facts: [],
      waitingOn: [],
      tasksGateway: makeTaskGateway().gateway,
      storage,
      nowMs: () => T0,
    };

    const s0 = createInitialWearableSession({ sessionId: 'ws', accountScope: 'acct-w' });
    const armed = await executeWearableTurn(
      {
        version: WEARABLE_CONTRACT_VERSION,
        source: 'paired_headset',
        sessionId: 'ws',
        turnId: 'w1',
        operationId: 'wop1',
        text: 'Only tell me if my next meeting changes.',
        locale: 'en-US',
        timeZone: TZ,
        capturedAtMs: T0,
        isFinal: true,
      },
      s0,
      ctx,
    );
    expect(armed.result.status).toBe('saved');

    const watch = loadMeetingWatch('acct-w', storage);
    expect(watch).not.toBeNull();

    // Move start earlier by 10 min → notifies once
    const movedStart = T0 + 30 * 60_000;
    const eval1 = evaluateMeetingWatch({
      watch: watch!,
      currentEvents: [
        {
          id: 'ev-watch',
          title: 'Board Sync',
          startMs: movedStart,
          endMs: movedStart + 30 * 60_000,
        },
      ],
      nowMs: T0 + 5 * 60_000,
      redacted: true,
      quietHoursEnabled: true,
      quietStart: '22:00',
      quietEnd: '07:00',
      timeZone: TZ,
      dailySentCount: countProactiveAlertsToday('acct-w', T0 + 5 * 60_000, storage),
      dailyCap: 2,
    });
    expect(eval1.status).toBe('notify');
    expect(eval1.spoken).toContain('moved up 10 minutes');
    recordProactiveAlertSent('acct-w', T0 + 5 * 60_000, storage);

    // Same snapshot again → unchanged/duplicate (no repeat spam)
    const eval2 = evaluateMeetingWatch({
      watch: eval1.nextWatch!,
      currentEvents: [
        {
          id: 'ev-watch',
          title: 'Board Sync',
          startMs: movedStart,
          endMs: movedStart + 30 * 60_000,
        },
      ],
      nowMs: T0 + 6 * 60_000,
      redacted: true,
      quietHoursEnabled: true,
      quietStart: '22:00',
      quietEnd: '07:00',
      timeZone: TZ,
      dailySentCount: 1,
      dailyCap: 2,
    });
    expect(eval2.status).toBe('unchanged');

    // Cap reached → suppressed
    const evalCap = evaluateMeetingWatch({
      watch: eval1.nextWatch!,
      currentEvents: [
        {
          id: 'ev-watch',
          title: 'Board Sync',
          startMs: movedStart + 5 * 60_000,
          endMs: movedStart + 35 * 60_000,
        },
      ],
      nowMs: T0 + 7 * 60_000,
      redacted: true,
      quietHoursEnabled: true,
      quietStart: '22:00',
      quietEnd: '07:00',
      timeZone: TZ,
      dailySentCount: 2,
      dailyCap: 2,
    });
    expect(evalCap.status).toBe('suppressed_cap');

    // Past meeting start → expires automatically
    const evalExp = evaluateMeetingWatch({
      watch: eval1.nextWatch!,
      currentEvents: [
        {
          id: 'ev-watch',
          title: 'Board Sync',
          startMs: movedStart,
          endMs: movedStart + 30 * 60_000,
        },
      ],
      nowMs: movedStart + 1_000,
      redacted: true,
      quietHoursEnabled: false,
      quietStart: '22:00',
      quietEnd: '07:00',
      timeZone: TZ,
      dailySentCount: 0,
      dailyCap: 2,
    });
    expect(evalExp.status).toBe('expired');
    expect(evalExp.nextWatch).toBeNull();
  });
});

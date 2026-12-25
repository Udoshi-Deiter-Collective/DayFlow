/**
 * Section 7 Verification Gate: 50 scripted utterances covering accents, ASR fillers, noise,
 * self-corrections, similar names, "next Friday", DST transitions, empty calendars, disconnected
 * providers, overlapping meetings, precedence commands, and P0–P3 capabilities.
 *
 * Acceptance criterion: ≥ 90% reach intended result or useful clarification, with direct completion
 * reported and asserted separately so constant clarification cannot pass.
 */

import { describe, expect, it } from 'vitest';
import type { TaskCommand, TaskRecord } from '../../../content-host/task-types';
import type { HubCalendarEvent } from '../../hub/hubApi';
import type { GlanceHubSnapshot } from '../glanceHubEngine';
import {
  createInitialWearableSession,
  DEFAULT_WEARABLE_SETTINGS,
  WEARABLE_CONTRACT_VERSION,
  type WearableIntentName,
  type WearableSettings,
} from './wearableContract';
import { executeWearableTurn, type WearableExecutionContext } from './wearableExecutor';
import { countSpokenWords } from './wearableSpeechRenderer';

const BASE_NOW = Date.parse('2026-11-01T14:00:00Z'); // US DST fall-back day!
const TZ = 'America/New_York';

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

function makeGateway(initial: TaskRecord[] = []) {
  let list = [...initial];
  return {
    read: async () => list,
    run: async (cmd: TaskCommand) => {
      if (cmd.op === 'create') {
        if (!list.some((t) => t.id === cmd.task.id)) list = [...list, cmd.task];
      } else if (cmd.op === 'patch') {
        list = list.map((t) => (t.id === cmd.id ? { ...t, ...cmd.patch } : t));
      }
    },
  };
}

interface FixtureCase {
  readonly id: number;
  readonly text: string;
  readonly expectedIntent: WearableIntentName;
  readonly allowedStatuses: readonly string[];
  readonly calendarMode?: 'normal' | 'empty' | 'unavailable' | 'overlap';
  readonly withAttachment?: boolean;
  readonly attachmentText?: string;
}

const FIFTY_UTTERANCES: readonly FixtureCase[] = [
  // P0 Brief (5)
  { id: 1, text: 'Give me my Glance.', expectedIntent: 'brief', allowedStatuses: ['ok'] },
  {
    id: 2,
    text: 'uh hey glance give me my brief please',
    expectedIntent: 'brief',
    allowedStatuses: ['ok'],
  },
  {
    id: 3,
    text: 'What deserves attention right now?',
    expectedIntent: 'brief',
    allowedStatuses: ['ok'],
  },
  { id: 4, text: 'status check', expectedIntent: 'brief', allowedStatuses: ['ok'] },
  { id: 5, text: 'Give me my work brief', expectedIntent: 'brief', allowedStatuses: ['ok'] },
  // P0 Changes (5)
  { id: 6, text: 'What changed?', expectedIntent: 'changes', allowedStatuses: ['ok'] },
  { id: 7, text: 'What changed since lunch?', expectedIntent: 'changes', allowedStatuses: ['ok'] },
  {
    id: 8,
    text: 'um anything change since this morning?',
    expectedIntent: 'changes',
    allowedStatuses: ['ok'],
  },
  {
    id: 9,
    text: 'What did I miss since 2 hours ago?',
    expectedIntent: 'changes',
    allowedStatuses: ['ok'],
  },
  { id: 10, text: 'catch me up please', expectedIntent: 'changes', allowedStatuses: ['ok'] },
  // P0 Next event — normal, empty, unavailable, overlap (6)
  { id: 11, text: 'When am I due next?', expectedIntent: 'nextEvent', allowedStatuses: ['ok'] },
  { id: 12, text: "What's my next meeting?", expectedIntent: 'nextEvent', allowedStatuses: ['ok'] },
  {
    id: 13,
    text: 'up next',
    expectedIntent: 'nextEvent',
    allowedStatuses: ['ok'],
    calendarMode: 'empty',
  },
  {
    id: 14,
    text: 'When is my next call?',
    expectedIntent: 'nextEvent',
    allowedStatuses: ['unavailable'],
    calendarMode: 'unavailable',
  },
  {
    id: 15,
    text: 'When am I due next?',
    expectedIntent: 'nextEvent',
    allowedStatuses: ['needs_clarification'],
    calendarMode: 'overlap',
  },
  {
    id: 16,
    text: 'hey glance next event thanks',
    expectedIntent: 'nextEvent',
    allowedStatuses: ['ok'],
  },
  // P0 Task capture — relative, ambiguous hour, explicit AM/PM, next Friday, DST, self-correction (10)
  {
    id: 17,
    text: 'Remind me five minutes before to bring the prototype.',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 18,
    text: 'Remind me tomorrow at nine to call the printer.',
    expectedIntent: 'createTask',
    allowedStatuses: ['needs_clarification'],
  },
  {
    id: 19,
    text: 'Remind me tomorrow at 9 am to call the printer.',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 20,
    text: 'Remind me next Friday at 2pm to submit expenses.',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 21,
    text: 'Remind me in 15 minutes to check the oven.',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 22,
    text: 'Remind me tomorrow at 8 am, no make that 9 am to call Sam.',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 23,
    text: 'Add task renew passport tomorrow high priority',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 24,
    text: 'Remind me at 14:30 to send the contract',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 25,
    text: 'um set a reminder in half an hour to stretch',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  {
    id: 26,
    text: 'Remind me at noon to take lunch',
    expectedIntent: 'createTask',
    allowedStatuses: ['saved'],
  },
  // Precedence controls (6)
  { id: 27, text: 'Stop', expectedIntent: 'stop', allowedStatuses: ['ok'] },
  { id: 28, text: 'Cancel', expectedIntent: 'cancel', allowedStatuses: ['ok'] },
  { id: 29, text: 'Repeat', expectedIntent: 'repeat', allowedStatuses: ['ok', 'stale'] },
  { id: 30, text: 'More', expectedIntent: 'more', allowedStatuses: ['ok', 'stale'] },
  {
    id: 31,
    text: 'Open on phone',
    expectedIntent: 'openItem',
    allowedStatuses: ['ok', 'unavailable'],
  },
  { id: 32, text: 'Undo', expectedIntent: 'undo', allowedStatuses: ['ok', 'stale'] },
  // P1 Notes, Meeting prep, Priority, Scope, Spotify, Focus (10)
  {
    id: 33,
    text: 'Save a note for the studio project.',
    expectedIntent: 'saveNote',
    allowedStatuses: ['needs_clarification'],
  },
  {
    id: 34,
    text: 'Save a note for the studio project: order matte paper.',
    expectedIntent: 'saveNote',
    allowedStatuses: ['saved'],
  },
  {
    id: 35,
    text: 'Give me thirty seconds on my next meeting.',
    expectedIntent: 'meetingPrep',
    allowedStatuses: ['ok'],
  },
  {
    id: 36,
    text: 'Why did that move up?',
    expectedIntent: 'explainPriority',
    allowedStatuses: ['ok'],
  },
  { id: 37, text: 'Only show work', expectedIntent: 'scopeFilter', allowedStatuses: ['ok'] },
  { id: 38, text: 'Pause Spotify.', expectedIntent: 'spotifyControl', allowedStatuses: ['ok'] },
  { id: 39, text: "What's playing?", expectedIntent: 'spotifyStatus', allowedStatuses: ['ok'] },
  {
    id: 40,
    text: 'Skip track on Spotify',
    expectedIntent: 'spotifyControl',
    allowedStatuses: ['ok'],
  },
  {
    id: 41,
    text: 'Give me 20 minutes of focus.',
    expectedIntent: 'focusTimer',
    allowedStatuses: ['saved'],
  },
  {
    id: 42,
    text: 'Focus for thirty minutes',
    expectedIntent: 'focusTimer',
    allowedStatuses: ['saved'],
  },
  // P2 Photo drafts, whiteboard, reading, running late (6)
  {
    id: 43,
    text: 'Save this event.',
    expectedIntent: 'photoEventDraft',
    allowedStatuses: ['needs_review'],
    withAttachment: true,
    attachmentText: 'Design Demo Night\nNov 12, 2026\n6:30 pm\nVenue: Foundry Studio',
  },
  {
    id: 44,
    text: 'Pull out my action items.',
    expectedIntent: 'photoActionItems',
    allowedStatuses: ['needs_review'],
    withAttachment: true,
    attachmentText: '- Review Q4 budget\n- Send prototype specs to Alex',
  },
  {
    id: 45,
    text: 'Read the next step.',
    expectedIntent: 'readNextStep',
    allowedStatuses: ['ok'],
    withAttachment: true,
    attachmentText: '1. Preheat oven to 375.\n2. Whisk eggs and flour.',
  },
  {
    id: 46,
    text: 'Previous step',
    expectedIntent: 'readNextStep',
    allowedStatuses: ['ok', 'unavailable'],
  },
  {
    id: 47,
    text: "Tell them I'm running late.",
    expectedIntent: 'runningLateDraft',
    allowedStatuses: ['needs_review'],
  },
  {
    id: 48,
    text: 'Let them know I am 15 minutes late',
    expectedIntent: 'runningLateDraft',
    allowedStatuses: ['needs_review'],
  },
  // P3 Watcher & Display card (2)
  {
    id: 49,
    text: 'Only tell me if my next meeting changes.',
    expectedIntent: 'watchNextMeeting',
    allowedStatuses: ['saved'],
  },
  {
    id: 50,
    text: 'Show the next two things.',
    expectedIntent: 'displayCard',
    allowedStatuses: ['ok'],
  },
];

describe('Section 7 — 50-utterance scripted verification corpus', () => {
  it('reaches ≥ 90% intended result or useful clarification with high direct completion and ≤ 25 words', async () => {
    expect(FIFTY_UTTERANCES.length).toBe(50);

    const settings: WearableSettings = {
      ...DEFAULT_WEARABLE_SETTINGS,
      enabled: true,
      photoCaptureEnabled: true,
      proactiveAlertsEnabled: true,
      audioRouteConfirmed: true,
      confirmedRouteKind: 'paired_headset',
    };

    const normalEvents: HubCalendarEvent[] = [
      {
        id: 'ev-1',
        title: 'Design Review',
        start: new Date(BASE_NOW + 25 * 60_000).toISOString(),
        end: new Date(BASE_NOW + 55 * 60_000).toISOString(),
        allDay: false,
        location: '',
        url: '',
        meetingUrl: '',
        source: 'google',
        organizer: 'alex@example.com',
      },
    ];
    const overlapEvents: HubCalendarEvent[] = [
      {
        id: 'ev-a',
        title: 'Review',
        start: new Date(BASE_NOW + 20 * 60_000).toISOString(),
        end: new Date(BASE_NOW + 60 * 60_000).toISOString(),
        allDay: false,
        location: '',
        url: '',
        meetingUrl: '',
        source: 'google',
      },
      {
        id: 'ev-b',
        title: 'Call',
        start: new Date(BASE_NOW + 35 * 60_000).toISOString(),
        end: new Date(BASE_NOW + 70 * 60_000).toISOString(),
        allDay: false,
        location: '',
        url: '',
        meetingUrl: '',
        source: 'google',
      },
    ];

    const spotifyDeps = {
      fetchStatus: async () => ({
        configured: true,
        connected: true,
        displayName: 'Sam',
        email: null,
        product: 'premium' as const,
        avatarUrl: null,
        canStream: true,
      }),
      fetchPlayback: async () => ({
        ok: true as const,
        data: {
          active: true,
          isPlaying: true,
          progressMs: 10_000,
          shuffleState: false,
          repeatState: 'off' as const,
          timestamp: BASE_NOW,
          item: {
            id: 'trk-1',
            uri: 'spotify:track:1',
            kind: 'track' as const,
            name: 'Daybreak',
            artists: ['Nora'],
            albumName: 'Morning',
            albumArtUrl: null,
            durationMs: 180_000,
            explicit: false,
            externalUrl: null,
          },
          device: {
            id: 'dev-1',
            name: 'Pixel Phone',
            type: 'Smartphone',
            isActive: true,
            isRestricted: false,
            supportsVolume: true,
            volumePercent: 70,
          },
          isSaved: false,
          product: 'premium' as const,
        },
      }),
      fetchDevices: async () => ({
        ok: true as const,
        data: [
          {
            id: 'dev-1',
            name: 'Pixel Phone',
            type: 'Smartphone',
            isActive: true,
            isRestricted: false,
            supportsVolume: true,
            volumePercent: 70,
          },
        ],
      }),
      pause: async () => ({ ok: true as const, data: { ok: true as const } }),
      play: async () => ({ ok: true as const, data: { ok: true as const } }),
      next: async () => ({ ok: true as const, data: { ok: true as const } }),
      previous: async () => ({ ok: true as const, data: { ok: true as const } }),
    };

    let passed = 0;
    let directCompleted = 0;
    let clarified = 0;
    const storage = makeMemoryStorage();

    for (const item of FIFTY_UTTERANCES) {
      const mode = item.calendarMode ?? 'normal';
      const hubSnapshot: GlanceHubSnapshot = {
        accountKey: 'acct-test',
        fetchedAt: BASE_NOW,
        events: mode === 'overlap' ? overlapEvents : mode === 'normal' ? normalEvents : [],
        emails: [],
        unreadMailCount: 2,
        assignments: [],
        github: [],
        slack: [],
        teams: [],
        sources:
          mode === 'unavailable'
            ? [{ source: 'Google Calendar', status: 'unavailable', fetchedAt: BASE_NOW }]
            : [{ source: 'Google Calendar', status: 'ok', fetchedAt: BASE_NOW }],
      };

      const ctx: WearableExecutionContext = {
        accountScope: 'acct-test',
        signedIn: true,
        accessToken: 'tok-valid',
        privacyCurtain: false,
        route: 'paired_headset',
        settings,
        activeScenario: 'work',
        entries: [],
        hubSnapshot,
        facts: [],
        waitingOn: [],
        tasksGateway: makeGateway(),
        notebookGateway: {
          listPages: async () => [{ id: 'p-1', title: 'Studio Project' }],
          createPage: async ({ title }) => ({ id: `page-${item.id}`, title }),
        },
        spotifyDeps,
        storage,
        nowMs: () => BASE_NOW + item.id * 1_000,
      };

      const session = createInitialWearableSession({
        sessionId: `sess-${item.id}`,
        accountScope: 'acct-test',
        source: 'paired_headset',
        route: 'paired_headset',
      });

      const { result } = await executeWearableTurn(
        {
          version: WEARABLE_CONTRACT_VERSION,
          source: 'paired_headset',
          sessionId: session.sessionId,
          turnId: `t-${item.id}`,
          operationId: `op-${item.id}`,
          text: item.text,
          ...(item.withAttachment
            ? {
                attachmentRef: {
                  id: `att-${item.id}`,
                  mimeType: 'image/jpeg',
                  byteLength: 2048,
                  extractedText: item.attachmentText ?? '',
                  exifStripped: true,
                  consentConfirmed: true,
                  keepOriginal: false,
                  sourceKind: 'fixture',
                },
              }
            : {}),
          locale: 'en-US',
          timeZone: TZ,
          capturedAtMs: BASE_NOW + item.id * 1_000,
          isFinal: true,
        },
        session,
        ctx,
      );

      expect(countSpokenWords(result.spoken)).toBeLessThanOrEqual(25);

      const okIntent = result.intent === item.expectedIntent;
      const okStatus = item.allowedStatuses.includes(result.status);
      if (okIntent && okStatus) {
        passed += 1;
        if (result.status === 'needs_clarification') clarified += 1;
        else directCompleted += 1;
      }
    }

    const passRate = passed / FIFTY_UTTERANCES.length;
    const directRate = directCompleted / FIFTY_UTTERANCES.length;

    // Gate: ≥ 90% pass overall AND direct completion reported & asserted separately (≥ 80%).
    expect(passRate).toBeGreaterThanOrEqual(0.9);
    expect(directRate).toBeGreaterThanOrEqual(0.8);
    expect(clarified).toBeGreaterThanOrEqual(3); // Ambiguous hour, overlap, and note-body actually clarify!
  });
});

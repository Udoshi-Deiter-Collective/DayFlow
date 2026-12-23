import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildGlanceContextPacket,
  buildOfflineChiefOfStaffBrief,
  clearHubSnapshotCache,
  hydrateHubSnapshot,
  MAX_LIVE_CONTEXT_BYTES,
  MAX_TEXT_CONTEXT_BYTES,
  promptNeedsHubContext,
} from './glanceHubEngine';

describe('glanceHubEngine — intent gating, bounded hydration & Privacy Curtain allowlist', () => {
  beforeEach(() => {
    clearHubSnapshotCache();
  });

  it('skips Hub calls for pure local prompts and hydrates only for Hub/Chief-of-Staff queries', () => {
    expect(promptNeedsHubContext('What timers are running?')).toBe(false);
    expect(promptNeedsHubContext('switch to work')).toBe(false);
    expect(promptNeedsHubContext('/weather')).toBe(false);
    expect(promptNeedsHubContext('add task buy milk')).toBe(false);

    expect(promptNeedsHubContext('/brief')).toBe(true);
    expect(promptNeedsHubContext('What is next on my calendar today?')).toBe(true);
    expect(promptNeedsHubContext('Summarize my unread emails')).toBe(true);
    expect(promptNeedsHubContext('Any GitHub PR reviews waiting on me?')).toBe(true);
  });

  it('enforces per-source timeouts and marks timed-out providers explicitly unavailable', async () => {
    const neverResolves = () => new Promise<never>(() => {});
    const snap = await hydrateHubSnapshot({
      accountKey: 'acct-a',
      accessToken: 'tok-a',
      timeoutMs: 30,
      deps: {
        fetchGoogleHubStatus: vi.fn(async () => ({
          configured: true,
          connected: true,
          email: 'user@example.com',
          calendar: true,
          gmail: true,
          gmailFull: false,
          gmailSend: false,
          drive: false,
          classroom: false,
        })),
        fetchGoogleCalendarEvents: vi.fn(async () => [
          {
            id: 'raw-google-id-999999',
            title: 'Design Review',
            start: '2026-12-23T15:00:00Z',
            end: '2026-12-23T16:00:00Z',
            allDay: false,
            source: 'google' as const,
            location: 'Zoom',
            url: 'https://calendar.google.com/event/123',
            meetingUrl: 'https://zoom.us/j/123',
            attendees: [],
          },
        ]),
        fetchGoogleGmailSummary: vi.fn(neverResolves),
        fetchMicrosoftHubStatus: vi.fn(neverResolves),
        fetchImapHubStatus: vi.fn(async () => ({
          configured: false,
          connected: false,
          accounts: [],
        })),
        fetchCanvasHubStatus: vi.fn(async () => ({
          configured: false,
          connected: false,
          domain: null,
          userName: null,
        })),
        fetchSlackHubStatus: vi.fn(async () => ({
          configured: false,
          connected: false,
          teamName: null,
          userName: null,
        })),
        fetchGithubHubStatus: vi.fn(async () => ({
          configured: false,
          connected: false,
          login: null,
          includePrivateRepos: false,
        })),
        loadIcsSubscriptions: vi.fn(() => []),
      },
    });

    expect(snap.events).toHaveLength(1);
    expect(snap.sources.find((s) => s.source === 'Google Calendar')?.status).toBe('ok');
    expect(snap.sources.find((s) => s.source === 'Gmail')?.status).toBe('unavailable');
    expect(snap.sources.find((s) => s.source === 'Microsoft 365')?.status).toBe('unavailable');

    const packet = buildGlanceContextPacket({
      localeName: 'NYC',
      weatherSummary: '44F Clear',
      scenarios: ['work'],
      focusedWatchName: null,
      watches: [],
      tasks: [],
      waitingOn: [],
      timers: [],
      facts: [],
      hubSignals: [],
      hubSnapshot: snap,
      privacyCurtain: false,
      timeZone: 'America/New_York',
    });

    expect(packet.hasHubContext).toBe(true);
    expect(packet.context).toContain('<untrusted_hub_data');
    expect(packet.context).toContain('UNAVAILABLE');
    expect(packet.context).toContain('Gmail (timed out)');
    expect(packet.context).toContain('Microsoft 365 (timed out)');
    expect(packet.context).toContain('Timezone: America/New_York');
    // Uses short client alias e1 and never leaks raw provider ID
    expect(packet.context).toContain('- e1 [Google] Design Review');
    expect(packet.context).not.toContain('raw-google-id-999999');
  });

  it('enforces a strict positive allowlist when Privacy Curtain is active', () => {
    const packet = buildGlanceContextPacket({
      localeName: 'NYC',
      weatherSummary: '44F Clear',
      scenarios: ['work'],
      focusedWatchName: 'Markets',
      watches: [
        { name: 'BTC Portfolio', kind: 'Fintech', tier: 'Hero', headline: 'Portfolio up $120,000' },
        { name: 'Transit', kind: 'Local', tier: 'Mid', headline: 'A train on schedule' },
      ],
      tasks: [
        { id: 't1', text: 'Wire $50,000 to escrow', priority: 'high', done: false, createdAt: 1 },
      ],
      waitingOn: [
        { id: 'w1', person: 'Lawyer', item: 'Acquisition NDA', status: 'open', createdAt: 1 },
      ],
      timers: [],
      facts: [{ id: 'f1', category: 'VIP', text: 'CEO Jane Doe', createdAt: 1 }],
      hubSignals: [
        {
          id: 's1',
          name: 'Inbox',
          kind: 'Mail',
          source: 'gmail',
          mode: 'Alert me' as const,
          urgent: true,
          updateCount: 1,
          latestAt: 1,
          headline: 'Confidential merger terms',
          dek: 'Private email preview',
          age: '1m',
          whyHint: 'VIP',
        },
      ],
      hubSnapshot: null,
      privacyCurtain: true,
      timeZone: 'America/New_York',
    });

    expect(packet.hasHubContext).toBe(false);
    expect(packet.sourceBadges).toEqual([]);
    expect(packet.context).toContain('Privacy Curtain: ACTIVE');
    expect(packet.context).toContain('A train on schedule');
    // Zero sensitive data crosses the prompt boundary
    expect(packet.context).not.toContain('$120,000');
    expect(packet.context).not.toContain('$50,000');
    expect(packet.context).not.toContain('Acquisition NDA');
    expect(packet.context).not.toContain('Jane Doe');
    expect(packet.context).not.toContain('Confidential merger terms');
  });

  it('keeps serialized context strictly inside byte budgets without slicing lines', () => {
    const hugeEvents = Array.from({ length: 120 }, (_, i) => ({
      id: `id-${i}`,
      title: `Very long meeting title number ${i} ${'x'.repeat(90)}`,
      start: '2026-12-23T15:00:00Z',
      end: '2026-12-23T16:00:00Z',
      allDay: false,
      source: 'google' as const,
      location: '',
      url: 'https://calendar.google.com/event',
      meetingUrl: '',
      attendees: [],
    }));
    const packetText = buildGlanceContextPacket({
      localeName: 'NYC',
      weatherSummary: '44F',
      scenarios: ['work'],
      focusedWatchName: null,
      watches: [],
      tasks: Array.from({ length: 50 }, (_, i) => ({
        id: `t-${i}`,
        text: `Task ${i} ${'y'.repeat(120)}`,
        priority: 'normal' as const,
        done: false,
        createdAt: i,
      })),
      waitingOn: [],
      timers: [],
      facts: [],
      hubSignals: [],
      hubSnapshot: {
        accountKey: 'a',
        fetchedAt: Date.now(),
        events: hugeEvents,
        emails: [],
        unreadMailCount: 0,
        assignments: [],
        github: [],
        slack: [],
        teams: [],
        sources: [{ source: 'Google Calendar', status: 'ok', fetchedAt: Date.now() }],
      },
      privacyCurtain: false,
      maxBytes: MAX_TEXT_CONTEXT_BYTES,
    });
    expect(packetText.byteLength).toBeLessThanOrEqual(MAX_TEXT_CONTEXT_BYTES);

    const packetLive = buildGlanceContextPacket({
      localeName: 'NYC',
      weatherSummary: '44F',
      scenarios: ['work'],
      focusedWatchName: null,
      watches: [],
      tasks: [],
      waitingOn: [],
      timers: [],
      facts: [],
      hubSignals: [],
      hubSnapshot: null,
      privacyCurtain: false,
      maxBytes: MAX_LIVE_CONTEXT_BYTES,
    });
    expect(packetLive.byteLength).toBeLessThanOrEqual(MAX_LIVE_CONTEXT_BYTES);
  });

  it('produces deterministic offline Chief-of-Staff brief honoring Privacy Curtain', () => {
    const masked = buildOfflineChiefOfStaffBrief({
      localeName: 'NYC',
      weatherSummary: '44F Clear',
      watches: [{ name: 'Crypto', kind: 'Fintech', tier: 'Hero', headline: 'BTC $95k' }],
      tasks: [],
      waitingOn: [],
      hubSnapshot: null,
      privacyCurtain: true,
    });
    expect(masked).toContain('Privacy Curtain active');
    expect(masked).not.toContain('BTC $95k');
  });
});

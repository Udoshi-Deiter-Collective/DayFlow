import { describe, expect, it, vi } from 'vitest';
import { emptyWeatherSnapshot, normalizeLocale } from '../api/newsApi';
import { DEFAULT_SATELLITES } from '../state/satellitesStore';
import {
  applyDirectUserActions,
  applyModelActions,
  type GlanceActionHandlers,
} from './glanceActions';
import { buildGlanceContextPacket } from './glanceHubEngine';
import { exportIcsEvents, parseDateTimeHint, parseIcsEvents } from './glanceIcs';
import { type LocalBrainContext, runGlanceLocalBrain } from './glanceLocalBrain';
import {
  computeProactiveHint,
  detectPatternAnomalies,
  isQuietHoursNow,
  recordOrbitVisit,
  recordSessionStart,
  summarizePatterns,
} from './glancePatterns';
import { defaultGlancePatterns, defaultGlanceStore, normalizeGlanceStore } from './glanceStore';

function makeContext(overrides: Partial<LocalBrainContext> = {}): LocalBrainContext {
  const store = defaultGlanceStore();
  return {
    store,
    tasks: [],
    ownerName: 'Sanjay Udoshi',
    localeName: 'New York',
    weather: {
      ...emptyWeatherSnapshot(normalizeLocale({ name: 'New York' }), 'imperial'),
      temp: 46,
      condition: 'Partly cloudy',
    },
    entries: [],
    focusedEntry: null,
    satellites: DEFAULT_SATELLITES,
    anomalies: [],
    hubSnapshot: null,
    privacyCurtain: false,
    relayEnabled: false,
    liveVoiceReady: false,
    googleConnected: false,
    nowMs: new Date('2026-12-23T09:00:00Z').getTime(),
    ...overrides,
  };
}

describe('glanceLocalBrain — natural conversation & Alpha parity', () => {
  it('greets by first name and responds naturally to conversational queries', () => {
    const hi = runGlanceLocalBrain('good morning', makeContext());
    expect(hi.matched).toBe(true);
    expect(hi.reply).toContain('Sanjay');

    const who = runGlanceLocalBrain('who are you?', makeContext());
    expect(who.matched).toBe(true);
    expect(who.reply).toContain('Glance');
  });

  it('parses natural-language tasks, waiting-on, agenda, memory facts, and custom routines', () => {
    const task = runGlanceLocalBrain('add task Renew passport tomorrow high', makeContext());
    expect(task.actions[0]?.type).toBe('add_task');
    expect(task.actions[0]?.target).toContain('Renew passport');
    expect(task.actions[0]?.target).toContain('high');

    const wait = runGlanceLocalBrain('waiting on Alex for Q3 slides', makeContext());
    expect(wait.actions[0]).toEqual({ type: 'add_waiting_on', target: 'Alex | Q3 slides' });

    const sched = runGlanceLocalBrain('schedule Deep work tomorrow 2pm', makeContext());
    expect(sched.actions[0]?.type).toBe('add_agenda_event');
    expect(sched.actions[0]?.target).toContain('Deep work');

    const fact = runGlanceLocalBrain('remember that I prefer window seats', makeContext());
    expect(fact.actions[0]).toEqual({
      type: 'save_fact',
      target: 'Travel | I prefer window seats',
    });

    const routine = runGlanceLocalBrain(
      'create routine Morning: switch to work, focus mode',
      makeContext(),
    );
    expect(routine.createdRoutine?.name).toBe('Morning');
    expect(routine.createdRoutine?.steps.length).toBe(2);
  });

  it('routes board control, drafts, and city weather switching', () => {
    const cityWx = runGlanceLocalBrain('weather in Tokyo', makeContext());
    expect(cityWx.actions.map((a) => a.type)).toEqual(['set_city', 'open_orbit']);
    expect(cityWx.actions[0]?.target).toBe('Tokyo');

    const draft = runGlanceLocalBrain('draft an email about Q4 roadmap', makeContext());
    expect(draft.drafts?.[0]?.kind).toBe('email');
    expect(draft.drafts?.[0]?.subject).toContain('Q4 roadmap');

    const openSite = runGlanceLocalBrain('open GitHub', makeContext());
    expect(openSite.actions[0]).toEqual({ type: 'open_site', target: 'GitHub' });
  });

  it('asks Web vs Desktop first time for Claude, Codex, Antigravity, VS Code & Word and remembers preferences', () => {
    for (const [phrase, expectedId] of [
      ['Hey Glance - Open Claude', 'claude'],
      ['open Codex', 'codex'],
      ['launch Antigravity', 'antigravity'],
      ['open VS Code', 'vscode'],
      ['Hey Glance, open Word', 'word'],
    ] as const) {
      const first = runGlanceLocalBrain(phrase, makeContext());
      expect(first.matched).toBe(true);
      expect(first.actions).toEqual([]);
      expect(first.appChoice?.appId).toBe(expectedId);
      expect(first.appChoice?.desktopUri).toBeTruthy();
      expect(first.appChoice?.webUrl).toMatch(/^https:\/\//);
    }

    // Explicit mode bypasses prompt immediately
    const webExplicit = runGlanceLocalBrain('open Claude web', makeContext());
    expect(webExplicit.actions[0]).toEqual({ type: 'open_app', target: 'claude|web' });

    // Saved preference launches immediately without asking again
    const base = defaultGlanceStore();
    const withSavedPrefs = {
      ...base,
      prefs: {
        ...base.prefs,
        appLaunchPrefs: { antigravity: 'desktop' as const, codex: 'web' as const },
      },
    };
    const agy = runGlanceLocalBrain('open Antigravity', makeContext({ store: withSavedPrefs }));
    expect(agy.appChoice).toBeUndefined();
    expect(agy.actions[0]).toEqual({ type: 'open_app', target: 'antigravity|desktop' });

    const codex = runGlanceLocalBrain('open Codex', makeContext({ store: withSavedPrefs }));
    expect(codex.actions[0]).toEqual({ type: 'open_app', target: 'codex|web' });

    // Natural preference registration
    const savePref = runGlanceLocalBrain('always open VS Code on desktop', makeContext());
    expect(savePref.actions[0]).toEqual({ type: 'set_app_pref', target: 'vscode|desktop' });

    // LLM-emitted open_app requires human confirmation (prompt-injection gate)
    const onOpenApp = vi.fn(() => [{ label: 'Claude (Desktop)', appId: 'claude' }]);
    const modelRes = applyModelActions(
      defaultGlanceStore(),
      [{ type: 'open_app', target: 'claude|desktop' }],
      {
        currentAppearance: 'dark',
        onSwitchScenario: vi.fn(),
        onSetPreset: vi.fn(),
        onToggleAppearance: vi.fn(),
        onRunRoutine: vi.fn(() => ''),
        onOpenApp,
      },
    );
    expect(onOpenApp).not.toHaveBeenCalled();
    expect(modelRes.proposals).toHaveLength(1);
    expect(modelRes.proposals[0]?.actionType).toBe('open_app');
  });

  it('executes extended board actions while preserving model security policy', () => {
    const onOpenSite = vi.fn(() => ({ label: 'GitHub', href: 'https://github.com/' }));
    const onToggleTicker = vi.fn();
    const onTogglePrivacy = vi.fn();
    const handlers: GlanceActionHandlers = {
      currentAppearance: 'dark',
      currentTickerEnabled: true,
      onSwitchScenario: vi.fn(),
      onSetPreset: vi.fn(),
      onToggleAppearance: vi.fn(),
      onRunRoutine: vi.fn(() => 'Ran'),
      onOpenSite,
      onToggleTicker,
      onTogglePrivacy,
    };

    // Model-emitted actions: safe open_site + toggle_ticker run, toggle_privacy blocked
    const modelRes = applyModelActions(
      defaultGlanceStore(),
      [
        { type: 'open_site', target: 'GitHub' },
        { type: 'toggle_ticker', target: 'off' },
        { type: 'toggle_privacy', target: 'off' },
      ],
      handlers,
    );
    expect(onOpenSite).toHaveBeenCalledWith('GitHub');
    expect(onToggleTicker).toHaveBeenCalledWith('off');
    expect(onTogglePrivacy).not.toHaveBeenCalled();
    expect(modelRes.blockedCount).toBe(1);
    expect(modelRes.actionPills.some((p) => p.href === 'https://github.com/')).toBe(true);

    // Direct user command CAN toggle privacy
    applyDirectUserActions(
      defaultGlanceStore(),
      [{ type: 'toggle_privacy', target: 'toggle' }],
      handlers,
    );
    expect(onTogglePrivacy).toHaveBeenCalledTimes(1);
  });

  it('parses natural-language volume commands, clamps store volume, and invokes onSetVolume', () => {
    expect(normalizeGlanceStore({ prefs: { volume: 1.8 } }).prefs.volume).toBe(1);
    expect(normalizeGlanceStore({ prefs: { volume: -0.4 } }).prefs.volume).toBe(0);
    expect(normalizeGlanceStore({ prefs: { volume: 0.456 } }).prefs.volume).toBe(0.46);
    expect(normalizeGlanceStore({}).prefs.volume).toBe(1);

    const set50 = runGlanceLocalBrain('set volume to 50%', makeContext());
    expect(set50.matched).toBe(true);
    expect(set50.actions[0]).toEqual({ type: 'set_volume', target: '0.5' });

    const louder = runGlanceLocalBrain('turn volume up', makeContext());
    expect(louder.actions[0]).toEqual({ type: 'set_volume', target: '+0.2' });

    const quieter = runGlanceLocalBrain('quieter', makeContext());
    expect(quieter.actions[0]).toEqual({ type: 'set_volume', target: '-0.2' });

    const onSetVolume = vi.fn();
    const handlers: GlanceActionHandlers = {
      currentAppearance: 'dark',
      onSwitchScenario: vi.fn(),
      onSetPreset: vi.fn(),
      onToggleAppearance: vi.fn(),
      onRunRoutine: vi.fn(() => ''),
      onSetVolume,
    };

    const start = {
      ...defaultGlanceStore(),
      prefs: { ...defaultGlanceStore().prefs, volume: 0.5, autoSpeak: false },
    };
    const upRes = applyDirectUserActions(start, [{ type: 'set_volume', target: '+0.2' }], handlers);
    expect(upRes.nextStore.prefs.volume).toBe(0.7);
    expect(upRes.nextStore.prefs.autoSpeak).toBe(true);
    expect(onSetVolume).toHaveBeenLastCalledWith(0.7);

    const downRes = applyDirectUserActions(
      upRes.nextStore,
      [{ type: 'set_volume', target: '-0.2' }],
      handlers,
    );
    expect(downRes.nextStore.prefs.volume).toBe(0.5);
    expect(onSetVolume).toHaveBeenLastCalledWith(0.5);
  });

  it('is context-aware across Hub screens, writes Hub Notebook pages & tasks, and respects Privacy Curtain', () => {
    const hubSurface = {
      active: true,
      screen: 'mail' as const,
      screenLabel: 'Hub · Mail Studio',
      mailFolder: 'inbox',
      selectedEmail: {
        id: 'em-1',
        subject: 'Q4 Board Deck Review',
        from: 'maya@acme.com',
        snippet: 'Please share updated revenue projections before Thursday.',
        source: 'gmail',
      },
      notebookPageTitles: ['Q4 Strategy', 'Standup Notes'],
      counts: {
        unreadMail: 4,
        todayEvents: 3,
        openTasks: 6,
        dueTasks: 2,
        notebookPages: 9,
        driveFiles: 12,
      },
    };

    const where = runGlanceLocalBrain('what am I looking at', makeContext({ hubSurface }));
    expect(where.matched).toBe(true);
    expect(where.reply).toContain('Hub · Mail Studio');
    expect(where.reply).toContain('Q4 Board Deck Review');

    const takeNotes = runGlanceLocalBrain('take notes on this', makeContext({ hubSurface }));
    expect(takeNotes.actions[0]?.type).toBe('create_notebook_page');
    expect(takeNotes.actions[0]?.target).toContain('Q4 Board Deck Review');

    const taskFromEmail = runGlanceLocalBrain(
      'create task from this email',
      makeContext({ hubSurface }),
    );
    expect(taskFromEmail.actions[0]?.type).toBe('add_task');
    expect(taskFromEmail.actions[0]?.target).toContain('Q4 Board Deck Review');

    const switchNb = runGlanceLocalBrain('open notebook', makeContext({ hubSurface }));
    expect(switchNb.actions[0]).toEqual({ type: 'switch_hub_tab', target: 'notebook' });

    const newPage = runGlanceLocalBrain(
      'write a note about Release Checklist: verify perf budgets',
      makeContext({ hubSurface }),
    );
    expect(newPage.actions[0]).toEqual({
      type: 'create_notebook_page',
      target: 'Release Checklist | verify perf budgets',
    });

    const onCreateNotebookPage = vi.fn();
    const onSwitchHubTab = vi.fn(() => true);
    const exec = applyDirectUserActions(
      defaultGlanceStore(),
      [
        { type: 'create_notebook_page', target: 'Release Checklist | verify perf budgets' },
        { type: 'switch_hub_tab', target: 'notebook' },
      ],
      {
        currentAppearance: 'dark',
        onSwitchScenario: vi.fn(),
        onSetPreset: vi.fn(),
        onToggleAppearance: vi.fn(),
        onRunRoutine: vi.fn(() => ''),
        onCreateNotebookPage,
        onSwitchHubTab,
      },
    );
    expect(onCreateNotebookPage).toHaveBeenCalledWith('Release Checklist', 'verify perf budgets');
    expect(onSwitchHubTab).toHaveBeenCalledWith('notebook');
    expect(exec.actionPills.some((p) => p.hubTab === 'notebook')).toBe(true);

    // Context packet includes Active Hub Screen when unmasked, and strictly redacts under Privacy Curtain
    const visiblePacket = buildGlanceContextPacket({
      localeName: 'New York',
      weatherSummary: '46°F, Clear',
      scenarios: ['work'],
      focusedWatchName: null,
      watches: [],
      tasks: [],
      waitingOn: [],
      timers: [],
      facts: [],
      hubSignals: [],
      hubSnapshot: null,
      hubSurface,
      privacyCurtain: false,
    });
    expect(visiblePacket.context).toContain('Active Hub Screen:');
    expect(visiblePacket.context).toContain('Q4 Board Deck Review');

    const privatePacket = buildGlanceContextPacket({
      localeName: 'New York',
      weatherSummary: '46°F, Clear',
      scenarios: ['work'],
      focusedWatchName: null,
      watches: [],
      tasks: [],
      waitingOn: [],
      timers: [],
      facts: [],
      hubSignals: [],
      hubSnapshot: null,
      hubSurface,
      privacyCurtain: true,
    });
    expect(privatePacket.context).not.toContain('Q4 Board Deck Review');
    expect(privatePacket.context).not.toContain('Active Hub Screen:');
  });
});

describe('glanceIcs & glancePatterns', () => {
  it('parses natural dates and round-trips RFC 5545 .ics files', () => {
    const base = new Date('2026-12-23T12:00:00Z').getTime();
    const hint = parseDateTimeHint('in 2 hours', 60, base);
    expect(hint).toBe('2026-12-23T14:00:00.000Z');

    const ics = exportIcsEvents([
      {
        id: 'ag-1',
        title: 'Design Sync',
        when: 'Tomorrow 2:00 PM',
        start: '2026-12-24T19:00:00.000Z',
        end: '2026-12-24T20:00:00.000Z',
        location: 'Room 4',
        source: 'local',
      },
    ]);
    const parsed = parseIcsEvents(ics);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]?.title).toBe('Design Sync');
    expect(parsed[0]?.location).toBe('Room 4');
    expect(parsed[0]?.source).toBe('ics');
  });

  it('tracks sessions, quiet hours, anomalies, and proactive hints', () => {
    const morning = new Date('2026-12-23T08:30:00').getTime();
    let pat = defaultGlancePatterns(morning);
    pat = recordSessionStart(pat, true, morning);
    pat = recordOrbitVisit(pat, 'tech', 'Tech & AI', true, true, morning);

    const summary = summarizePatterns(pat, { tech: 'Tech & AI' }, morning);
    expect(summary.sessions).toBe(1);
    expect(summary.topOrbits[0]?.name).toBe('Tech & AI');

    const night = new Date('2026-12-23T23:15:00').getTime();
    expect(
      isQuietHoursNow({ quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' }, night),
    ).toBe(true);
    expect(
      isQuietHoursNow({ quietEnabled: true, quietStart: '22:00', quietEnd: '07:00' }, morning),
    ).toBe(false);

    const anomalies = detectPatternAnomalies({
      patterns: { ...pat, baselines: { tempEma: 40, marketDeltaEma: {} } },
      temp: 60,
      unitSymbol: '°F',
      condition: 'Clear',
      privacyCurtain: false,
    });
    expect(anomalies.length).toBe(1);

    const hint = computeProactiveHint({
      patterns: pat,
      tasks: [],
      anomalies,
      activeScenario: 'work',
      privacyCurtain: false,
      quietNow: false,
      nowMs: morning,
    });
    expect(hint?.urgent).toBe(true);
    expect(hint?.prompt).toBe('/anomalies');
  });
});

import { describe, expect, it, vi } from 'vitest';
import { emptyWeatherSnapshot, normalizeLocale } from '../api/newsApi';
import { DEFAULT_SATELLITES } from '../state/satellitesStore';
import {
  applyDirectUserActions,
  applyModelActions,
  type GlanceActionHandlers,
} from './glanceActions';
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
import { defaultGlancePatterns, defaultGlanceStore } from './glanceStore';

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

import { describe, expect, it } from 'vitest';
import { WEATHER_DAY_NAME } from '../board/watchBindings';
import type { PromotedHubSignal } from '../hub/hubSalience';
import { buildBoardCandidates, partitionRanked } from './boardCandidates';
import { alphaStubBoardEngine } from './boardEnginePort';
import {
  assembleEntries,
  buildHubEntries,
  buildStoriesByWatch,
  DEFAULT_WATCHES,
  LEGACY_WEATHER_NAME,
  renameWeatherWatch,
  type WorkspaceWatch,
} from './boardModel';

const NOW = 1_781_524_800_000;

const WEATHER = {
  temp: 20,
  feelsLike: 19,
  unitSymbol: '°C',
  condition: 'Clear',
  precipPct: 5,
  isLive: false,
} as unknown as Parameters<typeof buildStoriesByWatch>[0]['weather'];

const SIGNAL: PromotedHubSignal = {
  id: 'hub-meeting-up-next',
  name: 'Up next meeting',
  kind: 'Tech & work',
  source: 'Google Calendar',
  mode: 'Alert me',
  urgent: true,
  updateCount: 1,
  latestAt: NOW,
  whyHint: 'Starts in 5 min',
  headline: 'Design review',
  dek: 'Starts in 5 min · Room 4',
  age: 'now',
  url: 'https://meet.example.org/x',
};

describe('D-32: Weather & day', () => {
  it('names the default Weather Watch "Weather & day"', () => {
    expect(DEFAULT_WATCHES.find((w) => w.id === 'weather')?.name).toBe(WEATHER_DAY_NAME);
  });

  it('renames only the untouched legacy name, one way', () => {
    const legacy: WorkspaceWatch = {
      id: 'weather',
      name: LEGACY_WEATHER_NAME,
      kind: 'Weather',
      source: 'Open-Meteo',
      mode: 'Daily brief',
    };
    expect(renameWeatherWatch(legacy).name).toBe(WEATHER_DAY_NAME);
    const custom = { ...legacy, name: 'My sky' };
    expect(renameWeatherWatch(custom)).toBe(custom);
    const other = { ...legacy, id: 'area-3' };
    expect(renameWeatherWatch(other)).toBe(other);
    const renamed = renameWeatherWatch(legacy);
    expect(renameWeatherWatch(renamed)).toBe(renamed);
  });
});

describe('Hub entries and entry assembly', () => {
  it('masks Hub headline and dek under the Privacy Curtain', () => {
    const masked = buildHubEntries([SIGNAL], true).storiesById.get(SIGNAL.id)?.[0];
    expect(masked?.headline).toBe('••••');
    expect(masked?.dek).toBe('Masked by Privacy Curtain');
    const open = buildHubEntries([SIGNAL], false).storiesById.get(SIGNAL.id)?.[0];
    expect(open?.headline).toBe('Design review');
    expect(open?.url).toBe(SIGNAL.url);
  });

  it('assembles visible and shelved entries, Hub signals included, each shelved one with a reason', () => {
    const watches = DEFAULT_WATCHES.map((w) => (w.id === 'world' ? { ...w, paused: true } : w));
    const stories = buildStoriesByWatch({
      watches,
      liveFeeds: [],
      weather: WEATHER,
      localeName: 'New York City',
      now: NOW,
    });
    const set = buildBoardCandidates({
      watches,
      storiesByWatch: stories,
      mutedUntil: {},
      essentialOnly: false,
      scenarioWatchIds: null,
      boardKey: 'all',
      now: NOW,
      hubSignals: [SIGNAL],
    });
    const partition = partitionRanked(set, alphaStubBoardEngine.rank(set.rank, { now: NOW }));
    const { entries, shelvedEntries } = assembleEntries(
      partition,
      watches,
      stories,
      buildHubEntries([SIGNAL], false),
    );
    expect(entries).toHaveLength(13);
    expect(entries.some((e) => e.watch.id === SIGNAL.id)).toBe(true);
    expect(shelvedEntries.map((e) => [e.watch.id, e.shelfReason])).toEqual([['world', 'paused']]);
    expect(entries.every((e) => e.leadStory !== null)).toBe(true);
    expect(entries.find((e) => e.watch.id === 'weather')?.watch.name).toBe(WEATHER_DAY_NAME);
  });
});

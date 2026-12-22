import { describe, expect, it } from 'vitest';
import { emptyWeatherSnapshot, PRESET_LOCALES } from '../api/newsApi';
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
  loadPersistedBoard,
  renameWeatherWatch,
  type WorkspaceWatch,
} from './boardModel';
import { STORAGE_KEYS, type StorageLike, WorkspaceStorage } from './storage';

const NOW = 1_781_524_800_000;

const WEATHER = {
  temp: 20,
  feelsLike: 19,
  unitSymbol: '°C' as const,
  condition: 'Clear',
  precipPct: 5,
  hourly6: [],
  hourly24: [],
  isLive: true,
  status: 'live' as const,
};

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

describe('Live feeds & account-scoped location persistence', () => {
  it('reloads saved chosen location & units for the selected account scope and upgrades legacy watches', () => {
    const map = new Map<string, string>();
    const backend: StorageLike = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    };
    const store = new WorkspaceStorage(backend);
    store.selectAccount('acct-loc-test');
    store.setJson(STORAGE_KEYS.board, {
      city: 'geo:30.27,-97.74',
      locale: {
        id: 'geo:30.27,-97.74',
        presetKey: null,
        name: 'Austin',
        admin1: 'Texas',
        country: 'United States',
        countryCode: 'US',
        latitude: 30.27,
        longitude: -97.74,
        timezone: 'America/Chicago',
      },
      units: 'imperial',
      localeUpdatedAt: 1_780_000_000_000,
      w: [
        { id: '0', name: 'Live music', kind: 'Music', source: 'Instagram', mode: 'Alert me' },
        { id: 'solana', name: 'Solana', kind: 'Fintech', source: 'GitHub', mode: 'Daily brief' },
      ],
    });

    const loaded = loadPersistedBoard(store);
    expect(loaded.locale.name).toBe('Austin');
    expect(loaded.locale.latitude).toBe(30.27);
    expect(loaded.units).toBe('imperial');
    expect(loaded.localeUpdatedAt).toBe(1_780_000_000_000);
    expect(loaded.w.find((w) => w.id === '0')?.desk).toBe('music');
    expect(loaded.w.find((w) => w.id === 'solana')?.desk).toBe('solana');

    // Switching back to guest never leaks the signed-in account's saved location
    store.selectAccount(null);
    expect(loadPersistedBoard(store).locale.name).toBe('New York City');
  });

  it('never emits synthetic sample stories or synthetic 34°F fallback weather', () => {
    const loadingWeather = emptyWeatherSnapshot(PRESET_LOCALES.nyc, 'imperial', 'loading');
    expect(loadingWeather.temp).toBeNull();
    expect(loadingWeather.hourly6).toEqual([]);

    const stories = buildStoriesByWatch({
      watches: DEFAULT_WATCHES,
      liveFeeds: [
        {
          topic: 'markets',
          source: 'Polymarket · Live',
          beat: 'Active 24h prediction markets',
          entries: [
            {
              title: 'Live Market Odds Test',
              url: 'https://polymarket.com/event/test',
              date: NOW - 120_000,
              excerpt: 'Yes 61% · No 39%',
            },
          ],
        },
      ],
      weather: loadingWeather,
      localeName: 'Austin',
      now: NOW,
    });

    expect(stories.get('2')?.[0]?.headline).toBe('Live Market Odds Test');
    expect(stories.get('2')?.[0]?.isLive).toBe(true);
    expect(stories.get('weather')?.[0]?.headline).toBe('Syncing live weather…');
    expect(stories.get('weather')?.[0]?.headline).not.toContain('34');
    expect(stories.get('0')?.[0]?.headline).not.toContain('Nova Nights');
    expect(stories.get('3')?.[0]?.headline).not.toContain('Maya');
  });
});

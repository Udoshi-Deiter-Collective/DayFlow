export type WeatherUnits = 'auto' | 'imperial' | 'metric';

export interface WorkspaceLocale {
  readonly id: string;
  readonly presetKey: 'nyc' | 'chicago' | 'sf' | null;
  readonly name: string;
  readonly admin1?: string;
  readonly country?: string;
  readonly countryCode?: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly timezone?: string;
}

export const PRESET_LOCALES: Record<'nyc' | 'chicago' | 'sf', WorkspaceLocale> = {
  nyc: {
    id: 'nyc',
    presetKey: 'nyc',
    name: 'New York City',
    admin1: 'New York',
    country: 'United States',
    countryCode: 'US',
    latitude: 40.71,
    longitude: -74.01,
    timezone: 'America/New_York',
  },
  chicago: {
    id: 'chicago',
    presetKey: 'chicago',
    name: 'Chicago',
    admin1: 'Illinois',
    country: 'United States',
    countryCode: 'US',
    latitude: 41.88,
    longitude: -87.63,
    timezone: 'America/Chicago',
  },
  sf: {
    id: 'sf',
    presetKey: 'sf',
    name: 'San Francisco',
    admin1: 'California',
    country: 'United States',
    countryCode: 'US',
    latitude: 37.77,
    longitude: -122.42,
    timezone: 'America/Los_Angeles',
  },
};

export function normalizeLocale(input: unknown): WorkspaceLocale {
  if (typeof input === 'string') {
    const key = input.trim().toLowerCase();
    if (key === 'chicago') return PRESET_LOCALES.chicago;
    if (key === 'sf') return PRESET_LOCALES.sf;
    return PRESET_LOCALES.nyc;
  }
  if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    const preset = obj['presetKey'];
    if (preset === 'nyc' || preset === 'chicago' || preset === 'sf') {
      return PRESET_LOCALES[preset];
    }
    if (
      typeof obj['id'] === 'string' &&
      typeof obj['name'] === 'string' &&
      typeof obj['latitude'] === 'number' &&
      typeof obj['longitude'] === 'number'
    ) {
      return {
        id: obj['id'],
        presetKey: null,
        name: obj['name'],
        ...(typeof obj['admin1'] === 'string' ? { admin1: obj['admin1'] } : {}),
        ...(typeof obj['country'] === 'string' ? { country: obj['country'] } : {}),
        ...(typeof obj['countryCode'] === 'string' ? { countryCode: obj['countryCode'] } : {}),
        latitude: obj['latitude'],
        longitude: obj['longitude'],
        ...(typeof obj['timezone'] === 'string' ? { timezone: obj['timezone'] } : {}),
      };
    }
  }
  return PRESET_LOCALES.nyc;
}

export function effectiveWeatherUnits(
  locale: WorkspaceLocale,
  units: WeatherUnits,
): 'imperial' | 'metric' {
  if (units === 'imperial' || units === 'metric') return units;
  return locale.countryCode === 'US' ? 'imperial' : 'metric';
}

export interface LiveFeedEntry {
  readonly title: string;
  readonly url: string;
  readonly date: number | null;
  readonly image?: string;
  readonly excerpt?: string;
}

export interface LiveFeedGroup {
  readonly topic: string;
  readonly source: string;
  readonly beat: string;
  readonly entries: readonly LiveFeedEntry[];
}

export interface WeatherHourSlot {
  readonly label: string;
  readonly temp: number;
  readonly precipPct: number;
}

export interface LiveWeatherSnapshot {
  readonly temp: number | null;
  readonly feelsLike: number | null;
  readonly condition: string;
  readonly precipPct: number | null;
  readonly unitSymbol: '°F' | '°C';
  readonly hourly6: readonly WeatherHourSlot[];
  readonly hourly24: readonly WeatherHourSlot[];
  readonly isLive: boolean;
  readonly status: 'loading' | 'live' | 'unavailable';
}

export function formatWeatherTemp(
  weather: Pick<LiveWeatherSnapshot, 'temp' | 'unitSymbol'>,
): string {
  return weather.temp === null ? `--${weather.unitSymbol}` : `${weather.temp}${weather.unitSymbol}`;
}

function weatherLabelFromCode(code: number): string {
  if (code === 0) return 'Clear';
  if (code <= 3) return 'Partly cloudy';
  if (code <= 48) return 'Fog';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  return 'Storms';
}

export function emptyWeatherSnapshot(
  locale: WorkspaceLocale,
  units: WeatherUnits,
  status: 'loading' | 'unavailable' = 'loading',
): LiveWeatherSnapshot {
  const eff = effectiveWeatherUnits(locale, units);
  return {
    temp: null,
    feelsLike: null,
    condition: status === 'loading' ? 'Syncing live weather…' : 'Live weather unavailable',
    precipPct: null,
    unitSymbol: eff === 'metric' ? '°C' : '°F',
    hourly6: [],
    hourly24: [],
    isLive: false,
    status,
  };
}

/**
 * Fetches live RSS & Polymarket groups from `/alpha/news` (served by `apps/web/server.mjs` and Vite `alphaNews`).
 */
export async function fetchLiveNews(
  locale: WorkspaceLocale,
  signal?: AbortSignal,
  customTopics?: ReadonlyArray<{ readonly id: string; readonly name: string }>,
): Promise<readonly LiveFeedGroup[]> {
  const params = new URLSearchParams();
  params.set('city', locale.presetKey ?? locale.id);
  if (!locale.presetKey) {
    params.set('q', locale.name);
    if (locale.countryCode) params.set('cc', locale.countryCode);
  }
  if (customTopics && customTopics.length > 0) {
    const encoded = customTopics
      .slice(0, 6)
      .map((t) => `${t.id}:${t.name.replace(/\|/g, ' ').trim()}`)
      .filter((s) => s.length > 2)
      .join('|');
    if (encoded) params.set('custom', encoded);
  }
  const response = await fetch(`/alpha/news?${params.toString()}`, {
    headers: { Accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) {
    throw new Error(`News feed failed (${response.status})`);
  }
  const data = (await response.json()) as unknown;
  return Array.isArray(data) ? (data as LiveFeedGroup[]) : [];
}

/**
 * Fetches keyless weather directly from Open-Meteo with graceful fallback.
 */
export async function fetchLiveWeather(
  locale: WorkspaceLocale,
  units: WeatherUnits,
  signal?: AbortSignal,
): Promise<LiveWeatherSnapshot> {
  const eff = effectiveWeatherUnits(locale, units);
  const tempUnit = eff === 'metric' ? 'celsius' : 'fahrenheit';
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${locale.latitude}&longitude=${locale.longitude}` +
    `&current=temperature_2m,apparent_temperature,weather_code,precipitation_probability` +
    `&hourly=temperature_2m,precipitation_probability&forecast_hours=24&temperature_unit=${tempUnit}&timezone=auto`;

  const response = await fetch(url, { ...(signal ? { signal } : {}) });
  if (!response.ok) {
    throw new Error(`Weather request failed (${response.status})`);
  }
  const payload = (await response.json()) as {
    current?: {
      temperature_2m?: number;
      apparent_temperature?: number;
      weather_code?: number;
      precipitation_probability?: number;
    };
    hourly?: {
      time?: string[];
      temperature_2m?: number[];
      precipitation_probability?: number[];
    };
  };

  const temps = payload.hourly?.temperature_2m ?? [];
  const precips = payload.hourly?.precipitation_probability ?? [];
  const times = payload.hourly?.time ?? [];
  const formatHour = (iso: string | undefined, idx: number): string => {
    if (idx === 0) return 'Now';
    if (!iso) return `+${idx}h`;
    const hour = Number(iso.slice(11, 13));
    if (!Number.isFinite(hour)) return `+${idx}h`;
    const h12 = hour % 12 || 12;
    return `${h12} ${hour >= 12 ? 'PM' : 'AM'}`;
  };

  const currentTemp =
    typeof payload.current?.temperature_2m === 'number' &&
    Number.isFinite(payload.current.temperature_2m)
      ? Math.round(payload.current.temperature_2m)
      : typeof temps[0] === 'number' && Number.isFinite(temps[0])
        ? Math.round(temps[0])
        : null;
  const feelsLike =
    typeof payload.current?.apparent_temperature === 'number' &&
    Number.isFinite(payload.current.apparent_temperature)
      ? Math.round(payload.current.apparent_temperature)
      : currentTemp;

  const hourly6: WeatherHourSlot[] = Array.from({ length: 6 }, (_, i) => {
    const val = temps[i] ?? currentTemp;
    return val === null || val === undefined
      ? null
      : {
          label: formatHour(times[i], i),
          temp: Math.round(val),
          precipPct: Math.round(precips[i] ?? 0),
        };
  }).filter((s): s is WeatherHourSlot => s !== null);

  const hourly24: WeatherHourSlot[] = [0, 4, 8, 12, 16, 20]
    .map((idx) => {
      const val = temps[idx] ?? currentTemp;
      return val === null || val === undefined
        ? null
        : {
            label: formatHour(times[idx], idx),
            temp: Math.round(val),
            precipPct: Math.round(precips[idx] ?? 0),
          };
    })
    .filter((s): s is WeatherHourSlot => s !== null);

  return {
    temp: currentTemp,
    feelsLike,
    condition: weatherLabelFromCode(Number(payload.current?.weather_code ?? 0)),
    precipPct: Math.round(payload.current?.precipitation_probability ?? hourly6[0]?.precipPct ?? 0),
    unitSymbol: eff === 'metric' ? '°C' : '°F',
    hourly6,
    hourly24,
    isLive: currentTemp !== null,
    status: currentTemp !== null ? 'live' : 'unavailable',
  };
}

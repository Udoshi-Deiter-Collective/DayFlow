import { PRESET_LOCALES, type WeatherUnits, type WorkspaceLocale } from '../api/newsApi';
import type { RankedWatchEntry, WorkspaceStory } from '../state/boardStore';

const IMPERIAL_COUNTRIES = new Set(['US', 'BS', 'BZ', 'KY', 'LR', 'PW', 'FM', 'MH']);

export function defaultUnitsForCountry(countryCode: string | undefined): WeatherUnits {
  return IMPERIAL_COUNTRIES.has((countryCode ?? 'US').toUpperCase()) ? 'imperial' : 'metric';
}

export const OFFLINE_LOCALES: readonly WorkspaceLocale[] = [
  PRESET_LOCALES.nyc,
  PRESET_LOCALES.chicago,
  PRESET_LOCALES.sf,
  {
    id: 'geo:40.44,-80',
    presetKey: null,
    name: 'Pittsburgh',
    admin1: 'Pennsylvania',
    country: 'United States',
    countryCode: 'US',
    latitude: 40.44,
    longitude: -80.0,
    timezone: 'America/New_York',
  },
  {
    id: 'geo:12.97,77.59',
    presetKey: null,
    name: 'Bengaluru',
    admin1: 'Karnataka',
    country: 'India',
    countryCode: 'IN',
    latitude: 12.97,
    longitude: 77.59,
    timezone: 'Asia/Kolkata',
  },
  {
    id: 'geo:51.51,-0.13',
    presetKey: null,
    name: 'London',
    admin1: 'England',
    country: 'United Kingdom',
    countryCode: 'GB',
    latitude: 51.51,
    longitude: -0.13,
    timezone: 'Europe/London',
  },
  {
    id: 'geo:43.65,-79.38',
    presetKey: null,
    name: 'Toronto',
    admin1: 'Ontario',
    country: 'Canada',
    countryCode: 'CA',
    latitude: 43.65,
    longitude: -79.38,
    timezone: 'America/Toronto',
  },
  {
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
  {
    id: 'geo:47.61,-122.33',
    presetKey: null,
    name: 'Seattle',
    admin1: 'Washington',
    country: 'United States',
    countryCode: 'US',
    latitude: 47.61,
    longitude: -122.33,
    timezone: 'America/Los_Angeles',
  },
  {
    id: 'geo:35.68,139.69',
    presetKey: null,
    name: 'Tokyo',
    admin1: 'Tokyo',
    country: 'Japan',
    countryCode: 'JP',
    latitude: 35.68,
    longitude: 139.69,
    timezone: 'Asia/Tokyo',
  },
];

export async function searchLocations(query: string): Promise<readonly WorkspaceLocale[]> {
  const q = query.trim().toLowerCase();
  if (!q) return OFFLINE_LOCALES;
  const offlineMatches = OFFLINE_LOCALES.filter(
    (loc) =>
      loc.name.toLowerCase().includes(q) ||
      (loc.admin1 ?? '').toLowerCase().includes(q) ||
      (loc.country ?? '').toLowerCase().includes(q),
  );
  if (q.length < 2) return offlineMatches;
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
    const res = await fetch(url);
    if (!res.ok) return offlineMatches;
    const json = (await res.json()) as {
      results?: Array<{
        name?: string;
        admin1?: string;
        country?: string;
        country_code?: string;
        latitude?: number;
        longitude?: number;
        timezone?: string;
      }>;
    };
    const remote: WorkspaceLocale[] = [];
    for (const r of json.results ?? []) {
      if (
        typeof r.name !== 'string' ||
        typeof r.latitude !== 'number' ||
        typeof r.longitude !== 'number'
      ) {
        continue;
      }
      const lat = Math.round(r.latitude * 100) / 100;
      const lon = Math.round(r.longitude * 100) / 100;
      remote.push({
        id: `geo:${lat},${lon}`,
        presetKey: null,
        name: r.name,
        admin1: r.admin1 ?? '',
        country: r.country ?? '',
        countryCode: (r.country_code ?? '').toUpperCase(),
        latitude: lat,
        longitude: lon,
        timezone: r.timezone ?? 'UTC',
      });
    }
    const merged = [...offlineMatches];
    for (const item of remote) {
      if (
        !merged.some(
          (m) =>
            m.name.toLowerCase() === item.name.toLowerCase() && m.countryCode === item.countryCode,
        )
      ) {
        merged.push(item);
      }
    }
    return merged.slice(0, 10);
  } catch {
    return offlineMatches;
  }
}

export function buildDailyBriefMarkdown(params: {
  readonly localeName: string;
  readonly weatherLine: string;
  readonly entries: readonly RankedWatchEntry[];
  readonly bookmarks: readonly WorkspaceStory[];
  readonly privacyOn: boolean;
}): string {
  const dateStr = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
  const lines: string[] = [
    `# DayFlow Daily Brief — ${dateStr}`,
    '',
    `**Location:** ${params.localeName} · **Weather:** ${params.weatherLine}`,
    '',
    '## Ranked Highlights',
  ];
  for (const entry of params.entries.slice(0, 8)) {
    const headline = entry.leadStory?.headline ?? 'Quiet watch — no new updates yet.';
    const safeHeadline =
      params.privacyOn && entry.watch.kind === 'Fintech'
        ? '•••• (masked by Privacy Curtain)'
        : headline;
    lines.push(
      `- **${entry.watch.name}** (${entry.rankItem.tier}) — ${safeHeadline}${entry.leadStory?.url ? ` ([source](${entry.leadStory.url}))` : ''}`,
    );
    lines.push(`  - _Why:_ ${entry.rankItem.whySummary}`);
  }
  if (params.bookmarks.length > 0) {
    lines.push('', '## Saved Bookmarks');
    for (const b of params.bookmarks) {
      lines.push(`- **${b.watchName}:** ${b.headline}`);
    }
  }
  return lines.join('\n');
}

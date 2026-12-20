/**
 * Locale sync for the device-direct day-0 sources (Pitfall 12). The curated defaults are seeded
 * for London; without this, a user in New York gets a "Weather & day" Watch describing London.
 * When the workspace locale changes (wired, debounced, in 05-11), the Open-Meteo forecast, the
 * local solar/lunar ephemeris and the nager.date holidays sources are retargeted to the new place.
 *
 * Only the three curated defaults are touched, found by their stable `config.defaultKey` prefix; a
 * user-added source and the NASA feed are never rewritten, and a tombstoned (removed) default stays
 * as the user left it. User coordinates become fetch URLs, so they are range-checked here and every
 * endpoint passes the registry's https guard before it is written (T-05-08-03). The sync is
 * idempotent: a source already describing the target place is not written at all.
 */

import { holidaysUrl, openMeteoForecastUrl, utcYearOf } from './default-sources.js';
import type { Registry } from './registry.js';
import type { SourceRow } from './scheduler.js';

/** The place the device-direct sources should describe. */
export interface LocaleTarget {
  readonly latitude: number;
  readonly longitude: number;
  /**
   * ISO 3166-1 alpha-2 code (e.g. 'US'). Map from `WorkspaceLocale.countryCode`, not `.country`
   * (which is a display name). Absent or malformed → holidays are left unchanged.
   */
  readonly country?: string;
  /** Display name for the weather source's `config.city` (e.g. 'New York'). */
  readonly name?: string;
}

const COUNTRY_CODE = /^[A-Z]{2}$/;
const OPEN_METEO_PREFIX = 'default:open-meteo:';
const SOLAR_LUNAR_PREFIX = 'default:solar-lunar:';
const HOLIDAYS_PREFIX = 'default:holidays:';

/** A planned retarget, or null when the source already describes the target place. */
interface Retarget {
  readonly endpoint: string | null;
  readonly patch: Record<string, unknown>;
}

const validCoords = (locale: LocaleTarget): boolean =>
  Number.isFinite(locale.latitude) &&
  Number.isFinite(locale.longitude) &&
  Math.abs(locale.latitude) <= 90 &&
  Math.abs(locale.longitude) <= 180;

const defaultKeyOf = (source: SourceRow): string => {
  const key = source.config?.['defaultKey'];
  return typeof key === 'string' ? key : '';
};

const recordAt = (
  config: Record<string, unknown> | undefined,
  key: string,
): Record<string, unknown> => {
  const value = config?.[key];
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
};

const planWeather = (source: SourceRow, locale: LocaleTarget): Retarget | null => {
  const endpoint = openMeteoForecastUrl(locale.latitude, locale.longitude);
  const current = recordAt(source.config, 'city');
  // The name comes only from the target: keeping 'London' on New York coordinates would mislabel it.
  const { name } = locale;
  const city = {
    ...(name === undefined ? {} : { name }),
    latitude: locale.latitude,
    longitude: locale.longitude,
  };
  const unchanged =
    source.endpoint === endpoint &&
    current['name'] === city.name &&
    current['latitude'] === city.latitude &&
    current['longitude'] === city.longitude;
  // lastPolledAtMs null → the new place is due on the next scheduler tick, not after the old cadence.
  return unchanged ? null : { endpoint, patch: { city, lastPolledAtMs: null } };
};

const planSky = (source: SourceRow, locale: LocaleTarget): Retarget | null => {
  const unchanged =
    source.config?.['latitude'] === locale.latitude &&
    source.config?.['longitude'] === locale.longitude;
  return unchanged
    ? null
    : {
        endpoint: null,
        patch: { latitude: locale.latitude, longitude: locale.longitude, lastPolledAtMs: null },
      };
};

const planHolidays = (source: SourceRow, locale: LocaleTarget, nowMs: number): Retarget | null => {
  const { country } = locale;
  if (country === undefined || !COUNTRY_CODE.test(country)) return null;
  if (source.config?.['country'] === country) return null;
  // The scheduler re-derives the year at poll time from `country` (WR-11); the endpoint written
  // here keeps the persisted row consistent for the inspector.
  return {
    endpoint: holidaysUrl(utcYearOf(nowMs), country),
    patch: { country, lastPolledAtMs: null },
  };
};

const planFor = (source: SourceRow, locale: LocaleTarget, nowMs: number): Retarget | null => {
  const key = defaultKeyOf(source);
  if (key.startsWith(OPEN_METEO_PREFIX)) return planWeather(source, locale);
  if (key.startsWith(SOLAR_LUNAR_PREFIX)) return planSky(source, locale);
  if (key.startsWith(HOLIDAYS_PREFIX)) return planHolidays(source, locale, nowMs);
  return null;
};

/**
 * Retarget the curated device-direct sources to `locale`. Returns how many sources were written.
 * Out-of-range coordinates write nothing; a refused endpoint skips that source only.
 */
export const syncLocaleSources = async (
  registry: Registry,
  locale: LocaleTarget,
  nowMs: number,
): Promise<{ updated: number }> => {
  if (!validCoords(locale)) return { updated: 0 };
  const sources = await registry.listSources();
  let updated = 0;
  for (const source of sources) {
    if (source.status === 'removed') continue;
    const plan = planFor(source, locale, nowMs);
    if (plan === null) continue;
    const result = await registry.retargetSource(source.id, plan.endpoint, plan.patch);
    if (result.ok) updated += 1;
  }
  return { updated };
};

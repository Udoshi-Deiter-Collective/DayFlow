import { normalizeLocale, type WeatherUnits, type WorkspaceLocale } from '../api/newsApi';

export interface SyncedLocalePayload {
  readonly locale: WorkspaceLocale;
  readonly units: WeatherUnits;
  readonly updatedAt: number;
}

function isValidUnits(val: unknown): val is WeatherUnits {
  return val === 'auto' || val === 'imperial' || val === 'metric';
}

export async function fetchSyncedLocale(
  accessToken: string | null,
): Promise<SyncedLocalePayload | null> {
  if (!accessToken) return null;
  try {
    const res = await fetch('/v1/preferences/locale', {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: 'include',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      locale?: unknown;
      units?: unknown;
      updatedAt?: unknown;
    };
    if (!data.locale || typeof data.locale !== 'object') return null;
    const locale = normalizeLocale(data.locale);
    const units: WeatherUnits = isValidUnits(data.units) ? data.units : 'auto';
    const updatedAt =
      typeof data.updatedAt === 'number' && Number.isFinite(data.updatedAt) && data.updatedAt > 0
        ? data.updatedAt
        : 1;
    return { locale, units, updatedAt };
  } catch {
    return null;
  }
}

export async function pushSyncedLocale(
  accessToken: string | null,
  payload: SyncedLocalePayload,
): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const res = await fetch('/v1/preferences/locale', {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: 'include',
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

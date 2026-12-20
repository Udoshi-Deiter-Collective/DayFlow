import { STORAGE_KEYS, workspaceStorage } from './storage';

export type SatellitePlaneName = 'Social & video' | 'Banking & fintech' | 'Feeds' | 'Work & tools';

export interface SatelliteLink {
  readonly name: string;
  readonly url: string;
  readonly plane: SatellitePlaneName;
}

export const DEFAULT_SATELLITES: readonly SatelliteLink[] = [
  { name: 'X', url: 'https://x.com/home', plane: 'Social & video' },
  { name: 'Instagram', url: 'https://www.instagram.com/', plane: 'Social & video' },
  { name: 'YouTube', url: 'https://www.youtube.com/feed/subscriptions', plane: 'Social & video' },
  { name: 'Facebook', url: 'https://www.facebook.com/', plane: 'Social & video' },
  { name: 'LinkedIn', url: 'https://www.linkedin.com/feed/', plane: 'Social & video' },
  { name: 'PayPal', url: 'https://www.paypal.com/', plane: 'Banking & fintech' },
  { name: 'Venmo', url: 'https://venmo.com/', plane: 'Banking & fintech' },
  { name: 'Chase', url: 'https://www.chase.com/', plane: 'Banking & fintech' },
  { name: 'Coinbase', url: 'https://www.coinbase.com/', plane: 'Banking & fintech' },
  { name: 'Feedly', url: 'https://feedly.com/', plane: 'Feeds' },
  { name: 'Reddit', url: 'https://www.reddit.com/', plane: 'Feeds' },
  { name: 'Substack', url: 'https://substack.com/home', plane: 'Feeds' },
  { name: 'GitHub', url: 'https://github.com/', plane: 'Work & tools' },
  { name: 'Gmail', url: 'https://mail.google.com/', plane: 'Work & tools' },
  { name: 'Calendar', url: 'https://calendar.google.com/', plane: 'Work & tools' },
  { name: 'Slack', url: 'https://app.slack.com/', plane: 'Work & tools' },
  { name: 'Wikipedia', url: 'https://en.wikipedia.org/', plane: 'Work & tools' },
];

export const SATELLITE_LIMIT = 24;

export function inferPlane(url: string): SatellitePlaneName {
  const lower = url.toLowerCase();
  if (/x\.com|instagram|youtube|facebook|linkedin|tiktok|twitch/.test(lower)) {
    return 'Social & video';
  }
  if (/paypal|venmo|chase|coinbase|stripe|schwab|fidelity|bank/.test(lower)) {
    return 'Banking & fintech';
  }
  if (/feedly|reddit|substack|hackernews|ycombinator|medium|arstechnica/.test(lower)) {
    return 'Feeds';
  }
  return 'Work & tools';
}

/** Validate a custom satellite URL: HTTPS only, no embedded username/password credentials. */
export function validateCustomSatellite(rawName: string, rawUrl: string): SatelliteLink | null {
  const name = rawName.trim().slice(0, 28);
  if (!name) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
  return {
    name,
    url: parsed.toString(),
    plane: inferPlane(parsed.toString()),
  };
}

function normalizeEntry(raw: unknown): SatelliteLink | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj['name'] === 'string' ? obj['name'].trim() : '';
  const url = typeof obj['url'] === 'string' ? obj['url'].trim() : '';
  if (!name || !url) return null;
  const validated = validateCustomSatellite(name, url);
  if (!validated) return null;
  const plane = obj['plane'];
  if (
    plane === 'Social & video' ||
    plane === 'Banking & fintech' ||
    plane === 'Feeds' ||
    plane === 'Work & tools'
  ) {
    return { ...validated, plane };
  }
  return validated;
}

/**
 * Loads user satellite links from `df_alpha_satellites_v2`, falling back to legacy
 * `df_alpha_satellites_v1` (and default presets if empty/absent).
 */
export function loadSatellites(): readonly SatelliteLink[] {
  const v2 = workspaceStorage.getJson<unknown>(STORAGE_KEYS.satellites, null);
  if (Array.isArray(v2)) {
    const cleaned = v2.map(normalizeEntry).filter((x): x is SatelliteLink => x !== null);
    if (cleaned.length > 0 || v2.length === 0) {
      return cleaned.slice(0, SATELLITE_LIMIT);
    }
  }
  const v1 = workspaceStorage.getJson<unknown>(STORAGE_KEYS.satellitesLegacy, null);
  if (Array.isArray(v1)) {
    const cleaned = v1.map(normalizeEntry).filter((x): x is SatelliteLink => x !== null);
    if (cleaned.length > 0) {
      workspaceStorage.setJson(STORAGE_KEYS.satellites, cleaned);
      return cleaned.slice(0, SATELLITE_LIMIT);
    }
  }
  return DEFAULT_SATELLITES;
}

export function saveSatellites(links: readonly SatelliteLink[]): void {
  workspaceStorage.setJson(STORAGE_KEYS.satellites, links.slice(0, SATELLITE_LIMIT));
}

import { RelayApiError, relayClient } from '../api/relayClient';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export interface GoogleHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
  readonly calendar: boolean;
  readonly gmail: boolean;
  readonly drive: boolean;
  readonly classroom: boolean;
}

export interface MicrosoftHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
  readonly mail: boolean;
  readonly calendar: boolean;
  readonly drive: boolean;
  readonly teams: boolean;
}

export interface HubTeamsChat {
  readonly id: string;
  readonly title: string;
  readonly preview: string;
  readonly sender: string;
  readonly updatedAt: string;
  readonly url: string;
  readonly source: 'teams';
}

export interface CanvasHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly domain: string | null;
  readonly userName: string | null;
}

export interface SlackHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly teamName: string | null;
  readonly userName: string | null;
}

export interface HubSlackMention {
  readonly id: string;
  readonly channel: string;
  readonly sender: string;
  readonly text: string;
  readonly timestamp: string;
  readonly url: string;
  readonly source: 'slack';
}

export interface GithubHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly login: string | null;
  readonly includePrivateRepos: boolean;
}

export interface HubGithubItem {
  readonly id: string;
  readonly kind: 'review' | 'assigned' | 'notification';
  readonly repo: string;
  readonly title: string;
  readonly number: number | null;
  readonly updatedAt: string;
  readonly url: string;
}

export interface HubEmailItem {
  readonly id: string;
  readonly from: string;
  readonly subject: string;
  readonly date: string;
  readonly snippet: string;
  readonly source: 'gmail' | 'outlook';
  readonly url: string;
}

export interface HubCalendarEvent {
  readonly id: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly location: string;
  readonly url: string;
  readonly meetingUrl: string;
  readonly source: 'google' | 'microsoft' | 'ics';
  readonly feedLabel?: string;
}

export interface HubDriveFile {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly modifiedTime: string;
  readonly url: string;
  readonly owner: string;
  readonly source: 'google-drive' | 'onedrive';
}

export interface HubAssignment {
  readonly id: string;
  readonly courseName: string;
  readonly title: string;
  readonly dueAt: string;
  readonly url: string;
  readonly source: 'google-classroom' | 'canvas';
}

export interface IcsSubscription {
  readonly id: string;
  readonly label: string;
  readonly url: string;
  readonly scenario: 'work' | 'school' | 'personal';
}

export const EMPTY_GOOGLE_HUB_STATUS: GoogleHubStatus = {
  configured: false,
  connected: false,
  email: null,
  calendar: false,
  gmail: false,
  drive: false,
  classroom: false,
};

export const EMPTY_MICROSOFT_HUB_STATUS: MicrosoftHubStatus = {
  configured: false,
  connected: false,
  email: null,
  mail: false,
  calendar: false,
  drive: false,
  teams: false,
};

export const EMPTY_CANVAS_HUB_STATUS: CanvasHubStatus = {
  configured: true,
  connected: false,
  domain: null,
  userName: null,
};

export const EMPTY_SLACK_HUB_STATUS: SlackHubStatus = {
  configured: false,
  connected: false,
  teamName: null,
  userName: null,
};

export const EMPTY_GITHUB_HUB_STATUS: GithubHubStatus = {
  configured: false,
  connected: false,
  login: null,
  includePrivateRepos: false,
};

export function validateIcsSubscriptionUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (!u.hostname.includes('.')) return null;
    return u.href;
  } catch {
    return null;
  }
}

export function loadIcsSubscriptions(): readonly IcsSubscription[] {
  const raw = workspaceStorage.getJson<unknown>(STORAGE_KEYS.hubIcsFeeds, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
    .map((x) => {
      const url = typeof x['url'] === 'string' ? validateIcsSubscriptionUrl(x['url']) : null;
      const label = typeof x['label'] === 'string' ? x['label'].trim().slice(0, 48) : '';
      if (!url || !label) return null;
      const scenario: 'work' | 'school' | 'personal' =
        x['scenario'] === 'work' || x['scenario'] === 'school' ? x['scenario'] : 'personal';
      return {
        id: typeof x['id'] === 'string' ? x['id'] : `ics-${label.toLowerCase()}`,
        label,
        url,
        scenario,
      };
    })
    .filter((x): x is IcsSubscription => x !== null)
    .slice(0, 12);
}

export function saveIcsSubscriptions(list: readonly IcsSubscription[]): void {
  workspaceStorage.setJson(STORAGE_KEYS.hubIcsFeeds, list.slice(0, 12));
}

export function mergeAndSortCalendarEvents(
  lists: readonly (readonly HubCalendarEvent[])[],
): readonly HubCalendarEvent[] {
  const seen = new Set<string>();
  const merged: HubCalendarEvent[] = [];
  for (const list of lists) {
    for (const ev of list) {
      const key = `${ev.source}:${ev.id}:${ev.start}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(ev);
    }
  }
  merged.sort((a, b) => a.start.localeCompare(b.start));
  return merged;
}

export function findUpNextEvent(
  events: readonly HubCalendarEvent[],
  nowMs = Date.now(),
): HubCalendarEvent | null {
  for (const ev of events) {
    const endMs = Date.parse(ev.end || ev.start);
    if (Number.isFinite(endMs) && endMs >= nowMs - 5 * 60_000) {
      return ev;
    }
  }
  return events[0] ?? null;
}

export function formatEventTime(iso: string, allDay: boolean): string {
  if (!iso) return 'Scheduled';
  if (allDay) return `${iso} · All day`;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  return new Date(ts).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/**
 * Sends a Hub request through `relayClient`, which automatically attaches the live Bearer token
 * and runs a single-flight `/v1/auth/refresh` + retry if the 15-minute access token expired.
 * If a signed-in status probe still fails with 401 (session fully expired), retries anonymously
 * when `fallbackAnonymous` is true so `configured` stays accurate instead of falsely returning false.
 */
async function hubRequest<T>(
  path: string,
  token: string | null,
  options: {
    readonly method?: 'GET' | 'POST' | 'DELETE';
    readonly body?: unknown;
    readonly timeoutMs?: number;
    readonly fallbackAnonymous?: boolean;
  } = {},
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  const buildOpts = (skipAuthRefresh: boolean, stripAuth = false) => ({
    ...(options.method ? { method: options.method } : {}),
    ...(options.body !== undefined ? { body: options.body } : {}),
    ...(options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : {}),
    ...(stripAuth ? { headers: { Authorization: '' } } : {}),
    skipAuthRefresh,
  });
  try {
    const data = await relayClient.request<T>(path, buildOpts(!token));
    return { ok: true, data };
  } catch (err) {
    if (options.fallbackAnonymous && err instanceof RelayApiError && err.status === 401) {
      try {
        const res = await fetch(
          path,
          options.timeoutMs ? { signal: AbortSignal.timeout(options.timeoutMs) } : undefined,
        );
        if (res.ok) {
          return { ok: true, data: (await res.json()) as T };
        }
      } catch {
        /* fall through */
      }
    }
    if (err instanceof RelayApiError) {
      return { ok: false, error: err.message };
    }
    return { ok: false, error: 'Relay unreachable.' };
  }
}

export async function fetchGoogleHubStatus(token: string | null): Promise<GoogleHubStatus> {
  const res = await hubRequest<Record<string, unknown>>('/v1/integrations/google/status', token, {
    timeoutMs: 5000,
    fallbackAnonymous: true,
  });
  if (!res.ok) return EMPTY_GOOGLE_HUB_STATUS;
  const data = res.data;
  return {
    configured: Boolean(data['configured']),
    connected: Boolean(data['connected']),
    email: typeof data['email'] === 'string' ? data['email'] : null,
    calendar: Boolean(data['calendar']),
    gmail: Boolean(data['gmail']),
    drive: Boolean(data['drive']),
    classroom: Boolean(data['classroom']),
  };
}

export async function startGoogleConnect(
  token: string | null,
  opts: {
    calendar: boolean;
    gmail: boolean;
    drive: boolean;
    classroom: boolean;
    returnTo?: 'hub' | 'glance';
  },
): Promise<{ authUrl?: string; error?: string }> {
  const res = await hubRequest<{ authUrl?: string }>('/v1/integrations/google/start', token, {
    method: 'POST',
    body: opts,
  });
  if (!res.ok || !res.data.authUrl) {
    return { error: res.ok ? 'Could not start Google Workspace sign-in.' : res.error };
  }
  return { authUrl: res.data.authUrl };
}

export async function disconnectGoogle(token: string | null): Promise<boolean> {
  const res = await hubRequest<unknown>('/v1/integrations/google/disconnect', token, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function fetchGoogleGmailSummary(
  token: string | null,
): Promise<{ unreadEstimate: number; messages: readonly HubEmailItem[] }> {
  const res = await hubRequest<{
    unreadEstimate?: number;
    messages?: Array<{
      id: string;
      from: string;
      subject: string;
      date: string;
      snippet: string;
    }>;
  }>('/v1/integrations/google/gmail/summary', token, { timeoutMs: 10_000 });
  if (!res.ok) return { unreadEstimate: 0, messages: [] };
  return {
    unreadEstimate: res.data.unreadEstimate ?? 0,
    messages: (res.data.messages ?? []).map((m) => ({
      ...m,
      source: 'gmail' as const,
      url: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.id)}`,
    })),
  };
}

export async function fetchGoogleCalendarEvents(
  token: string | null,
): Promise<readonly HubCalendarEvent[]> {
  const res = await hubRequest<{
    events?: Array<{
      id: string;
      title: string;
      start: string;
      end: string;
      allDay?: boolean;
      location?: string;
      url?: string;
      meetingUrl?: string;
    }>;
  }>('/v1/integrations/google/calendar/events?days=14', token, { timeoutMs: 10_000 });
  if (!res.ok) return [];
  return (res.data.events ?? []).map((e) => ({
    id: e.id,
    title: e.title,
    start: e.start,
    end: e.end,
    allDay: Boolean(e.allDay),
    location: e.location ?? '',
    url: e.url ?? '',
    meetingUrl: e.meetingUrl ?? '',
    source: 'google' as const,
  }));
}

export async function createGoogleCalendarEvent(
  token: string | null,
  input: { summary: string; start: string; end: string; location?: string },
): Promise<{ ok: true; event: HubCalendarEvent } | { ok: false; error: string }> {
  const res = await hubRequest<{
    event?: { id: string; title: string; start: string; end: string; url?: string };
  }>('/v1/integrations/google/calendar/events', token, { method: 'POST', body: input });
  if (!res.ok || !res.data.event) {
    return { ok: false, error: res.ok ? 'Could not create calendar event.' : res.error };
  }
  return {
    ok: true,
    event: {
      id: res.data.event.id,
      title: res.data.event.title,
      start: res.data.event.start,
      end: res.data.event.end,
      allDay: false,
      location: input.location ?? '',
      url: res.data.event.url ?? '',
      meetingUrl: '',
      source: 'google',
    },
  };
}

export async function fetchGoogleDriveRecent(
  token: string | null,
): Promise<readonly HubDriveFile[]> {
  const res = await hubRequest<{ files?: HubDriveFile[] }>(
    '/v1/integrations/google/drive/recent',
    token,
    { timeoutMs: 10_000 },
  );
  return res.ok ? (res.data.files ?? []) : [];
}

export async function fetchGoogleClassroomUpcoming(
  token: string | null,
): Promise<readonly HubAssignment[]> {
  const res = await hubRequest<{ assignments?: HubAssignment[] }>(
    '/v1/integrations/google/classroom/upcoming',
    token,
    { timeoutMs: 10_000 },
  );
  return res.ok ? (res.data.assignments ?? []) : [];
}

export async function verifyIcsFeed(
  token: string | null,
  input: { url: string; label: string },
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  const res = await hubRequest<{ events?: HubCalendarEvent[] }>(
    '/v1/integrations/ics/fetch',
    token,
    {
      method: 'POST',
      body: input,
      timeoutMs: 10_000,
    },
  );
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, count: Array.isArray(res.data.events) ? res.data.events.length : 0 };
}

export async function fetchIcsFeedEvents(
  token: string | null,
  sub: IcsSubscription,
): Promise<readonly HubCalendarEvent[]> {
  const res = await hubRequest<{ events?: HubCalendarEvent[] }>(
    '/v1/integrations/ics/fetch',
    token,
    {
      method: 'POST',
      body: { url: sub.url, label: sub.label },
      timeoutMs: 10_000,
    },
  );
  return res.ok ? (res.data.events ?? []) : [];
}

export async function fetchMicrosoftHubStatus(token: string | null): Promise<MicrosoftHubStatus> {
  const res = await hubRequest<Record<string, unknown>>(
    '/v1/integrations/microsoft/status',
    token,
    { timeoutMs: 5000, fallbackAnonymous: true },
  );
  if (!res.ok) return EMPTY_MICROSOFT_HUB_STATUS;
  const data = res.data;
  return {
    configured: Boolean(data['configured']),
    connected: Boolean(data['connected']),
    email: typeof data['email'] === 'string' ? data['email'] : null,
    mail: Boolean(data['mail']),
    calendar: Boolean(data['calendar']),
    drive: Boolean(data['drive']),
    teams: Boolean(data['teams']),
  };
}

export async function startMicrosoftConnect(
  token: string | null,
  opts: { mail: boolean; calendar: boolean; drive: boolean; teams: boolean },
): Promise<{ authUrl?: string; error?: string }> {
  const res = await hubRequest<{ authUrl?: string }>('/v1/integrations/microsoft/start', token, {
    method: 'POST',
    body: opts,
  });
  if (!res.ok || !res.data.authUrl) {
    return { error: res.ok ? 'Could not start Microsoft 365 sign-in.' : res.error };
  }
  return { authUrl: res.data.authUrl };
}

export async function disconnectMicrosoft(token: string | null): Promise<boolean> {
  const res = await hubRequest<unknown>('/v1/integrations/microsoft/disconnect', token, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function fetchMicrosoftMailSummary(
  token: string | null,
): Promise<{ unreadEstimate: number; messages: readonly HubEmailItem[] }> {
  const res = await hubRequest<{
    unreadEstimate?: number;
    messages?: Array<{
      id: string;
      from: string;
      subject: string;
      date: string;
      snippet: string;
      url: string;
    }>;
  }>('/v1/integrations/microsoft/mail/summary', token, { timeoutMs: 10_000 });
  if (!res.ok) return { unreadEstimate: 0, messages: [] };
  return {
    unreadEstimate: res.data.unreadEstimate ?? 0,
    messages: (res.data.messages ?? []).map((m) => ({ ...m, source: 'outlook' as const })),
  };
}

export async function fetchMicrosoftCalendarEvents(
  token: string | null,
): Promise<readonly HubCalendarEvent[]> {
  const res = await hubRequest<{ events?: HubCalendarEvent[] }>(
    '/v1/integrations/microsoft/calendar/events?days=14',
    token,
    { timeoutMs: 10_000 },
  );
  return res.ok ? (res.data.events ?? []) : [];
}

export async function createMicrosoftCalendarEvent(
  token: string | null,
  input: {
    summary: string;
    start: string;
    end: string;
    location?: string;
    isOnlineMeeting?: boolean;
  },
): Promise<{ ok: true; event: HubCalendarEvent } | { ok: false; error: string }> {
  const res = await hubRequest<{ event?: HubCalendarEvent }>(
    '/v1/integrations/microsoft/calendar/events',
    token,
    { method: 'POST', body: input },
  );
  if (!res.ok || !res.data.event) {
    return { ok: false, error: res.ok ? 'Could not create Outlook event.' : res.error };
  }
  return { ok: true, event: res.data.event };
}

export async function fetchMicrosoftDriveRecent(
  token: string | null,
): Promise<readonly HubDriveFile[]> {
  const res = await hubRequest<{ files?: HubDriveFile[] }>(
    '/v1/integrations/microsoft/drive/recent',
    token,
    { timeoutMs: 10_000 },
  );
  return res.ok ? (res.data.files ?? []) : [];
}

export async function fetchMicrosoftTeamsSummary(
  token: string | null,
): Promise<{ available: boolean; chats: readonly HubTeamsChat[] }> {
  const res = await hubRequest<{ available?: boolean; chats?: HubTeamsChat[] }>(
    '/v1/integrations/microsoft/teams/summary',
    token,
    { timeoutMs: 10_000 },
  );
  if (!res.ok) return { available: false, chats: [] };
  return { available: Boolean(res.data.available), chats: res.data.chats ?? [] };
}

export async function fetchCanvasHubStatus(token: string | null): Promise<CanvasHubStatus> {
  const res = await hubRequest<Record<string, unknown>>('/v1/integrations/canvas/status', token, {
    timeoutMs: 5000,
    fallbackAnonymous: true,
  });
  if (!res.ok) return EMPTY_CANVAS_HUB_STATUS;
  const data = res.data;
  return {
    configured: Boolean(data['configured'] ?? true),
    connected: Boolean(data['connected']),
    domain: typeof data['domain'] === 'string' ? data['domain'] : null,
    userName: typeof data['userName'] === 'string' ? data['userName'] : null,
  };
}

export async function connectCanvas(
  token: string | null,
  input: { domain: string; accessToken: string },
): Promise<{ ok: true; domain: string; userName: string | null } | { ok: false; error: string }> {
  const res = await hubRequest<{ domain?: string; userName?: string | null }>(
    '/v1/integrations/canvas/connect',
    token,
    { method: 'POST', body: input },
  );
  if (!res.ok || !res.data.domain) {
    return { ok: false, error: res.ok ? 'Could not connect Canvas LMS.' : res.error };
  }
  return { ok: true, domain: res.data.domain, userName: res.data.userName ?? null };
}

export async function disconnectCanvas(token: string | null): Promise<boolean> {
  const res = await hubRequest<unknown>('/v1/integrations/canvas/disconnect', token, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function fetchCanvasUpcoming(token: string | null): Promise<readonly HubAssignment[]> {
  const res = await hubRequest<{ assignments?: HubAssignment[] }>(
    '/v1/integrations/canvas/upcoming',
    token,
    { timeoutMs: 10_000 },
  );
  return res.ok ? (res.data.assignments ?? []) : [];
}

export async function fetchSlackHubStatus(token: string | null): Promise<SlackHubStatus> {
  const res = await hubRequest<Record<string, unknown>>('/v1/integrations/slack/status', token, {
    timeoutMs: 5000,
    fallbackAnonymous: true,
  });
  if (!res.ok) return EMPTY_SLACK_HUB_STATUS;
  const data = res.data;
  return {
    configured: Boolean(data['configured']),
    connected: Boolean(data['connected']),
    teamName: typeof data['teamName'] === 'string' ? data['teamName'] : null,
    userName: typeof data['userName'] === 'string' ? data['userName'] : null,
  };
}

export async function startSlackConnect(
  token: string | null,
): Promise<{ authUrl?: string; error?: string }> {
  const res = await hubRequest<{ authUrl?: string }>('/v1/integrations/slack/start', token, {
    method: 'POST',
  });
  if (!res.ok || !res.data.authUrl) {
    return { error: res.ok ? 'Could not start Slack sign-in.' : res.error };
  }
  return { authUrl: res.data.authUrl };
}

export async function disconnectSlack(token: string | null): Promise<boolean> {
  const res = await hubRequest<unknown>('/v1/integrations/slack/disconnect', token, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function fetchSlackSummary(
  token: string | null,
): Promise<{ available: boolean; mentions: readonly HubSlackMention[] }> {
  const res = await hubRequest<{ available?: boolean; mentions?: HubSlackMention[] }>(
    '/v1/integrations/slack/summary',
    token,
    { timeoutMs: 10_000 },
  );
  if (!res.ok) return { available: false, mentions: [] };
  return { available: Boolean(res.data.available), mentions: res.data.mentions ?? [] };
}

export async function fetchGithubHubStatus(token: string | null): Promise<GithubHubStatus> {
  const res = await hubRequest<Record<string, unknown>>('/v1/integrations/github/status', token, {
    timeoutMs: 5000,
    fallbackAnonymous: true,
  });
  if (!res.ok) return EMPTY_GITHUB_HUB_STATUS;
  const data = res.data;
  return {
    configured: Boolean(data['configured']),
    connected: Boolean(data['connected']),
    login: typeof data['login'] === 'string' ? data['login'] : null,
    includePrivateRepos: Boolean(data['includePrivateRepos']),
  };
}

export async function startGithubConnect(
  token: string | null,
  opts: { includePrivateRepos: boolean },
): Promise<{ authUrl?: string; error?: string }> {
  const res = await hubRequest<{ authUrl?: string }>('/v1/integrations/github/start', token, {
    method: 'POST',
    body: opts,
  });
  if (!res.ok || !res.data.authUrl) {
    return { error: res.ok ? 'Could not start GitHub sign-in.' : res.error };
  }
  return { authUrl: res.data.authUrl };
}

export async function disconnectGithub(token: string | null): Promise<boolean> {
  const res = await hubRequest<unknown>('/v1/integrations/github/disconnect', token, {
    method: 'DELETE',
  });
  return res.ok;
}

export async function fetchGithubActivity(token: string | null): Promise<readonly HubGithubItem[]> {
  const res = await hubRequest<{ items?: HubGithubItem[] }>(
    '/v1/integrations/github/activity',
    token,
    { timeoutMs: 10_000 },
  );
  return res.ok ? (res.data.items ?? []) : [];
}

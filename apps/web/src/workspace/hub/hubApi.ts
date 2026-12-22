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

function authHeaders(token: string | null): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function fetchGoogleHubStatus(token: string | null): Promise<GoogleHubStatus> {
  try {
    const res = await fetch('/v1/integrations/google/status', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return EMPTY_GOOGLE_HUB_STATUS;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      configured: Boolean(data['configured']),
      connected: Boolean(data['connected']),
      email: typeof data['email'] === 'string' ? data['email'] : null,
      calendar: Boolean(data['calendar']),
      gmail: Boolean(data['gmail']),
      drive: Boolean(data['drive']),
      classroom: Boolean(data['classroom']),
    };
  } catch {
    return EMPTY_GOOGLE_HUB_STATUS;
  }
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
  try {
    const res = await fetch('/v1/integrations/google/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(opts),
    });
    const data = (await res.json().catch(() => ({}))) as {
      authUrl?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.authUrl) {
      return { error: data.error?.message ?? 'Could not start Google Workspace sign-in.' };
    }
    return { authUrl: data.authUrl };
  } catch {
    return { error: 'Relay unreachable.' };
  }
}

export async function disconnectGoogle(token: string | null): Promise<boolean> {
  try {
    const res = await fetch('/v1/integrations/google/disconnect', {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchGoogleGmailSummary(
  token: string | null,
): Promise<{ unreadEstimate: number; messages: readonly HubEmailItem[] }> {
  try {
    const res = await fetch('/v1/integrations/google/gmail/summary', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { unreadEstimate: 0, messages: [] };
    const data = (await res.json()) as {
      unreadEstimate?: number;
      messages?: Array<{
        id: string;
        from: string;
        subject: string;
        date: string;
        snippet: string;
      }>;
    };
    return {
      unreadEstimate: data.unreadEstimate ?? 0,
      messages: (data.messages ?? []).map((m) => ({
        ...m,
        source: 'gmail' as const,
        url: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.id)}`,
      })),
    };
  } catch {
    return { unreadEstimate: 0, messages: [] };
  }
}

export async function fetchGoogleCalendarEvents(
  token: string | null,
): Promise<readonly HubCalendarEvent[]> {
  try {
    const res = await fetch('/v1/integrations/google/calendar/events?days=14', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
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
    };
    return (data.events ?? []).map((e) => ({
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
  } catch {
    return [];
  }
}

export async function createGoogleCalendarEvent(
  token: string | null,
  input: { summary: string; start: string; end: string; location?: string },
): Promise<{ ok: true; event: HubCalendarEvent } | { ok: false; error: string }> {
  try {
    const res = await fetch('/v1/integrations/google/calendar/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      event?: { id: string; title: string; start: string; end: string; url?: string };
      error?: { message?: string };
    };
    if (!res.ok || !data.event) {
      return { ok: false, error: data.error?.message ?? 'Could not create calendar event.' };
    }
    return {
      ok: true,
      event: {
        id: data.event.id,
        title: data.event.title,
        start: data.event.start,
        end: data.event.end,
        allDay: false,
        location: input.location ?? '',
        url: data.event.url ?? '',
        meetingUrl: '',
        source: 'google',
      },
    };
  } catch {
    return { ok: false, error: 'Relay unreachable.' };
  }
}

export async function fetchGoogleDriveRecent(
  token: string | null,
): Promise<readonly HubDriveFile[]> {
  try {
    const res = await fetch('/v1/integrations/google/drive/recent', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { files?: HubDriveFile[] };
    return data.files ?? [];
  } catch {
    return [];
  }
}

export async function fetchGoogleClassroomUpcoming(
  token: string | null,
): Promise<readonly HubAssignment[]> {
  try {
    const res = await fetch('/v1/integrations/google/classroom/upcoming', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { assignments?: HubAssignment[] };
    return data.assignments ?? [];
  } catch {
    return [];
  }
}

export async function verifyIcsFeed(
  token: string | null,
  input: { url: string; label: string },
): Promise<{ ok: true; count: number } | { ok: false; error: string }> {
  try {
    const res = await fetch('/v1/integrations/ics/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(input),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      events?: HubCalendarEvent[];
      error?: { message?: string };
    };
    if (!res.ok) {
      return { ok: false, error: data.error?.message ?? 'Could not fetch calendar feed.' };
    }
    return { ok: true, count: Array.isArray(data.events) ? data.events.length : 0 };
  } catch {
    return { ok: false, error: 'Relay unreachable while verifying calendar feed.' };
  }
}

export async function fetchIcsFeedEvents(
  token: string | null,
  sub: IcsSubscription,
): Promise<readonly HubCalendarEvent[]> {
  try {
    const res = await fetch('/v1/integrations/ics/fetch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify({ url: sub.url, label: sub.label }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { events?: HubCalendarEvent[] };
    return data.events ?? [];
  } catch {
    return [];
  }
}

export async function fetchMicrosoftHubStatus(token: string | null): Promise<MicrosoftHubStatus> {
  try {
    const res = await fetch('/v1/integrations/microsoft/status', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return EMPTY_MICROSOFT_HUB_STATUS;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      configured: Boolean(data['configured']),
      connected: Boolean(data['connected']),
      email: typeof data['email'] === 'string' ? data['email'] : null,
      mail: Boolean(data['mail']),
      calendar: Boolean(data['calendar']),
      drive: Boolean(data['drive']),
      teams: Boolean(data['teams']),
    };
  } catch {
    return EMPTY_MICROSOFT_HUB_STATUS;
  }
}

export async function startMicrosoftConnect(
  token: string | null,
  opts: { mail: boolean; calendar: boolean; drive: boolean; teams: boolean },
): Promise<{ authUrl?: string; error?: string }> {
  try {
    const res = await fetch('/v1/integrations/microsoft/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(opts),
    });
    const data = (await res.json().catch(() => ({}))) as {
      authUrl?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.authUrl) {
      return { error: data.error?.message ?? 'Could not start Microsoft 365 sign-in.' };
    }
    return { authUrl: data.authUrl };
  } catch {
    return { error: 'Relay unreachable.' };
  }
}

export async function disconnectMicrosoft(token: string | null): Promise<boolean> {
  try {
    const res = await fetch('/v1/integrations/microsoft/disconnect', {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchMicrosoftMailSummary(
  token: string | null,
): Promise<{ unreadEstimate: number; messages: readonly HubEmailItem[] }> {
  try {
    const res = await fetch('/v1/integrations/microsoft/mail/summary', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { unreadEstimate: 0, messages: [] };
    const data = (await res.json()) as {
      unreadEstimate?: number;
      messages?: Array<{
        id: string;
        from: string;
        subject: string;
        date: string;
        snippet: string;
        url: string;
      }>;
    };
    return {
      unreadEstimate: data.unreadEstimate ?? 0,
      messages: (data.messages ?? []).map((m) => ({ ...m, source: 'outlook' as const })),
    };
  } catch {
    return { unreadEstimate: 0, messages: [] };
  }
}

export async function fetchMicrosoftCalendarEvents(
  token: string | null,
): Promise<readonly HubCalendarEvent[]> {
  try {
    const res = await fetch('/v1/integrations/microsoft/calendar/events?days=14', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { events?: HubCalendarEvent[] };
    return data.events ?? [];
  } catch {
    return [];
  }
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
  try {
    const res = await fetch('/v1/integrations/microsoft/calendar/events', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      event?: HubCalendarEvent;
      error?: { message?: string };
    };
    if (!res.ok || !data.event) {
      return { ok: false, error: data.error?.message ?? 'Could not create Outlook event.' };
    }
    return { ok: true, event: data.event };
  } catch {
    return { ok: false, error: 'Relay unreachable.' };
  }
}

export async function fetchMicrosoftDriveRecent(
  token: string | null,
): Promise<readonly HubDriveFile[]> {
  try {
    const res = await fetch('/v1/integrations/microsoft/drive/recent', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { files?: HubDriveFile[] };
    return data.files ?? [];
  } catch {
    return [];
  }
}

export async function fetchMicrosoftTeamsSummary(
  token: string | null,
): Promise<{ available: boolean; chats: readonly HubTeamsChat[] }> {
  try {
    const res = await fetch('/v1/integrations/microsoft/teams/summary', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { available: false, chats: [] };
    const data = (await res.json()) as { available?: boolean; chats?: HubTeamsChat[] };
    return { available: Boolean(data.available), chats: data.chats ?? [] };
  } catch {
    return { available: false, chats: [] };
  }
}

export async function fetchCanvasHubStatus(token: string | null): Promise<CanvasHubStatus> {
  try {
    const res = await fetch('/v1/integrations/canvas/status', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return EMPTY_CANVAS_HUB_STATUS;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      configured: Boolean(data['configured'] ?? true),
      connected: Boolean(data['connected']),
      domain: typeof data['domain'] === 'string' ? data['domain'] : null,
      userName: typeof data['userName'] === 'string' ? data['userName'] : null,
    };
  } catch {
    return EMPTY_CANVAS_HUB_STATUS;
  }
}

export async function connectCanvas(
  token: string | null,
  input: { domain: string; accessToken: string },
): Promise<{ ok: true; domain: string; userName: string | null } | { ok: false; error: string }> {
  try {
    const res = await fetch('/v1/integrations/canvas/connect', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      domain?: string;
      userName?: string | null;
      error?: { message?: string };
    };
    if (!res.ok || !data.domain) {
      return { ok: false, error: data.error?.message ?? 'Could not connect Canvas LMS.' };
    }
    return { ok: true, domain: data.domain, userName: data.userName ?? null };
  } catch {
    return { ok: false, error: 'Relay unreachable.' };
  }
}

export async function disconnectCanvas(token: string | null): Promise<boolean> {
  try {
    const res = await fetch('/v1/integrations/canvas/disconnect', {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchCanvasUpcoming(token: string | null): Promise<readonly HubAssignment[]> {
  try {
    const res = await fetch('/v1/integrations/canvas/upcoming', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { assignments?: HubAssignment[] };
    return data.assignments ?? [];
  } catch {
    return [];
  }
}

export async function fetchSlackHubStatus(token: string | null): Promise<SlackHubStatus> {
  try {
    const res = await fetch('/v1/integrations/slack/status', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return EMPTY_SLACK_HUB_STATUS;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      configured: Boolean(data['configured']),
      connected: Boolean(data['connected']),
      teamName: typeof data['teamName'] === 'string' ? data['teamName'] : null,
      userName: typeof data['userName'] === 'string' ? data['userName'] : null,
    };
  } catch {
    return EMPTY_SLACK_HUB_STATUS;
  }
}

export async function startSlackConnect(
  token: string | null,
): Promise<{ authUrl?: string; error?: string }> {
  try {
    const res = await fetch('/v1/integrations/slack/start', {
      method: 'POST',
      headers: authHeaders(token),
    });
    const data = (await res.json().catch(() => ({}))) as {
      authUrl?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.authUrl) {
      return { error: data.error?.message ?? 'Could not start Slack sign-in.' };
    }
    return { authUrl: data.authUrl };
  } catch {
    return { error: 'Relay unreachable.' };
  }
}

export async function disconnectSlack(token: string | null): Promise<boolean> {
  try {
    const res = await fetch('/v1/integrations/slack/disconnect', {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchSlackSummary(
  token: string | null,
): Promise<{ available: boolean; mentions: readonly HubSlackMention[] }> {
  try {
    const res = await fetch('/v1/integrations/slack/summary', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { available: false, mentions: [] };
    const data = (await res.json()) as { available?: boolean; mentions?: HubSlackMention[] };
    return { available: Boolean(data.available), mentions: data.mentions ?? [] };
  } catch {
    return { available: false, mentions: [] };
  }
}

export async function fetchGithubHubStatus(token: string | null): Promise<GithubHubStatus> {
  try {
    const res = await fetch('/v1/integrations/github/status', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return EMPTY_GITHUB_HUB_STATUS;
    const data = (await res.json()) as Record<string, unknown>;
    return {
      configured: Boolean(data['configured']),
      connected: Boolean(data['connected']),
      login: typeof data['login'] === 'string' ? data['login'] : null,
      includePrivateRepos: Boolean(data['includePrivateRepos']),
    };
  } catch {
    return EMPTY_GITHUB_HUB_STATUS;
  }
}

export async function startGithubConnect(
  token: string | null,
  opts: { includePrivateRepos: boolean },
): Promise<{ authUrl?: string; error?: string }> {
  try {
    const res = await fetch('/v1/integrations/github/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders(token) },
      body: JSON.stringify(opts),
    });
    const data = (await res.json().catch(() => ({}))) as {
      authUrl?: string;
      error?: { message?: string };
    };
    if (!res.ok || !data.authUrl) {
      return { error: data.error?.message ?? 'Could not start GitHub sign-in.' };
    }
    return { authUrl: data.authUrl };
  } catch {
    return { error: 'Relay unreachable.' };
  }
}

export async function disconnectGithub(token: string | null): Promise<boolean> {
  try {
    const res = await fetch('/v1/integrations/github/disconnect', {
      method: 'DELETE',
      headers: authHeaders(token),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchGithubActivity(token: string | null): Promise<readonly HubGithubItem[]> {
  try {
    const res = await fetch('/v1/integrations/github/activity', {
      headers: authHeaders(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: HubGithubItem[] };
    return data.items ?? [];
  } catch {
    return [];
  }
}

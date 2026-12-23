import { RelayApiError, relayClient } from '../api/relayClient';
import { STORAGE_KEYS, workspaceStorage } from '../state/storage';

export interface GoogleHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
  readonly calendar: boolean;
  readonly gmail: boolean;
  readonly gmailFull: boolean;
  readonly gmailSend: boolean;
  readonly drive: boolean;
  readonly classroom: boolean;
}

export interface MicrosoftHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
  readonly mail: boolean;
  readonly mailWrite: boolean;
  readonly mailSend: boolean;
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

export interface DropboxHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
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

export type HubMailFolder = 'inbox' | 'unread' | 'starred' | 'sent';

export interface HubEmailItem {
  readonly id: string;
  readonly threadId?: string;
  readonly accountId?: string;
  readonly accountLabel?: string;
  readonly accountEmail?: string;
  readonly folder?: string;
  readonly messageIdHeader?: string;
  readonly from: string;
  readonly to?: string;
  readonly cc?: string;
  readonly subject: string;
  readonly date: string;
  readonly snippet: string;
  readonly unread?: boolean;
  readonly starred?: boolean;
  readonly labels?: readonly string[];
  readonly hasUnsubscribe?: boolean;
  readonly importance?: string;
  readonly hasAttachments?: boolean;
  readonly source: 'gmail' | 'outlook' | 'imap';
  readonly url: string;
}

export interface ImapAccountSummary {
  readonly id: string;
  readonly label: string;
  readonly preset: string;
  readonly email: string;
  readonly imapHost: string;
  readonly imapPort: number;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly connectedAt: string;
}

export interface ImapHubStatus {
  readonly configured: boolean;
  readonly connected: boolean;
  readonly accounts: readonly ImapAccountSummary[];
}

export interface ImapPresetConfig {
  readonly id: string;
  readonly name: string;
  readonly imapHost: string;
  readonly imapPort: number;
  readonly smtpHost: string;
  readonly smtpPort: number;
  readonly hint: string;
}

export const IMAP_PROVIDER_PRESETS: readonly ImapPresetConfig[] = [
  {
    id: 'icloud',
    name: 'Apple iCloud Mail',
    imapHost: 'imap.mail.me.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.me.com',
    smtpPort: 587,
    hint: 'Use your Apple ID email and an App-Specific Password from account.apple.com.',
  },
  {
    id: 'hostinger',
    name: 'Hostinger',
    imapHost: 'imap.hostinger.com',
    imapPort: 993,
    smtpHost: 'smtp.hostinger.com',
    smtpPort: 465,
    hint: 'Enter your full Hostinger custom-domain email and mailbox password.',
  },
  {
    id: 'fastmail',
    name: 'Fastmail',
    imapHost: 'imap.fastmail.com',
    imapPort: 993,
    smtpHost: 'smtp.fastmail.com',
    smtpPort: 465,
    hint: 'Generate a Fastmail App Password with IMAP & SMTP access.',
  },
  {
    id: 'zoho',
    name: 'Zoho Mail',
    imapHost: 'imap.zoho.com',
    imapPort: 993,
    smtpHost: 'smtp.zoho.com',
    smtpPort: 465,
    hint: 'Ensure IMAP access is enabled in Zoho Mail settings (use an App Password if 2FA is on).',
  },
  {
    id: 'yahoo',
    name: 'Yahoo Mail',
    imapHost: 'imap.mail.yahoo.com',
    imapPort: 993,
    smtpHost: 'smtp.mail.yahoo.com',
    smtpPort: 465,
    hint: 'Create a Yahoo App Password under Account Security.',
  },
  {
    id: 'namecheap',
    name: 'PrivateEmail',
    imapHost: 'mail.privateemail.com',
    imapPort: 993,
    smtpHost: 'mail.privateemail.com',
    smtpPort: 465,
    hint: 'Pre-configured for Namecheap PrivateEmail custom domain mailboxes.',
  },
  {
    id: 'custom',
    name: 'Custom IMAP / SMTP',
    imapHost: '',
    imapPort: 993,
    smtpHost: '',
    smtpPort: 465,
    hint: 'Works with cPanel, Plesk, GoDaddy, Titan, Dovecot, or any TLS-enabled mail server.',
  },
];

export interface HubEmailAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
}

export interface OutgoingEmailAttachment {
  readonly id: string;
  readonly filename: string;
  readonly contentType: string;
  readonly contentBase64: string;
  readonly size: number;
}

export interface HubEmailBody {
  readonly id: string;
  readonly threadId?: string;
  readonly subject: string;
  readonly date: string;
  readonly messageIdHeader?: string;
  readonly contentType: 'html' | 'text';
  readonly content: string;
  readonly plainText?: string;
  readonly snippet: string;
  readonly url: string;
  readonly hasAttachments: boolean;
  readonly attachments?: readonly HubEmailAttachment[];
}

export type HubMailAction = 'markRead' | 'markUnread' | 'star' | 'unstar' | 'archive' | 'trash';

export interface HubCalendarAttendee {
  readonly name: string;
  readonly email: string;
  readonly status: string;
  readonly self?: boolean;
}

export interface HubCalendarEvent {
  readonly id: string;
  readonly title: string;
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly location: string;
  readonly description?: string;
  readonly url: string;
  readonly meetingUrl: string;
  readonly organizer?: string;
  readonly attendees?: readonly HubCalendarAttendee[];
  readonly colorId?: string;
  readonly status?: string;
  readonly showAs?: string;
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
  readonly source: 'google-drive' | 'onedrive' | 'dropbox';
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
  gmailFull: false,
  gmailSend: false,
  drive: false,
  classroom: false,
};

export const EMPTY_MICROSOFT_HUB_STATUS: MicrosoftHubStatus = {
  configured: false,
  connected: false,
  email: null,
  mail: false,
  mailWrite: false,
  mailSend: false,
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

export const EMPTY_DROPBOX_HUB_STATUS: DropboxHubStatus = {
  configured: false,
  connected: false,
  email: null,
};

export const EMPTY_IMAP_HUB_STATUS: ImapHubStatus = {
  configured: true,
  connected: false,
  accounts: [],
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
  let fallbackAllDay: HubCalendarEvent | null = null;
  for (const ev of events) {
    const status = ev.status?.toLowerCase();
    if (status === 'cancelled' || status === 'declined') continue;
    const endMs = Date.parse(ev.end || ev.start);
    if (Number.isFinite(endMs) && endMs >= nowMs - 5 * 60_000) {
      if (!ev.allDay) return ev;
      if (!fallbackAllDay) fallbackAllDay = ev;
    }
  }
  return fallbackAllDay ?? events.find((ev) => !ev.allDay) ?? events[0] ?? null;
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
    readonly method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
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
    gmailFull: Boolean(data['gmailFull']),
    gmailSend: Boolean(data['gmailSend']),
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
  opts: { folder?: HubMailFolder; max?: number } = {},
): Promise<{ unreadEstimate: number; messages: readonly HubEmailItem[]; syncError?: string }> {
  const qs = new URLSearchParams();
  if (opts.folder) qs.set('folder', opts.folder);
  if (opts.max) qs.set('max', String(opts.max));
  const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
  const res = await hubRequest<{
    unreadEstimate?: number;
    messages?: Array<{
      id: string;
      threadId?: string;
      from: string;
      to?: string;
      cc?: string;
      subject: string;
      date: string;
      snippet: string;
      unread?: boolean;
      starred?: boolean;
      labels?: string[];
      hasUnsubscribe?: boolean;
    }>;
  }>(`/v1/integrations/google/gmail/summary${suffix}`, token, { timeoutMs: 12_000 });
  if (!res.ok) return { unreadEstimate: 0, messages: [], syncError: res.error };
  return {
    unreadEstimate: res.data.unreadEstimate ?? 0,
    messages: (res.data.messages ?? []).map((m) => ({
      ...m,
      source: 'gmail' as const,
      url: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(m.threadId ?? m.id)}`,
    })),
  };
}

export async function fetchGoogleGmailBody(
  token: string | null,
  messageId: string,
): Promise<
  { ok: true; body: HubEmailBody } | { ok: false; error: string; scopeRequired?: boolean }
> {
  const res = await hubRequest<HubEmailBody>(
    `/v1/integrations/google/gmail/messages/${encodeURIComponent(messageId)}`,
    token,
    { timeoutMs: 14_000 },
  );
  if (!res.ok) {
    return {
      ok: false,
      error: res.error,
      scopeRequired: res.error.toLowerCase().includes('reconnect'),
    };
  }
  return { ok: true, body: res.data };
}

export async function performGoogleGmailAction(
  token: string | null,
  messageId: string,
  action: HubMailAction,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await hubRequest<{ ok?: boolean }>(
    `/v1/integrations/google/gmail/messages/${encodeURIComponent(messageId)}`,
    token,
    { method: 'PATCH', body: { action } },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function sendGoogleGmail(
  token: string | null,
  input: {
    to: string;
    cc?: string;
    subject: string;
    text: string;
    html?: string;
    threadId?: string;
    inReplyTo?: string;
    attachments?: ReadonlyArray<{
      filename: string;
      contentType: string;
      contentBase64: string;
    }>;
  },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const res = await hubRequest<{ sent?: boolean; id?: string }>(
    '/v1/integrations/google/gmail/send',
    token,
    { method: 'POST', body: input, timeoutMs: 30_000 },
  );
  if (!res.ok || !res.data.sent) {
    return { ok: false, error: res.ok ? 'Could not send email via Gmail.' : res.error };
  }
  return { ok: true, id: res.data.id ?? '' };
}

export async function fetchGoogleCalendarEvents(
  token: string | null,
  opts: { days?: number; timeMin?: string; timeMax?: string } = {},
): Promise<readonly HubCalendarEvent[]> {
  const qs = new URLSearchParams();
  if (opts.timeMin) qs.set('timeMin', opts.timeMin);
  if (opts.timeMax) qs.set('timeMax', opts.timeMax);
  qs.set('days', String(opts.days ?? 45));
  const res = await hubRequest<{
    events?: Array<{
      id: string;
      title: string;
      start: string;
      end: string;
      allDay?: boolean;
      location?: string;
      description?: string;
      url?: string;
      meetingUrl?: string;
      organizer?: string;
      attendees?: HubCalendarAttendee[];
      colorId?: string;
      status?: string;
    }>;
  }>(`/v1/integrations/google/calendar/events?${qs.toString()}`, token, { timeoutMs: 12_000 });
  if (!res.ok) return [];
  return (res.data.events ?? []).map((e) => ({
    id: e.id,
    title: e.title,
    start: e.start,
    end: e.end,
    allDay: Boolean(e.allDay),
    location: e.location ?? '',
    description: e.description ?? '',
    url: e.url ?? '',
    meetingUrl: e.meetingUrl ?? '',
    organizer: e.organizer ?? '',
    attendees: e.attendees ?? [],
    colorId: e.colorId ?? '',
    status: e.status ?? 'confirmed',
    source: 'google' as const,
  }));
}

export async function createGoogleCalendarEvent(
  token: string | null,
  input: {
    summary: string;
    start: string;
    end: string;
    location?: string;
    description?: string;
    allDay?: boolean;
    attendees?: string[];
    addMeet?: boolean;
  },
): Promise<{ ok: true; event: HubCalendarEvent } | { ok: false; error: string }> {
  const res = await hubRequest<{
    event?: {
      id: string;
      title: string;
      start: string;
      end: string;
      allDay?: boolean;
      location?: string;
      description?: string;
      url?: string;
      meetingUrl?: string;
    };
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
      allDay: Boolean(res.data.event.allDay ?? input.allDay),
      location: res.data.event.location ?? input.location ?? '',
      description: res.data.event.description ?? input.description ?? '',
      url: res.data.event.url ?? '',
      meetingUrl: res.data.event.meetingUrl ?? '',
      source: 'google',
    },
  };
}

export async function updateGoogleCalendarEvent(
  token: string | null,
  eventId: string,
  input: {
    summary?: string;
    start?: string;
    end?: string;
    location?: string;
    description?: string;
    allDay?: boolean;
  },
): Promise<{ ok: true; event: HubCalendarEvent } | { ok: false; error: string }> {
  const res = await hubRequest<{ event?: HubCalendarEvent }>(
    `/v1/integrations/google/calendar/events/${encodeURIComponent(eventId)}`,
    token,
    { method: 'PATCH', body: input },
  );
  if (!res.ok || !res.data.event) {
    return { ok: false, error: res.ok ? 'Could not update Google event.' : res.error };
  }
  return { ok: true, event: { ...res.data.event, source: 'google' } };
}

export async function deleteGoogleCalendarEvent(
  token: string | null,
  eventId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await hubRequest<{ deleted?: boolean }>(
    `/v1/integrations/google/calendar/events/${encodeURIComponent(eventId)}`,
    token,
    { method: 'DELETE' },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error };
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
    mailWrite: Boolean(data['mailWrite']),
    mailSend: Boolean(data['mailSend']),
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
  opts: { folder?: HubMailFolder; max?: number } = {},
): Promise<{ unreadEstimate: number; messages: readonly HubEmailItem[]; syncError?: string }> {
  const qs = new URLSearchParams();
  if (opts.folder) qs.set('folder', opts.folder === 'starred' ? 'flagged' : opts.folder);
  if (opts.max) qs.set('max', String(opts.max));
  const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
  const res = await hubRequest<{
    unreadEstimate?: number;
    messages?: Array<{
      id: string;
      threadId?: string;
      from: string;
      to?: string;
      cc?: string;
      subject: string;
      date: string;
      snippet: string;
      unread?: boolean;
      starred?: boolean;
      importance?: string;
      hasAttachments?: boolean;
      labels?: string[];
      url: string;
    }>;
  }>(`/v1/integrations/microsoft/mail/summary${suffix}`, token, { timeoutMs: 12_000 });
  if (!res.ok) return { unreadEstimate: 0, messages: [], syncError: res.error };
  return {
    unreadEstimate: res.data.unreadEstimate ?? 0,
    messages: (res.data.messages ?? []).map((m) => ({ ...m, source: 'outlook' as const })),
  };
}

export async function fetchMicrosoftMailBody(
  token: string | null,
  messageId: string,
): Promise<{ ok: true; body: HubEmailBody } | { ok: false; error: string }> {
  const res = await hubRequest<HubEmailBody>(
    `/v1/integrations/microsoft/mail/message?id=${encodeURIComponent(messageId)}`,
    token,
    { timeoutMs: 14_000 },
  );
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, body: res.data };
}

export async function performMicrosoftMailAction(
  token: string | null,
  messageId: string,
  action: HubMailAction,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await hubRequest<{ ok?: boolean }>('/v1/integrations/microsoft/mail/message', token, {
    method: 'PATCH',
    body: { id: messageId, action },
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function sendMicrosoftMail(
  token: string | null,
  input: {
    to: string;
    cc?: string;
    subject: string;
    text: string;
    html?: string;
    attachments?: ReadonlyArray<{
      filename: string;
      contentType: string;
      contentBase64: string;
    }>;
  },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const res = await hubRequest<{ sent?: boolean; id?: string }>(
    '/v1/integrations/microsoft/mail/send',
    token,
    { method: 'POST', body: input, timeoutMs: 35_000 },
  );
  if (!res.ok || !res.data.sent) {
    return { ok: false, error: res.ok ? 'Could not send email via Outlook.' : res.error };
  }
  return { ok: true, id: res.data.id ?? '' };
}

/**
 * Streams a Gmail or Outlook attachment directly from the relay with auth and triggers
 * a browser file save without persisting anything server-side.
 */
export async function downloadEmailAttachment(
  token: string | null,
  input: {
    readonly source: 'gmail' | 'outlook' | 'imap';
    readonly messageId: string;
    readonly attachmentId: string;
    readonly filename: string;
    readonly mimeType?: string;
    readonly accountId?: string;
    readonly folder?: string;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  let path: string;
  if (input.source === 'imap') {
    const qs = new URLSearchParams({
      accountId: input.accountId ?? '',
      uid: input.messageId,
      folder: input.folder ?? 'INBOX',
      attachmentId: input.attachmentId,
    });
    path = `/v1/integrations/imap/mail/attachment?${qs.toString()}`;
  } else {
    const qs = new URLSearchParams({
      messageId: input.messageId,
      attachmentId: input.attachmentId,
      filename: input.filename,
      ...(input.mimeType ? { mimeType: input.mimeType } : {}),
    });
    path =
      input.source === 'gmail'
        ? `/v1/integrations/google/gmail/attachment?${qs.toString()}`
        : `/v1/integrations/microsoft/mail/attachment?${qs.toString()}`;
  }

  try {
    const res = await fetch(path, {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      return {
        ok: false,
        error: payload?.error?.message ?? `Could not download attachment (${res.status}).`,
      };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = input.filename || 'attachment';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { ok: true };
  } catch {
    return { ok: false, error: 'Attachment download failed.' };
  }
}

export async function fetchMicrosoftCalendarEvents(
  token: string | null,
  opts: { days?: number; timeMin?: string; timeMax?: string } = {},
): Promise<readonly HubCalendarEvent[]> {
  const qs = new URLSearchParams();
  if (opts.timeMin) qs.set('timeMin', opts.timeMin);
  if (opts.timeMax) qs.set('timeMax', opts.timeMax);
  qs.set('days', String(opts.days ?? 45));
  const res = await hubRequest<{ events?: HubCalendarEvent[] }>(
    `/v1/integrations/microsoft/calendar/events?${qs.toString()}`,
    token,
    { timeoutMs: 12_000 },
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
    description?: string;
    allDay?: boolean;
    attendees?: string[];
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

export async function updateMicrosoftCalendarEvent(
  token: string | null,
  eventId: string,
  input: {
    summary?: string;
    start?: string;
    end?: string;
    location?: string;
    description?: string;
    allDay?: boolean;
  },
): Promise<{ ok: true; event: HubCalendarEvent } | { ok: false; error: string }> {
  const res = await hubRequest<{ event?: HubCalendarEvent }>(
    '/v1/integrations/microsoft/calendar/event',
    token,
    { method: 'PATCH', body: { id: eventId, ...input } },
  );
  if (!res.ok || !res.data.event) {
    return { ok: false, error: res.ok ? 'Could not update Outlook event.' : res.error };
  }
  return { ok: true, event: { ...res.data.event, source: 'microsoft' } };
}

export async function deleteMicrosoftCalendarEvent(
  token: string | null,
  eventId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await hubRequest<{ deleted?: boolean }>(
    `/v1/integrations/microsoft/calendar/event?id=${encodeURIComponent(eventId)}`,
    token,
    { method: 'DELETE' },
  );
  return res.ok ? { ok: true } : { ok: false, error: res.error };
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

export async function fetchDropboxHubStatus(token: string | null): Promise<DropboxHubStatus> {
  const res = await hubRequest<Record<string, unknown>>('/v1/integrations/dropbox/status', token, {
    timeoutMs: 5000,
    fallbackAnonymous: true,
  });
  if (!res.ok) return EMPTY_DROPBOX_HUB_STATUS;
  const data = res.data;
  return {
    configured: Boolean(data['configured']),
    connected: Boolean(data['connected']),
    email: typeof data['email'] === 'string' ? data['email'] : null,
  };
}

export async function startDropboxConnect(
  token: string | null,
): Promise<{ authUrl?: string; error?: string }> {
  const res = await hubRequest<{ authUrl?: string }>('/v1/integrations/dropbox/start', token, {
    method: 'POST',
    body: {},
  });
  if (!res.ok || !res.data.authUrl) {
    return { error: res.ok ? 'Could not start Dropbox sign-in.' : res.error };
  }
  return { authUrl: res.data.authUrl };
}

export async function disconnectDropbox(token: string | null): Promise<boolean> {
  const res = await hubRequest<unknown>('/v1/integrations/dropbox/disconnect', token, {
    method: 'DELETE',
  });
  return res.ok;
}

export interface DropboxRecentResult {
  readonly files: readonly HubDriveFile[];
  /** False while the relay is still working through a large Dropbox; asking again carries on. */
  readonly complete: boolean;
}

/** Null when the files could not be read, so the caller can keep what it already shows. */
export async function fetchDropboxRecent(
  token: string | null,
): Promise<DropboxRecentResult | null> {
  const res = await hubRequest<{ files?: HubDriveFile[]; complete?: boolean }>(
    '/v1/integrations/dropbox/recent',
    token,
    { timeoutMs: 20_000 },
  );
  if (!res.ok) return null;
  return { files: res.data.files ?? [], complete: res.data.complete !== false };
}

export async function fetchImapHubStatus(token: string | null): Promise<ImapHubStatus> {
  const res = await hubRequest<{
    configured?: boolean;
    connected?: boolean;
    accounts?: ImapAccountSummary[];
  }>('/v1/integrations/imap/status', token, { timeoutMs: 6000, fallbackAnonymous: true });
  if (!res.ok) return EMPTY_IMAP_HUB_STATUS;
  const accounts = Array.isArray(res.data.accounts) ? res.data.accounts : [];
  return {
    configured: Boolean(res.data.configured ?? true),
    connected: accounts.length > 0,
    accounts,
  };
}

export async function connectImapAccount(
  token: string | null,
  input: {
    label: string;
    preset: string;
    email: string;
    username?: string;
    password: string;
    imapHost: string;
    imapPort: number;
    smtpHost: string;
    smtpPort: number;
  },
): Promise<{ ok: true; account: ImapAccountSummary } | { ok: false; error: string }> {
  const res = await hubRequest<{ account?: ImapAccountSummary }>(
    '/v1/integrations/imap/accounts',
    token,
    { method: 'POST', body: input, timeoutMs: 30_000 },
  );
  if (!res.ok || !res.data.account) {
    return { ok: false, error: res.ok ? 'Could not verify IMAP/SMTP account.' : res.error };
  }
  return { ok: true, account: res.data.account };
}

export async function disconnectImapAccount(
  token: string | null,
  accountId: string,
): Promise<boolean> {
  const res = await hubRequest<unknown>(
    `/v1/integrations/imap/accounts/${encodeURIComponent(accountId)}`,
    token,
    { method: 'DELETE' },
  );
  return res.ok;
}

export async function fetchImapMailSummary(
  token: string | null,
  opts: { folder?: HubMailFolder; max?: number } = {},
): Promise<{
  unreadEstimate: number;
  unreadByAccount: Record<string, number>;
  messages: readonly HubEmailItem[];
  syncError?: string;
}> {
  const qs = new URLSearchParams();
  if (opts.folder) qs.set('folder', opts.folder);
  if (opts.max) qs.set('max', String(opts.max));
  const suffix = qs.size > 0 ? `?${qs.toString()}` : '';
  const res = await hubRequest<{
    unreadEstimate?: number;
    unreadByAccount?: Record<string, number>;
    messages?: HubEmailItem[];
  }>(`/v1/integrations/imap/mail/summary${suffix}`, token, { timeoutMs: 25_000 });
  if (!res.ok)
    return { unreadEstimate: 0, unreadByAccount: {}, messages: [], syncError: res.error };
  return {
    unreadEstimate: res.data.unreadEstimate ?? 0,
    unreadByAccount: res.data.unreadByAccount ?? {},
    messages: (res.data.messages ?? []).map((m) => ({ ...m, source: 'imap' as const })),
  };
}

export async function fetchImapMailBody(
  token: string | null,
  input: { accountId: string; uid: string; folder?: string },
): Promise<{ ok: true; body: HubEmailBody } | { ok: false; error: string }> {
  const qs = new URLSearchParams({
    accountId: input.accountId,
    uid: input.uid,
    folder: input.folder || 'INBOX',
  });
  const res = await hubRequest<HubEmailBody>(
    `/v1/integrations/imap/mail/message?${qs.toString()}`,
    token,
    { timeoutMs: 25_000 },
  );
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, body: res.data };
}

export async function performImapMailAction(
  token: string | null,
  input: { accountId: string; uid: string; folder?: string; action: HubMailAction },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await hubRequest<{ ok?: boolean }>('/v1/integrations/imap/mail/message', token, {
    method: 'PATCH',
    body: input,
    timeoutMs: 18_000,
  });
  return res.ok ? { ok: true } : { ok: false, error: res.error };
}

export async function sendImapMail(
  token: string | null,
  input: {
    accountId: string;
    to: string;
    cc?: string;
    subject: string;
    text: string;
    html?: string;
    inReplyTo?: string;
    attachments?: ReadonlyArray<{
      filename: string;
      contentType: string;
      contentBase64: string;
    }>;
  },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const res = await hubRequest<{ sent?: boolean; id?: string }>(
    '/v1/integrations/imap/mail/send',
    token,
    { method: 'POST', body: input, timeoutMs: 35_000 },
  );
  if (!res.ok || !res.data.sent) {
    return { ok: false, error: res.ok ? 'Could not send email via SMTP.' : res.error };
  }
  return { ok: true, id: res.data.id ?? '' };
}

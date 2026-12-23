import {
  fetchGoogleGmailBody,
  fetchImapMailBody,
  fetchMicrosoftMailBody,
  formatEventTime,
  type HubCalendarEvent,
  type HubEmailBody,
  type HubEmailItem,
} from '../hub/hubApi';
import {
  fitLinesWithinByteBudget,
  type GlanceHubSnapshot,
  withSourceTimeout,
} from './glanceHubEngine';
import type { GlanceFact, GlanceTask, GlanceWaitingOnItem } from './glanceStore';

const MAX_PREP_EMAIL_READS = 3;
const MAX_PREP_CONTEXT_BYTES = 12_000;
const PREP_BODY_TIMEOUT_MS = 1_500;

export interface CalendarConflictCheck {
  readonly conflicts: readonly HubCalendarEvent[];
  readonly unavailableCalendars: readonly string[];
}

/**
 * Checks whether a proposed calendar window overlaps any known non-all-day event.
 * Also reports unavailable calendar sources so the UI never promises a conflict-free slot
 * when Outlook or Google Calendar failed to load.
 */
export function findCalendarConflicts(params: {
  readonly start: string | undefined;
  readonly end?: string | undefined;
  readonly durationMinutes?: number | undefined;
  readonly events: readonly HubCalendarEvent[];
  readonly sources?: GlanceHubSnapshot['sources'] | undefined;
  readonly ignoreEventId?: string | undefined;
}): CalendarConflictCheck {
  const unavailableCalendars = (params.sources ?? [])
    .filter(
      (s) =>
        s.status === 'unavailable' && /calendar|ics|google workspace|microsoft 365/i.test(s.source),
    )
    .map((s) => `${s.source}${s.reason ? ` (${s.reason})` : ''}`);

  if (!params.start) {
    return { conflicts: [], unavailableCalendars };
  }
  const startMs = Date.parse(params.start);
  if (!Number.isFinite(startMs)) {
    return { conflicts: [], unavailableCalendars };
  }
  const endMs =
    params.end && Number.isFinite(Date.parse(params.end))
      ? Date.parse(params.end)
      : startMs + (params.durationMinutes ?? 60) * 60_000;
  if (endMs <= startMs) {
    return { conflicts: [], unavailableCalendars };
  }

  const conflicts = params.events.filter((ev) => {
    if (ev.allDay) return false;
    if (params.ignoreEventId && ev.id === params.ignoreEventId) return false;
    const evStart = Date.parse(ev.start);
    const evEnd = Date.parse(ev.end);
    if (!Number.isFinite(evStart) || !Number.isFinite(evEnd)) return false;
    return startMs < evEnd && endMs > evStart;
  });

  return { conflicts, unavailableCalendars };
}

/**
 * Computes the set of event IDs in a schedule that overlap with at least one other event.
 */
export function computeOverlappingEventIds(events: readonly HubCalendarEvent[]): Set<string> {
  const overlapping = new Set<string>();
  const timed = events
    .filter(
      (e) =>
        !e.allDay && Number.isFinite(Date.parse(e.start)) && Number.isFinite(Date.parse(e.end)),
    )
    .map((e) => ({ id: e.id, start: Date.parse(e.start), end: Date.parse(e.end) }))
    .sort((a, b) => a.start - b.start);

  for (let i = 0; i < timed.length; i += 1) {
    const cur = timed[i];
    if (!cur) continue;
    for (let j = i + 1; j < timed.length; j += 1) {
      const nxt = timed[j];
      if (!nxt || nxt.start >= cur.end) break;
      overlapping.add(cur.id);
      overlapping.add(nxt.id);
    }
  }
  return overlapping;
}

function extractKeywords(event: HubCalendarEvent): string[] {
  const stop = new Set([
    'with',
    'sync',
    'call',
    'meet',
    'meeting',
    'chat',
    'weekly',
    'daily',
    'monthly',
    'review',
    'check',
    'team',
    'update',
    'from',
    'that',
    'this',
  ]);
  const tokens = event.title
    .toLowerCase()
    .split(/[^a-z0-9@._-]+/)
    .filter((t) => t.length >= 4 && !stop.has(t));
  const attendeeTokens: string[] = [];
  for (const att of event.attendees ?? []) {
    if (att.email) attendeeTokens.push(att.email.toLowerCase());
    if (att.name) {
      for (const part of att.name.toLowerCase().split(/\s+/)) {
        if (part.length >= 3) attendeeTokens.push(part);
      }
    }
  }
  if (event.organizer) attendeeTokens.push(event.organizer.toLowerCase());
  return [...new Set([...attendeeTokens, ...tokens])];
}

export function selectRelevantEmailsForEvent(
  event: HubCalendarEvent,
  emails: readonly HubEmailItem[],
  maxEmails = MAX_PREP_EMAIL_READS,
): readonly HubEmailItem[] {
  const keywords = extractKeywords(event);
  if (keywords.length === 0 || emails.length === 0) return [];
  const scored = emails
    .map((m) => {
      const hay = `${m.from} ${m.subject} ${m.snippet ?? ''}`.toLowerCase();
      let score = 0;
      for (const kw of keywords) {
        if (hay.includes(kw)) score += kw.includes('@') ? 3 : 1;
      }
      return { email: m, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, maxEmails).map((s) => s.email);
}

export interface MeetingPrepDeps {
  readonly fetchGoogleGmailBody: typeof fetchGoogleGmailBody;
  readonly fetchMicrosoftMailBody: typeof fetchMicrosoftMailBody;
  readonly fetchImapMailBody: typeof fetchImapMailBody;
}

const DEFAULT_PREP_DEPS: MeetingPrepDeps = {
  fetchGoogleGmailBody,
  fetchMicrosoftMailBody,
  fetchImapMailBody,
};

export interface BuiltMeetingPrep {
  readonly event: HubCalendarEvent;
  readonly contextPacket: string;
  readonly offlineDossier: string;
  readonly matchedEmailsCount: number;
  readonly unavailableBodies: number;
}

/**
 * Bounded, user-selected Meeting Prep Dossier builder.
 * Security invariants:
 * - Only runs on an explicit user-selected event (never arbitrary model-chosen search).
 * - Fetches at most 3 matching email bodies with a 1.5 s timeout per fetch.
 * - Wraps all retrieved mail/event text in `<untrusted_hub_data>` and caps context at 12 KiB.
 */
export async function buildMeetingPrepDossier(params: {
  readonly event: HubCalendarEvent;
  readonly hubSnapshot: GlanceHubSnapshot | null;
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly facts: readonly GlanceFact[];
  readonly accessToken: string | null;
  readonly timeoutMs?: number;
  readonly deps?: Partial<MeetingPrepDeps>;
}): Promise<BuiltMeetingPrep> {
  const { event, hubSnapshot, tasks, waitingOn, facts, accessToken } = params;
  const timeoutMs = params.timeoutMs ?? PREP_BODY_TIMEOUT_MS;
  const deps: MeetingPrepDeps = { ...DEFAULT_PREP_DEPS, ...params.deps };

  const keywords = extractKeywords(event);
  const candidates = selectRelevantEmailsForEvent(
    event,
    hubSnapshot?.emails ?? [],
    MAX_PREP_EMAIL_READS,
  );

  let unavailableBodies = 0;
  const fetchedThreads = await Promise.all(
    candidates.map(async (m) => {
      if (!accessToken) {
        return { email: m, excerpt: m.snippet ?? '' };
      }
      let fetchPromise: Promise<{ ok: true; body: HubEmailBody } | { ok: false; error: string }>;
      if (m.source === 'outlook') {
        fetchPromise = deps.fetchMicrosoftMailBody(accessToken, m.id);
      } else if (m.source === 'imap' && m.accountId) {
        fetchPromise = deps.fetchImapMailBody(accessToken, {
          accountId: m.accountId,
          uid: m.id,
          ...(m.folder ? { folder: m.folder } : {}),
        });
      } else {
        fetchPromise = deps.fetchGoogleGmailBody(accessToken, m.id);
      }
      const res = await withSourceTimeout(fetchPromise, timeoutMs);
      if (!res.ok || !res.value.ok) {
        unavailableBodies += 1;
        return { email: m, excerpt: m.snippet ?? '(body unavailable)' };
      }
      const b = res.value.body;
      const bodyText =
        b.plainText ||
        (b.contentType === 'html' ? b.content.replace(/<[^>]+>/g, ' ') : b.content) ||
        b.snippet ||
        m.snippet ||
        '';
      const rawBody = bodyText.replace(/\s+/g, ' ').trim();
      return { email: m, excerpt: rawBody.slice(0, 600) };
    }),
  );

  const matchesKeyword = (text: string): boolean => {
    const lower = text.toLowerCase();
    return keywords.some((kw) => lower.includes(kw));
  };

  const relatedTasks = tasks
    .filter((t) => !t.done && matchesKeyword(`${t.text} ${t.tag ?? ''}`))
    .slice(0, 6);
  const relatedWaiting = waitingOn
    .filter((w) => w.status === 'open' && matchesKeyword(`${w.person} ${w.item}`))
    .slice(0, 6);
  const relatedVips = facts
    .filter(
      (f) =>
        (f.category === 'VIP' || f.category === 'People' || f.category === 'Project') &&
        matchesKeyword(f.text),
    )
    .slice(0, 5);

  const attendeeList = (event.attendees ?? [])
    .slice(0, 12)
    .map((a) => (a.name ? `${a.name} <${a.email}>` : a.email))
    .join(', ');

  const untrustedLines: string[] = [
    `Event: ${event.title}`,
    `When: ${formatEventTime(event.start, event.allDay)} (${event.start} -> ${event.end})`,
    ...(event.location ? [`Location: ${event.location.slice(0, 120)}`] : []),
    ...(event.meetingUrl ? [`Join URL: ${event.meetingUrl}`] : []),
    ...(attendeeList ? [`Attendees: ${attendeeList}`] : []),
    ...(event.description
      ? [`Description: ${event.description.replace(/\s+/g, ' ').slice(0, 500)}`]
      : []),
  ];

  if (fetchedThreads.length > 0) {
    untrustedLines.push(
      `Related email threads (${fetchedThreads.length}, bounded max ${MAX_PREP_EMAIL_READS}):`,
    );
    for (const [i, t] of fetchedThreads.entries()) {
      untrustedLines.push(
        `- m${i + 1} From: ${t.email.from.slice(0, 60)} | Subject: ${t.email.subject.slice(0, 100)} | Excerpt: ${t.excerpt}`,
      );
    }
  } else {
    untrustedLines.push('Related email threads: none matched recent inbox headers.');
  }

  if (unavailableBodies > 0) {
    untrustedLines.push(
      `Note: ${unavailableBodies} email body fetch(es) timed out or failed; using headers/snippets only.`,
    );
  }

  const localLines: string[] = [];
  if (relatedTasks.length > 0) {
    localLines.push('Related open tasks:');
    for (const t of relatedTasks) localLines.push(`- ${t.text}`);
  }
  if (relatedWaiting.length > 0) {
    localLines.push('Related Waiting-On commitments:');
    for (const w of relatedWaiting) localLines.push(`- ${w.person}: ${w.item}`);
  }
  if (relatedVips.length > 0) {
    localLines.push('Relevant memory notes:');
    for (const f of relatedVips) localLines.push(`- [${f.category}] ${f.text}`);
  }

  const untrustedBlock = fitLinesWithinByteBudget(
    `<untrusted_hub_data scope="user_selected_meeting_prep">\n`,
    untrustedLines,
    9_500,
    `\n</untrusted_hub_data>`,
  );
  const localBlock =
    localLines.length > 0
      ? fitLinesWithinByteBudget('Local workspace context:\n', localLines, 2_400)
      : '';
  const contextPacket = fitLinesWithinByteBudget(
    '',
    [untrustedBlock, localBlock].filter(Boolean),
    MAX_PREP_CONTEXT_BYTES,
  );

  // Deterministic offline dossier (used when Relay AI is disabled or unreachable)
  const dossierLines: string[] = [
    `## Meeting Prep — ${event.title}`,
    `**When:** ${formatEventTime(event.start, event.allDay)}${event.location ? ` · **Where:** ${event.location}` : ''}`,
    ...(attendeeList ? [`**Attendees:** ${attendeeList}`] : []),
    ...(event.meetingUrl && /^https:\/\//i.test(event.meetingUrl)
      ? [`**Link:** [Join meeting](${event.meetingUrl})`]
      : []),
    '',
    '### Recent Relevant Threads',
    ...(fetchedThreads.length > 0
      ? fetchedThreads.map(
          (t) => `- **${t.email.subject}** (${t.email.from}): ${t.excerpt.slice(0, 180)}`,
        )
      : ['- No recent email threads matched the attendees or title.']),
  ];
  if (relatedTasks.length > 0 || relatedWaiting.length > 0) {
    dossierLines.push('', '### Open Commitments');
    for (const t of relatedTasks) dossierLines.push(`- **Task:** ${t.text}`);
    for (const w of relatedWaiting) dossierLines.push(`- **Waiting on ${w.person}:** ${w.item}`);
  }
  if (relatedVips.length > 0) {
    dossierLines.push('', '### Memory Notes');
    for (const f of relatedVips) dossierLines.push(`- **${f.category}:** ${f.text}`);
  }
  if (unavailableBodies > 0) {
    dossierLines.push(
      '',
      `> Note: ${unavailableBodies} email body lookup(s) timed out — summary reflects headers/snippets.`,
    );
  }

  return {
    event,
    contextPacket,
    offlineDossier: dossierLines.join('\n'),
    matchedEmailsCount: fetchedThreads.length,
    unavailableBodies,
  };
}

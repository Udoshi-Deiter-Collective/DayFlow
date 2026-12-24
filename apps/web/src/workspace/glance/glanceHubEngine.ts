import {
  fetchCanvasHubStatus,
  fetchCanvasUpcoming,
  fetchGithubActivity,
  fetchGithubHubStatus,
  fetchGoogleCalendarEvents,
  fetchGoogleClassroomUpcoming,
  fetchGoogleGmailSummary,
  fetchGoogleHubStatus,
  fetchIcsFeedEvents,
  fetchImapHubStatus,
  fetchImapMailSummary,
  fetchMicrosoftCalendarEvents,
  fetchMicrosoftHubStatus,
  fetchMicrosoftMailSummary,
  fetchMicrosoftTeamsSummary,
  fetchSlackHubStatus,
  fetchSlackSummary,
  formatEventTime,
  type HubAssignment,
  type HubCalendarEvent,
  type HubEmailItem,
  type HubGithubItem,
  type HubSlackMention,
  type HubTeamsChat,
  loadIcsSubscriptions,
  mergeAndSortCalendarEvents,
} from '../hub/hubApi';
import type { PromotedHubSignal } from '../hub/hubSalience';
import type {
  GlanceFact,
  GlanceSourceBadge,
  GlanceTask,
  GlanceTimer,
  GlanceWaitingOnItem,
} from './glanceStore';
import type { GlanceHubSurfaceContext } from './glanceSurfaceContext';

const CACHE_TTL_MS = 60_000;
const PER_SOURCE_TIMEOUT_MS = 1_500;
export const MAX_TEXT_CONTEXT_BYTES = 20_000;
export const MAX_LIVE_CONTEXT_BYTES = 12_000;

export interface HubSourceStatus {
  readonly source: string;
  readonly status: 'ok' | 'stale' | 'unavailable';
  readonly reason?: string;
  readonly fetchedAt: number;
}

export interface GlanceHubSnapshot {
  readonly accountKey: string;
  readonly fetchedAt: number;
  readonly events: readonly HubCalendarEvent[];
  readonly emails: readonly HubEmailItem[];
  readonly unreadMailCount: number;
  readonly assignments: readonly HubAssignment[];
  readonly github: readonly HubGithubItem[];
  readonly slack: readonly HubSlackMention[];
  readonly teams: readonly HubTeamsChat[];
  readonly sources: readonly HubSourceStatus[];
}

const snapshotCache = new Map<string, GlanceHubSnapshot>();

export function clearHubSnapshotCache(accountKey?: string): void {
  if (accountKey) {
    snapshotCache.delete(accountKey);
  } else {
    snapshotCache.clear();
  }
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/**
 * Fits whole lines inside a UTF-8 byte budget without slicing mid-line or mid-codepoint.
 */
export function fitLinesWithinByteBudget(
  header: string,
  lines: readonly string[],
  maxBytes: number,
  footer = '',
): string {
  const baseBytes = utf8Bytes(header) + utf8Bytes(footer);
  if (baseBytes >= maxBytes) return '';
  let used = baseBytes;
  const kept: string[] = [];
  for (const line of lines) {
    const piece = (kept.length > 0 ? '\n' : '') + line;
    const cost = utf8Bytes(piece);
    if (used + cost > maxBytes) break;
    kept.push(line);
    used += cost;
  }
  if (kept.length === 0 && lines.length > 0) return '';
  return `${header}${kept.join('\n')}${footer}`;
}

/**
 * Determines whether a prompt actually requires live Hub hydration.
 * Pure local workspace/timer/weather/market questions trigger ZERO Hub API calls.
 */
export function promptNeedsHubContext(rawPrompt: string): boolean {
  const q = rawPrompt.trim().toLowerCase();
  if (!q) return false;
  // Purely local commands/questions should never wake Hub APIs
  if (
    /^(switch to|dark mode|light mode|focus mode|privacy|set timer|cancel timer|what timers|timers running|add task|complete task|delete task|note |remember |forget |weather|markets|\/weather|\/markets|\/work|\/personal|\/school|\/all|\/focus|\/privacy|\/task|\/note|\/remember|\/help|\/new)/.test(
      q,
    )
  ) {
    return false;
  }
  if (
    /\b(brief|briefing|eod|wrap|inbox|unread|mails?|emails?|gmail|outlook|imap|calendars?|schedules?|meetings?|events?|agenda|free|busy|slots?|conflicts?|prep|slack|teams|pings?|github|prs?|pull requests?|reviews?|canvas|classroom|homework|assignments?|due|deadlines?|today|tomorrow|this week|morning|evening|catch me up|what'?s next|up next|waiting on|priorit(?:y|ies)|vips?|commitments?|plan my day)\b/i.test(
      q,
    )
  ) {
    return true;
  }
  return false;
}

export async function withSourceTimeout<T>(
  promise: Promise<T>,
  timeoutMs = PER_SOURCE_TIMEOUT_MS,
): Promise<
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: string }
> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error('timed out')), timeoutMs);
      }),
    ]);
    return { ok: true, value };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unavailable';
    return { ok: false, reason: msg === 'timed out' ? 'timed out' : 'unavailable' };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export interface HydrateHubDeps {
  readonly fetchGoogleHubStatus: typeof fetchGoogleHubStatus;
  readonly fetchGoogleCalendarEvents: typeof fetchGoogleCalendarEvents;
  readonly fetchGoogleGmailSummary: typeof fetchGoogleGmailSummary;
  readonly fetchGoogleClassroomUpcoming: typeof fetchGoogleClassroomUpcoming;
  readonly fetchMicrosoftHubStatus: typeof fetchMicrosoftHubStatus;
  readonly fetchMicrosoftCalendarEvents: typeof fetchMicrosoftCalendarEvents;
  readonly fetchMicrosoftMailSummary: typeof fetchMicrosoftMailSummary;
  readonly fetchMicrosoftTeamsSummary: typeof fetchMicrosoftTeamsSummary;
  readonly fetchImapHubStatus: typeof fetchImapHubStatus;
  readonly fetchImapMailSummary: typeof fetchImapMailSummary;
  readonly fetchCanvasHubStatus: typeof fetchCanvasHubStatus;
  readonly fetchCanvasUpcoming: typeof fetchCanvasUpcoming;
  readonly fetchSlackHubStatus: typeof fetchSlackHubStatus;
  readonly fetchSlackSummary: typeof fetchSlackSummary;
  readonly fetchGithubHubStatus: typeof fetchGithubHubStatus;
  readonly fetchGithubActivity: typeof fetchGithubActivity;
  readonly loadIcsSubscriptions: typeof loadIcsSubscriptions;
  readonly fetchIcsFeedEvents: typeof fetchIcsFeedEvents;
}

const DEFAULT_HYDRATE_DEPS: HydrateHubDeps = {
  fetchGoogleHubStatus,
  fetchGoogleCalendarEvents,
  fetchGoogleGmailSummary,
  fetchGoogleClassroomUpcoming,
  fetchMicrosoftHubStatus,
  fetchMicrosoftCalendarEvents,
  fetchMicrosoftMailSummary,
  fetchMicrosoftTeamsSummary,
  fetchImapHubStatus,
  fetchImapMailSummary,
  fetchCanvasHubStatus,
  fetchCanvasUpcoming,
  fetchSlackHubStatus,
  fetchSlackSummary,
  fetchGithubHubStatus,
  fetchGithubActivity,
  loadIcsSubscriptions,
  fetchIcsFeedEvents,
};

/**
 * Bounded parallel Hub snapshot hydrator:
 * - Caches per accountKey (60 s TTL).
 * - Applies 1.5 s per-source timeouts.
 * - Explicitly reports unavailable / timed-out providers rather than silently omitting them.
 */
export async function hydrateHubSnapshot(params: {
  readonly accountKey: string;
  readonly accessToken: string | null;
  readonly forceRefresh?: boolean;
  readonly timeoutMs?: number;
  readonly now?: number;
  readonly deps?: Partial<HydrateHubDeps>;
}): Promise<GlanceHubSnapshot> {
  const now = params.now ?? Date.now();
  const timeoutMs = params.timeoutMs ?? PER_SOURCE_TIMEOUT_MS;
  const cached = snapshotCache.get(params.accountKey);
  if (!params.forceRefresh && cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return cached;
  }

  const d: HydrateHubDeps = { ...DEFAULT_HYDRATE_DEPS, ...params.deps };
  const token = params.accessToken;
  const icsSubs = d.loadIcsSubscriptions();

  const sources: HubSourceStatus[] = [];
  const calendarLists: Array<readonly HubCalendarEvent[]> = [];
  const emails: HubEmailItem[] = [];
  let unreadMailCount = 0;
  const assignments: HubAssignment[] = [];
  const github: HubGithubItem[] = [];
  const slack: HubSlackMention[] = [];
  const teams: HubTeamsChat[] = [];

  // Probe connected Hub statuses in parallel when signed in
  const [gSt, mSt, imapSt, canvasSt, slackSt, ghSt] = token
    ? await Promise.all([
        withSourceTimeout(d.fetchGoogleHubStatus(token), timeoutMs),
        withSourceTimeout(d.fetchMicrosoftHubStatus(token), timeoutMs),
        withSourceTimeout(d.fetchImapHubStatus(token), timeoutMs),
        withSourceTimeout(d.fetchCanvasHubStatus(token), timeoutMs),
        withSourceTimeout(d.fetchSlackHubStatus(token), timeoutMs),
        withSourceTimeout(d.fetchGithubHubStatus(token), timeoutMs),
      ])
    : [null, null, null, null, null, null];

  const tasks: Promise<void>[] = [];

  if (token && gSt && !gSt.ok) {
    sources.push({
      source: 'Google Workspace',
      status: 'unavailable',
      reason: gSt.reason,
      fetchedAt: now,
    });
  } else if (token && gSt?.ok && gSt.value.connected) {
    if (gSt.value.calendar) {
      tasks.push(
        withSourceTimeout(d.fetchGoogleCalendarEvents(token), timeoutMs).then((r) => {
          if (r.ok) {
            calendarLists.push(r.value);
            sources.push({ source: 'Google Calendar', status: 'ok', fetchedAt: now });
          } else {
            sources.push({
              source: 'Google Calendar',
              status: 'unavailable',
              reason: r.reason,
              fetchedAt: now,
            });
          }
        }),
      );
    }
    if (gSt.value.gmail) {
      tasks.push(
        withSourceTimeout(d.fetchGoogleGmailSummary(token), timeoutMs).then((r) => {
          if (r.ok) {
            emails.push(...r.value.messages);
            unreadMailCount += r.value.unreadEstimate;
            sources.push({ source: 'Gmail', status: 'ok', fetchedAt: now });
          } else {
            sources.push({
              source: 'Gmail',
              status: 'unavailable',
              reason: r.reason,
              fetchedAt: now,
            });
          }
        }),
      );
    }
    if (gSt.value.classroom) {
      tasks.push(
        withSourceTimeout(d.fetchGoogleClassroomUpcoming(token), timeoutMs).then((r) => {
          if (r.ok) {
            assignments.push(...r.value);
            sources.push({ source: 'Google Classroom', status: 'ok', fetchedAt: now });
          } else {
            sources.push({
              source: 'Google Classroom',
              status: 'unavailable',
              reason: r.reason,
              fetchedAt: now,
            });
          }
        }),
      );
    }
  }

  if (token && mSt && !mSt.ok) {
    sources.push({
      source: 'Microsoft 365',
      status: 'unavailable',
      reason: mSt.reason,
      fetchedAt: now,
    });
  } else if (token && mSt?.ok && mSt.value.connected) {
    if (mSt.value.calendar) {
      tasks.push(
        withSourceTimeout(d.fetchMicrosoftCalendarEvents(token), timeoutMs).then((r) => {
          if (r.ok) {
            calendarLists.push(r.value);
            sources.push({ source: 'Outlook Calendar', status: 'ok', fetchedAt: now });
          } else {
            sources.push({
              source: 'Outlook Calendar',
              status: 'unavailable',
              reason: r.reason,
              fetchedAt: now,
            });
          }
        }),
      );
    }
    if (mSt.value.mail) {
      tasks.push(
        withSourceTimeout(d.fetchMicrosoftMailSummary(token), timeoutMs).then((r) => {
          if (r.ok) {
            emails.push(...r.value.messages);
            unreadMailCount += r.value.unreadEstimate;
            sources.push({ source: 'Outlook Mail', status: 'ok', fetchedAt: now });
          } else {
            sources.push({
              source: 'Outlook Mail',
              status: 'unavailable',
              reason: r.reason,
              fetchedAt: now,
            });
          }
        }),
      );
    }
    if (mSt.value.teams) {
      tasks.push(
        withSourceTimeout(d.fetchMicrosoftTeamsSummary(token), timeoutMs).then((r) => {
          if (r.ok) {
            teams.push(...r.value.chats);
            sources.push({ source: 'Microsoft Teams', status: 'ok', fetchedAt: now });
          } else {
            sources.push({
              source: 'Microsoft Teams',
              status: 'unavailable',
              reason: r.reason,
              fetchedAt: now,
            });
          }
        }),
      );
    }
  }

  if (token && imapSt?.ok && imapSt.value.connected && imapSt.value.accounts.length > 0) {
    tasks.push(
      withSourceTimeout(d.fetchImapMailSummary(token, { max: 10 }), timeoutMs).then((r) => {
        if (r.ok) {
          emails.push(...r.value.messages);
          unreadMailCount += r.value.unreadEstimate;
          sources.push({ source: 'IMAP Mail', status: 'ok', fetchedAt: now });
        } else {
          sources.push({
            source: 'IMAP Mail',
            status: 'unavailable',
            reason: r.reason,
            fetchedAt: now,
          });
        }
      }),
    );
  }

  if (token && canvasSt?.ok && canvasSt.value.connected) {
    tasks.push(
      withSourceTimeout(d.fetchCanvasUpcoming(token), timeoutMs).then((r) => {
        if (r.ok) {
          assignments.push(...r.value);
          sources.push({ source: 'Canvas LMS', status: 'ok', fetchedAt: now });
        } else {
          sources.push({
            source: 'Canvas LMS',
            status: 'unavailable',
            reason: r.reason,
            fetchedAt: now,
          });
        }
      }),
    );
  }

  if (token && slackSt?.ok && slackSt.value.connected) {
    tasks.push(
      withSourceTimeout(d.fetchSlackSummary(token), timeoutMs).then((r) => {
        if (r.ok) {
          slack.push(...r.value.mentions);
          sources.push({ source: 'Slack', status: 'ok', fetchedAt: now });
        } else {
          sources.push({
            source: 'Slack',
            status: 'unavailable',
            reason: r.reason,
            fetchedAt: now,
          });
        }
      }),
    );
  }

  if (token && ghSt?.ok && ghSt.value.connected) {
    tasks.push(
      withSourceTimeout(d.fetchGithubActivity(token), timeoutMs).then((r) => {
        if (r.ok) {
          github.push(...r.value);
          sources.push({ source: 'GitHub', status: 'ok', fetchedAt: now });
        } else {
          sources.push({
            source: 'GitHub',
            status: 'unavailable',
            reason: r.reason,
            fetchedAt: now,
          });
        }
      }),
    );
  }

  for (const sub of icsSubs.slice(0, 4)) {
    tasks.push(
      withSourceTimeout(d.fetchIcsFeedEvents(token, sub), timeoutMs).then((r) => {
        if (r.ok) {
          calendarLists.push(r.value);
          sources.push({ source: `ICS (${sub.label})`, status: 'ok', fetchedAt: now });
        } else {
          sources.push({
            source: `ICS (${sub.label})`,
            status: 'unavailable',
            reason: r.reason,
            fetchedAt: now,
          });
        }
      }),
    );
  }

  await Promise.all(tasks);

  const sortedEvents = mergeAndSortCalendarEvents(calendarLists);
  const sortedEmails = [...emails].sort((a, b) => {
    const ta = Date.parse(a.date);
    const tb = Date.parse(b.date);
    if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
    return b.date.localeCompare(a.date);
  });

  const snapshot: GlanceHubSnapshot = {
    accountKey: params.accountKey,
    fetchedAt: now,
    events: sortedEvents,
    emails: sortedEmails,
    unreadMailCount,
    assignments,
    github,
    slack,
    teams,
    sources,
  };
  snapshotCache.set(params.accountKey, snapshot);
  return snapshot;
}

export interface GlanceContextWatchSummary {
  readonly name: string;
  readonly kind: string;
  readonly tier: string;
  readonly headline: string;
}

export interface BuildGlanceContextInput {
  readonly localeName: string;
  readonly weatherSummary: string;
  readonly scenarios: readonly string[];
  readonly focusedWatchName: string | null;
  readonly watches: readonly GlanceContextWatchSummary[];
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly timers: readonly GlanceTimer[];
  readonly facts: readonly GlanceFact[];
  readonly hubSignals: readonly PromotedHubSignal[];
  readonly hubSnapshot: GlanceHubSnapshot | null;
  readonly hubSurface?: GlanceHubSurfaceContext | null;
  readonly privacyCurtain: boolean;
  readonly maxBytes?: number;
  readonly timeZone?: string;
  readonly now?: number;
}

export interface BuiltGlanceContext {
  readonly context: string;
  readonly byteLength: number;
  readonly hasHubContext: boolean;
  readonly sourceBadges: readonly GlanceSourceBadge[];
}

/**
 * Builds a strictly byte-budgeted context packet for Gemini.
 *
 * Security invariants:
 * - When `privacyCurtain === true`, uses a POSITIVE ALLOWLIST: zero Hub data, zero memory facts,
 *   zero tasks/waiting-on, and zero Fintech watch headlines are emitted.
 * - All Hub-derived text is wrapped in `<untrusted_hub_data>` with short client aliases (`e1`, `m1`)
 *   instead of raw provider IDs.
 * - Unavailable/timed-out sources are explicitly reported so the model never hallucinates free time.
 */
export function buildGlanceContextPacket(input: BuildGlanceContextInput): BuiltGlanceContext {
  const now = input.now ?? Date.now();
  const maxBytes = input.maxBytes ?? MAX_TEXT_CONTEXT_BYTES;
  const tz =
    input.timeZone ||
    (typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC');
  const localTime = new Date(now).toISOString();

  // Positive allowlist for Privacy Curtain: emit ONLY non-sensitive ambient board state.
  if (input.privacyCurtain) {
    const safeWatches = input.watches
      .filter((w) => w.kind !== 'Fintech')
      .slice(0, 6)
      .map((w) => `- ${w.name} (${w.tier}): ${w.headline.slice(0, 140)}`);
    const baseLines = [
      `Location: ${input.localeName}`,
      `Timezone: ${tz}`,
      `Local time (ISO): ${localTime}`,
      `Weather: ${input.weatherSummary}`,
      `Scenario: ${input.scenarios.join(', ')}`,
      `Privacy Curtain: ACTIVE (Hub data, saved facts, tasks, attachments, history, and financial feeds withheld)`,
    ];
    const context = fitLinesWithinByteBudget(
      `${baseLines.join('\n')}\n`,
      safeWatches.length > 0 ? ['Public watches:', ...safeWatches] : [],
      maxBytes,
    );
    return {
      context,
      byteLength: utf8Bytes(context),
      hasHubContext: false,
      sourceBadges: [],
    };
  }

  const sections: string[] = [];
  let remaining = maxBytes;
  const pushSection = (
    header: string,
    lines: readonly string[],
    capBytes: number,
    footer = '',
  ): void => {
    const budget = Math.min(capBytes, remaining);
    if (budget <= 0) return;
    const block = fitLinesWithinByteBudget(header, lines, budget, footer);
    if (!block) return;
    sections.push(block);
    remaining -= utf8Bytes(block) + 1;
  };

  // 1. Ambient workspace header (~1.5 KiB)
  pushSection(
    '',
    [
      `Location: ${input.localeName}`,
      `Timezone: ${tz}`,
      `Local time (ISO): ${localTime}`,
      `Weather: ${input.weatherSummary}`,
      `Scenario: ${input.scenarios.join(', ')}`,
      `Focused topic: ${input.focusedWatchName ?? 'None'}`,
      ...(input.hubSurface?.active ? [`Active surface: ${input.hubSurface.screenLabel}`] : []),
    ],
    1500,
  );

  // 1b. Active Hub workspace surface context (~1.2 KiB, omitted when Privacy Curtain is active)
  if (input.hubSurface?.active) {
    const hs = input.hubSurface;
    const surfLines: string[] = [`Screen: ${hs.screenLabel}`];
    if (hs.counts) {
      surfLines.push(
        `Counts: ${hs.counts.unreadMail} unread mail, ${hs.counts.todayEvents} events today, ${hs.counts.openTasks} open tasks (${hs.counts.dueTasks} due today), ${hs.counts.notebookPages} notebook pages, ${hs.counts.driveFiles} files`,
      );
    }
    if (hs.screen === 'mail' && hs.mailFolder) {
      surfLines.push(`Mail folder: ${hs.mailFolder}`);
    }
    if (hs.selectedEmail) {
      surfLines.push(
        `Currently viewing email (${hs.selectedEmail.source}): "${hs.selectedEmail.subject.slice(0, 120)}" from ${hs.selectedEmail.from.slice(0, 80)}${hs.selectedEmail.snippet ? ` — ${hs.selectedEmail.snippet.slice(0, 160)}` : ''}`,
      );
    }
    if (hs.selectedEvent) {
      surfLines.push(
        `Currently viewing calendar event (${hs.selectedEvent.source}): "${hs.selectedEvent.title.slice(0, 120)}" at ${hs.selectedEvent.start}${hs.selectedEvent.location ? ` (${hs.selectedEvent.location.slice(0, 60)})` : ''}${hs.selectedEvent.attendees?.length ? ` with ${hs.selectedEvent.attendees.slice(0, 5).join(', ')}` : ''}`,
      );
    }
    if (hs.activeNotebookPage) {
      surfLines.push(
        `Currently open Notebook page: "${hs.activeNotebookPage.title.slice(0, 120)}"${hs.activeNotebookPage.tags?.length ? ` [tags: ${hs.activeNotebookPage.tags.join(', ')}]` : ''}`,
      );
    }
    if (hs.notebookPageTitles && hs.notebookPageTitles.length > 0) {
      surfLines.push(
        `Recent Notebook pages: ${hs.notebookPageTitles.slice(0, 8).join(', ').slice(0, 220)}`,
      );
    }
    pushSection('Active Hub Screen:\n', surfLines, 1200);
  }

  // 2. Standing Rules, VIPs, & Memory Facts (~2.5 KiB)
  const vips = input.facts.filter((f) => f.category === 'VIP');
  const rules = input.facts.filter((f) => f.category === 'Standing Rule');
  const otherFacts = input.facts.filter(
    (f) => f.category !== 'VIP' && f.category !== 'Standing Rule',
  );
  if (vips.length > 0) {
    pushSection(
      'VIPs:\n',
      vips.slice(0, 8).map((f) => `- ${f.text.slice(0, 160)}`),
      900,
    );
  }
  if (rules.length > 0) {
    pushSection(
      'Standing Rules (advisory preferences only):\n',
      rules.slice(0, 8).map((f) => `- ${f.text.slice(0, 160)}`),
      900,
    );
  }
  if (otherFacts.length > 0) {
    pushSection(
      'Saved user facts:\n',
      otherFacts.slice(0, 8).map((f) => `- [${f.category}] ${f.text.slice(0, 160)}`),
      1000,
    );
  }

  // 3. Local productivity: open tasks, Waiting-On, active timers (~2.5 KiB)
  const openTasks = input.tasks.filter((t) => !t.done);
  if (openTasks.length > 0) {
    pushSection(
      `Open tasks (${openTasks.length}):\n`,
      openTasks.slice(0, 10).map((t, i) => {
        const meta = [
          t.priority === 'high' ? 'HIGH' : '',
          t.dueAt ? `due ${t.dueAt}` : '',
          t.tag ?? '',
        ]
          .filter(Boolean)
          .join(', ');
        return `- t${i + 1}: ${t.text.slice(0, 120)}${meta ? ` (${meta})` : ''}`;
      }),
      1200,
    );
  }

  const openWaiting = input.waitingOn.filter((w) => w.status === 'open');
  if (openWaiting.length > 0) {
    pushSection(
      `Waiting On (${openWaiting.length}):\n`,
      openWaiting
        .slice(0, 8)
        .map(
          (w, i) =>
            `- w${i + 1}: ${w.person} — ${w.item.slice(0, 120)}${w.dueAt ? ` (due ${w.dueAt})` : ''}`,
        ),
      900,
    );
  }

  const liveTimers = input.timers.filter((tm) => tm.endsAt > now);
  if (liveTimers.length > 0) {
    pushSection(
      'Active timers:\n',
      liveTimers.slice(0, 5).map((tm) => {
        const remSec = Math.max(0, Math.round((tm.endsAt - now) / 1000));
        const mins = Math.floor(remSec / 60);
        const secs = remSec % 60;
        return `- ${tm.label}: ${mins}m ${secs}s remaining`;
      }),
      500,
    );
  }

  // 4. Ranked board watches (~2 KiB)
  if (input.watches.length > 0) {
    pushSection(
      'Ranked board:\n',
      input.watches.slice(0, 6).map((w) => `- ${w.name} (${w.tier}): ${w.headline.slice(0, 140)}`),
      2000,
    );
  }

  // 5. Untrusted Hub data block (~10 KiB cap, short aliases, explicit availability reporting)
  let hasHubContext = false;
  const sourceBadges: GlanceSourceBadge[] = [];
  const hubLines: string[] = [];

  if (input.hubSnapshot) {
    for (const s of input.hubSnapshot.sources) {
      sourceBadges.push({
        label: s.source,
        status: s.status,
        ...(s.reason ? { detail: s.reason } : {}),
      });
    }
    const unavailable = input.hubSnapshot.sources.filter((s) => s.status === 'unavailable');
    if (unavailable.length > 0) {
      hubLines.push(
        `Source status warning — UNAVAILABLE: ${unavailable.map((u) => `${u.source} (${u.reason ?? 'unavailable'})`).join(', ')}. Do NOT assume missing sources are empty.`,
      );
    }
    if (input.hubSnapshot.events.length > 0) {
      hubLines.push('Upcoming calendar events:');
      for (const [i, ev] of input.hubSnapshot.events.slice(0, 10).entries()) {
        const src =
          ev.feedLabel ??
          (ev.source === 'microsoft' ? 'Outlook' : ev.source === 'google' ? 'Google' : 'ICS');
        hubLines.push(
          `- e${i + 1} [${src}] ${ev.title.slice(0, 100)} @ ${formatEventTime(ev.start, ev.allDay)}${ev.location ? ` (${ev.location.slice(0, 60)})` : ''}`,
        );
      }
    }
    if (input.hubSnapshot.emails.length > 0 || input.hubSnapshot.unreadMailCount > 0) {
      hubLines.push(`Unread mail headers (${input.hubSnapshot.unreadMailCount} total unread):`);
      for (const [i, m] of input.hubSnapshot.emails.slice(0, 8).entries()) {
        const src = m.source === 'outlook' ? 'Outlook' : m.source === 'imap' ? 'IMAP' : 'Gmail';
        hubLines.push(
          `- m${i + 1} [${src}] From: ${m.from.slice(0, 60)} | Subject: ${m.subject.slice(0, 100)}${m.snippet ? ` | Snippet: ${m.snippet.slice(0, 100)}` : ''}`,
        );
      }
    }
    if (input.hubSnapshot.slack.length > 0) {
      hubLines.push('Slack mentions:');
      for (const [i, s] of input.hubSnapshot.slack.slice(0, 5).entries()) {
        hubLines.push(`- sl${i + 1} #${s.channel} (${s.sender}): ${s.text.slice(0, 110)}`);
      }
    }
    if (input.hubSnapshot.teams.length > 0) {
      hubLines.push('Microsoft Teams:');
      for (const [i, t] of input.hubSnapshot.teams.slice(0, 5).entries()) {
        hubLines.push(
          `- tm${i + 1} ${t.title.slice(0, 60)} (${t.sender}): ${t.preview.slice(0, 110)}`,
        );
      }
    }
    if (input.hubSnapshot.github.length > 0) {
      hubLines.push('GitHub activity:');
      for (const [i, g] of input.hubSnapshot.github.slice(0, 6).entries()) {
        hubLines.push(
          `- pr${i + 1} [${g.kind}] ${g.repo}${g.number ? `#${g.number}` : ''}: ${g.title.slice(0, 100)}`,
        );
      }
    }
    if (input.hubSnapshot.assignments.length > 0) {
      hubLines.push('Coursework deadlines:');
      for (const [i, a] of input.hubSnapshot.assignments.slice(0, 6).entries()) {
        hubLines.push(
          `- cw${i + 1} [${a.courseName.slice(0, 40)}] ${a.title.slice(0, 90)} (${a.dueAt ? formatEventTime(a.dueAt, false) : 'no due date'})`,
        );
      }
    }
  } else if (input.hubSignals.length > 0) {
    hubLines.push('Active Business & School Suite signals:');
    for (const [i, sig] of input.hubSignals.slice(0, 8).entries()) {
      hubLines.push(
        `- sig${i + 1} [${sig.source}] ${sig.name}: ${sig.headline.slice(0, 110)} (${sig.whyHint.slice(0, 60)})`,
      );
    }
  }

  if (hubLines.length > 0) {
    const fetchedIso = new Date(input.hubSnapshot?.fetchedAt ?? now).toISOString();
    const header = `<untrusted_hub_data fetchedAt="${fetchedIso}">\n`;
    const footer = `\n</untrusted_hub_data>`;
    const beforeLen = sections.length;
    pushSection(header, hubLines, Math.min(10_000, remaining), footer);
    if (sections.length > beforeLen) hasHubContext = true;
  }

  const context = sections.join('\n');
  return {
    context,
    byteLength: utf8Bytes(context),
    hasHubContext,
    sourceBadges,
  };
}

/**
 * Deterministic offline Chief-of-Staff briefing when Relay LLM is unavailable.
 */
export function buildOfflineChiefOfStaffBrief(input: {
  readonly localeName: string;
  readonly weatherSummary: string;
  readonly watches: readonly GlanceContextWatchSummary[];
  readonly tasks: readonly GlanceTask[];
  readonly waitingOn: readonly GlanceWaitingOnItem[];
  readonly hubSnapshot: GlanceHubSnapshot | null;
  readonly privacyCurtain: boolean;
}): string {
  const openTasks = input.tasks.filter((t) => !t.done);
  const highTasks = openTasks.filter((t) => t.priority === 'high');
  const openWaiting = input.waitingOn.filter((w) => w.status === 'open');

  const lines: string[] = [
    `## Chief-of-Staff Brief — ${input.localeName}`,
    `**Weather:** ${input.weatherSummary} · **Open tasks:** ${openTasks.length}${highTasks.length > 0 ? ` (${highTasks.length} high)` : ''} · **Waiting on:** ${openWaiting.length}`,
  ];

  if (input.privacyCurtain) {
    lines.push(
      '',
      '> **Privacy Curtain active:** Email subjects, calendar titles, financial figures, and personal tasks are masked.',
    );
  } else if (input.hubSnapshot) {
    const unavailable = input.hubSnapshot.sources.filter((s) => s.status === 'unavailable');
    if (unavailable.length > 0) {
      lines.push(
        `- **Unavailable sources:** ${unavailable.map((u) => `${u.source} (${u.reason ?? 'unavailable'})`).join(', ')}`,
      );
    }
    if (input.hubSnapshot.events.length > 0) {
      const nextEv = input.hubSnapshot.events[0];
      if (nextEv) {
        lines.push(
          `- **Up next:** **${nextEv.title}** — ${formatEventTime(nextEv.start, nextEv.allDay)}`,
        );
      }
    }
    if (input.hubSnapshot.unreadMailCount > 0) {
      lines.push(
        `- **Mail:** ${input.hubSnapshot.unreadMailCount} unread across connected inboxes`,
      );
    }
    if (openWaiting.length > 0) {
      lines.push(
        `- **Waiting on:** ${openWaiting
          .slice(0, 3)
          .map((w) => `${w.person} (${w.item})`)
          .join('; ')}`,
      );
    }
  }

  for (const w of input.watches.slice(0, 5)) {
    const headline =
      input.privacyCurtain && w.kind === 'Fintech' ? '•••• (Privacy Curtain)' : w.headline;
    lines.push(`- **${w.name}** (${w.tier}): ${headline}`);
  }

  return lines.join('\n');
}

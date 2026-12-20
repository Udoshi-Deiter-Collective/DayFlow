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
  fetchMicrosoftCalendarEvents,
  fetchMicrosoftHubStatus,
  fetchMicrosoftMailSummary,
  findUpNextEvent,
  formatEventTime,
  type HubAssignment,
  type HubCalendarEvent,
  type HubEmailItem,
  loadIcsSubscriptions,
  mergeAndSortCalendarEvents,
} from '../hub/hubApi';
import type { PromotedHubSignal } from '../hub/hubSalience';

export type HubSlashCommand = '/inbox' | '/next' | '/due' | '/prs';

export function matchHubSlashCommand(raw: string): HubSlashCommand | null {
  const lower = raw.trim().toLowerCase();
  if (lower === '/inbox' || lower === '/next' || lower === '/due' || lower === '/prs') {
    return lower;
  }
  return null;
}

/**
 * Formats active high-salience Business & School Suite signals for Glance's LLM prompt context.
 * Strictly honors Privacy Curtain (`P`) by withholding personal titles/senders when masked.
 */
export function formatHubContextForGlance(
  signals: readonly PromotedHubSignal[],
  masked: boolean,
): string {
  if (signals.length === 0) return '';
  if (masked) {
    return `Business & School Suite (${signals.length} active signals; details masked by Privacy Curtain)`;
  }
  const lines = signals.map((s) => `- ${s.name} (${s.source}): ${s.headline} [${s.whyHint}]`);
  return `Active Business & School Suite signals:\n${lines.join('\n')}`;
}

export interface GlanceHubCommandOptions {
  readonly accessToken: string | null;
  readonly masked: boolean;
}

/**
 * Executes live `/inbox`, `/next`, `/due`, and `/prs` slash commands directly inside Glance,
 * backed by Relay's stateless `/v1/integrations/*` endpoints and local ICS feeds.
 */
export async function runGlanceHubCommand(
  cmd: HubSlashCommand,
  opts: GlanceHubCommandOptions,
): Promise<string> {
  const { accessToken, masked } = opts;

  if (cmd === '/inbox') {
    if (!accessToken) {
      return 'Sign in and connect **Google Workspace** or **Microsoft 365** in **Hub → Manage Connections** to triage live unread email with `/inbox`.';
    }
    const [gStatus, mStatus] = await Promise.all([
      fetchGoogleHubStatus(accessToken),
      fetchMicrosoftHubStatus(accessToken),
    ]);
    const hasGmail = gStatus.connected && gStatus.gmail;
    const hasOutlook = mStatus.connected && mStatus.mail;
    if (!hasGmail && !hasOutlook) {
      return 'No mailbox connected yet. Open **Hub → Manage Connections** to link **Gmail** or **Outlook**.';
    }
    const [gData, mData] = await Promise.all([
      hasGmail
        ? fetchGoogleGmailSummary(accessToken)
        : Promise.resolve({ unreadEstimate: 0, messages: [] as readonly HubEmailItem[] }),
      hasOutlook
        ? fetchMicrosoftMailSummary(accessToken)
        : Promise.resolve({ unreadEstimate: 0, messages: [] as readonly HubEmailItem[] }),
    ]);
    const totalUnread = gData.unreadEstimate + mData.unreadEstimate;
    if (masked) {
      return `### Inbox Triage\n**${totalUnread} unread** across connected mailboxes — senders and subjects are masked while **Privacy Curtain** (\`P\`) is active.`;
    }
    const merged = [...gData.messages, ...mData.messages].sort((a, b) => {
      const ta = Date.parse(a.date);
      const tb = Date.parse(b.date);
      if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
      return b.date.localeCompare(a.date);
    });
    if (merged.length === 0) {
      return '### Inbox Triage\nInbox zero — no unread messages across your connected mailboxes.';
    }
    const lines = merged.slice(0, 6).map((m) => {
      const badge = m.source === 'outlook' ? 'Outlook' : 'Gmail';
      return `- **${m.subject}** (${badge} · ${m.from}) — [Open](${m.url})`;
    });
    return [`### Inbox Triage (${totalUnread} unread)`, ...lines].join('\n');
  }

  if (cmd === '/next') {
    const icsSubs = loadIcsSubscriptions();
    const [gStatus, mStatus] = accessToken
      ? await Promise.all([fetchGoogleHubStatus(accessToken), fetchMicrosoftHubStatus(accessToken)])
      : [null, null];

    const lists: Promise<readonly HubCalendarEvent[]>[] = [];
    if (accessToken && gStatus?.connected && gStatus.calendar) {
      lists.push(fetchGoogleCalendarEvents(accessToken));
    }
    if (accessToken && mStatus?.connected && mStatus.calendar) {
      lists.push(fetchMicrosoftCalendarEvents(accessToken));
    }
    for (const sub of icsSubs) {
      lists.push(fetchIcsFeedEvents(accessToken, sub));
    }
    if (lists.length === 0) {
      return 'No calendar connected yet. Open **Hub → Manage Connections** to connect **Google Calendar**, **Outlook**, or paste a Canvas/school **ICS feed**.';
    }
    const resolved = await Promise.all(lists);
    const events = mergeAndSortCalendarEvents(resolved);
    if (events.length === 0) {
      return '### Upcoming Schedule\nYour calendar is clear — no upcoming events in the next 14 days.';
    }
    if (masked) {
      return `### Upcoming Schedule\n**${events.length} upcoming events** — titles and meeting links are masked while **Privacy Curtain** (\`P\`) is active.`;
    }
    const upNext = findUpNextEvent(events);
    const lines: string[] = ['### Upcoming Schedule'];
    if (upNext) {
      const join = upNext.meetingUrl ? ` · [Join meeting](${upNext.meetingUrl})` : '';
      lines.push(
        `- **Up next:** **${upNext.title}** — ${formatEventTime(upNext.start, upNext.allDay)}${join}`,
      );
    }
    for (const ev of events.filter((e) => e !== upNext).slice(0, 5)) {
      const src =
        ev.feedLabel ??
        (ev.source === 'microsoft' ? 'Outlook' : ev.source === 'google' ? 'Google' : 'ICS');
      lines.push(`- ${ev.title} (${src}) — ${formatEventTime(ev.start, ev.allDay)}`);
    }
    return lines.join('\n');
  }

  if (cmd === '/due') {
    if (!accessToken) {
      return 'Sign in and connect **Canvas LMS** or **Google Classroom** in **Hub → Manage Connections** to track coursework deadlines with `/due`.';
    }
    const [gStatus, cStatus] = await Promise.all([
      fetchGoogleHubStatus(accessToken),
      fetchCanvasHubStatus(accessToken),
    ]);
    const hasClassroom = gStatus.connected && gStatus.classroom;
    const hasCanvas = cStatus.connected;
    if (!hasClassroom && !hasCanvas) {
      return 'No LMS connected yet. Open **Hub → Manage Connections** to connect **Canvas LMS** (zero IT approval) or **Google Classroom**.';
    }
    const [classList, canvasList] = await Promise.all([
      hasClassroom
        ? fetchGoogleClassroomUpcoming(accessToken)
        : Promise.resolve([] as readonly HubAssignment[]),
      hasCanvas
        ? fetchCanvasUpcoming(accessToken)
        : Promise.resolve([] as readonly HubAssignment[]),
    ]);
    const all = [...classList, ...canvasList].sort((a, b) => {
      if (!a.dueAt && !b.dueAt) return 0;
      if (!a.dueAt) return 1;
      if (!b.dueAt) return -1;
      return a.dueAt.localeCompare(b.dueAt);
    });
    if (all.length === 0) {
      return '### Upcoming Coursework\nAll caught up — no upcoming assignments found.';
    }
    if (masked) {
      return `### Upcoming Coursework\n**${all.length} upcoming assignments** — details are masked while **Privacy Curtain** (\`P\`) is active.`;
    }
    const lines = all.slice(0, 8).map((cw) => {
      const due = cw.dueAt ? `Due ${formatEventTime(cw.dueAt, false)}` : 'No due date';
      const link = cw.url ? ` — [Open](${cw.url})` : '';
      return `- **${cw.courseName}:** ${cw.title} (${due})${link}`;
    });
    return ['### Upcoming Coursework', ...lines].join('\n');
  }

  // '/prs'
  if (!accessToken) {
    return 'Sign in and connect **GitHub** in **Hub → Manage Connections** to inspect PR review requests and notifications with `/prs`.';
  }
  const ghStatus = await fetchGithubHubStatus(accessToken);
  if (!ghStatus.connected) {
    return 'GitHub is not connected yet. Open **Hub → Manage Connections** to link your GitHub account.';
  }
  const items = await fetchGithubActivity(accessToken);
  if (items.length === 0) {
    return `### GitHub Activity (@${ghStatus.login ?? 'you'})\nAll clear — no pending PR review requests or unread notifications.`;
  }
  if (masked) {
    return `### GitHub Activity\n**${items.length} open items** — repository and PR titles are masked while **Privacy Curtain** (\`P\`) is active.`;
  }
  const lines = items.slice(0, 8).map((item) => {
    const tag =
      item.kind === 'review' ? 'PR Review' : item.kind === 'assigned' ? 'Assigned' : 'Notification';
    const num = item.number ? ` #${item.number}` : '';
    return `- **${tag}** · \`${item.repo}${num}\` — ${item.title} ([Open](${item.url}))`;
  });
  return [`### GitHub Activity (@${ghStatus.login ?? 'you'})`, ...lines].join('\n');
}

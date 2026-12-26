import type { AnyFormInput } from '@dayflow/forms';
import type { HubAssignment, HubCalendarEvent, HubEmailItem, HubGithubItem } from './hubApi';

export interface HubSalienceInput {
  readonly emails: readonly HubEmailItem[];
  readonly unreadCount: number;
  readonly calendarEvents: readonly HubCalendarEvent[];
  readonly assignments: readonly HubAssignment[];
  readonly githubItems: readonly HubGithubItem[];
  readonly nowMs?: number;
}

/**
 * High-salience Business & School Suite deviation eligible for promotion into
 * `BoardEnginePort`. When all connected suites are calm, zero signals are emitted.
 */
export interface PromotedHubSignal {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly source: string;
  readonly mode: 'Alert me' | 'Daily brief';
  readonly urgent: boolean;
  readonly updateCount: number;
  readonly latestAt: number;
  readonly whyHint: string;
  readonly headline: string;
  readonly dek: string;
  readonly age: string;
  readonly url?: string;
  /** Instead of the one status row. */
  readonly forms?: readonly AnyFormInput[];
}

const IMMINENT_MEETING_MS = 20 * 60_000;
const IN_PROGRESS_WINDOW_MS = 15 * 60_000;
const DUE_SOON_MS = 24 * 3_600_000;
const OVERDUE_GRACE_MS = 2 * 3_600_000;
const UNREAD_SPIKE_THRESHOLD = 15;

/**
 * Pure, calm-by-default salience evaluator for Phase 5.2 Wave S4.
 * Promotes only genuine deviations (meeting in <= 20m, assignment due in <= 24h,
 * GitHub PR review requests, or unread mailbox spike) into `BoardEnginePort`.
 */
export function evaluateHubSalience(input: HubSalienceInput): readonly PromotedHubSignal[] {
  const now = input.nowMs ?? Date.now();
  const signals: PromotedHubSignal[] = [];

  // 1. Imminent or in-progress meeting (<= 20 min away or started <= 15 min ago)
  const imminentMeeting = input.calendarEvents.find((ev) => {
    if (ev.allDay) return false;
    const startMs = Date.parse(ev.start);
    if (!Number.isFinite(startMs)) return false;
    const delta = startMs - now;
    return delta <= IMMINENT_MEETING_MS && delta >= -IN_PROGRESS_WINDOW_MS;
  });

  if (imminentMeeting) {
    const startMs = Date.parse(imminentMeeting.start);
    const minsAway = Math.round((startMs - now) / 60_000);
    const timing = minsAway <= 0 ? 'In progress now' : `Starts in ${minsAway} min`;
    const providerLabel =
      imminentMeeting.feedLabel ??
      (imminentMeeting.source === 'microsoft'
        ? 'Outlook Calendar'
        : imminentMeeting.source === 'google'
          ? 'Google Calendar'
          : 'ICS Calendar');
    signals.push({
      id: 'hub-meeting-up-next',
      name: 'Up next meeting',
      kind: 'Tech & work',
      source: providerLabel,
      mode: 'Alert me',
      urgent: true,
      updateCount: 1,
      latestAt: now,
      whyHint: `${timing}${imminentMeeting.meetingUrl ? ' · 1-click Join ready' : ''}`,
      headline: imminentMeeting.title,
      dek: imminentMeeting.meetingUrl
        ? `${timing} · Open to join directly.`
        : `${timing}${imminentMeeting.location ? ` · ${imminentMeeting.location}` : ''}`,
      age: timing,
      ...(imminentMeeting.meetingUrl || imminentMeeting.url
        ? { url: imminentMeeting.meetingUrl || imminentMeeting.url }
        : {}),
    });
  }

  // 2. Canvas LMS or Google Classroom assignment due within 24 hours
  const dueSoon = input.assignments.filter((a) => {
    if (!a.dueAt) return false;
    const dueMs = Date.parse(a.dueAt);
    if (!Number.isFinite(dueMs)) return false;
    const delta = dueMs - now;
    return delta <= DUE_SOON_MS && delta >= -OVERDUE_GRACE_MS;
  });

  if (dueSoon.length > 0) {
    const first = dueSoon[0];
    if (first) {
      const dueMs = Date.parse(first.dueAt);
      const hoursLeft = Math.max(0, Math.round((dueMs - now) / 3_600_000));
      const dueLabel =
        dueMs < now ? 'Due just now' : hoursLeft < 1 ? 'Due within 1 hour' : `Due in ${hoursLeft}h`;
      const lmsLabel = first.source === 'canvas' ? 'Canvas LMS' : 'Google Classroom';
      signals.push({
        id: 'hub-assignment-due',
        name: 'Coursework due',
        kind: 'Science & edu',
        source: lmsLabel,
        mode: 'Alert me',
        urgent: true,
        updateCount: dueSoon.length,
        latestAt: now - 1000,
        whyHint: `${dueSoon.length} ${dueSoon.length === 1 ? 'assignment' : 'assignments'} due within 24h (${lmsLabel})`,
        headline: `${first.courseName}: ${first.title}`,
        dek:
          dueSoon.length > 1
            ? `${dueLabel} · +${dueSoon.length - 1} more due within 24 hours.`
            : `${dueLabel} on ${lmsLabel}.`,
        age: dueLabel,
        ...(first.url ? { url: first.url } : {}),
      });
    }
  }

  // 3. GitHub PR review requests awaiting user action
  const reviews = input.githubItems.filter((g) => g.kind === 'review');
  if (reviews.length > 0) {
    const lead = reviews[0];
    if (lead) {
      signals.push({
        id: 'hub-pr-reviews',
        name: 'PR reviews requested',
        kind: 'Tech & work',
        source: 'GitHub',
        mode: reviews.length >= 2 ? 'Alert me' : 'Daily brief',
        urgent: reviews.length >= 2,
        updateCount: reviews.length,
        latestAt: Date.parse(lead.updatedAt) || now - 2000,
        whyHint: `${reviews.length} GitHub ${reviews.length === 1 ? 'PR awaits' : 'PRs await'} your review`,
        headline: `${lead.repo}${lead.number ? ` #${lead.number}` : ''}: ${lead.title}`,
        dek:
          reviews.length > 1
            ? `${reviews.length} open pull requests requesting your review.`
            : 'Open pull request awaiting your review on GitHub.',
        age: `${reviews.length} pending`,
        url: lead.url,
      });
    }
  }

  // 4. Unread mailbox spike (>= 15 unread across Gmail + Outlook)
  if (input.unreadCount >= UNREAD_SPIKE_THRESHOLD && input.emails.length > 0) {
    const lead = input.emails[0];
    if (lead) {
      signals.push({
        id: 'hub-inbox-spike',
        name: 'Inbox triage',
        kind: 'Tech & work',
        source:
          lead.source === 'outlook'
            ? 'Outlook'
            : lead.source === 'imap'
              ? (lead.accountLabel ?? 'Mail')
              : 'Gmail',
        mode: 'Daily brief',
        urgent: false,
        updateCount: input.unreadCount,
        latestAt: Date.parse(lead.date) || now - 3000,
        whyHint: `${input.unreadCount} unread messages across connected mailboxes`,
        headline: `${input.unreadCount} unread · Latest: ${lead.subject}`,
        dek: `From ${lead.from} — open Business & School Hub to triage or draft with Glance.`,
        age: `${input.unreadCount} unread`,
        url: lead.url,
      });
    }
  }

  return signals;
}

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
  type HubAssignment,
  type HubCalendarEvent,
  type HubEmailItem,
  type HubGithubItem,
  loadIcsSubscriptions,
  mergeAndSortCalendarEvents,
} from './hubApi';
import { evaluateHubSalience, type PromotedHubSignal } from './hubSalience';

/**
 * Lightweight, lazily imported background probe for authenticated sessions.
 * Fetches connected Business & School Suite providers and returns only high-salience
 * deviations for `BoardEnginePort`. Never called in guest mode.
 */
export async function syncHubSalienceSignals(
  accessToken: string | null,
): Promise<readonly PromotedHubSignal[]> {
  if (!accessToken) return [];

  const [gStatus, mStatus, cStatus, ghStatus] = await Promise.all([
    fetchGoogleHubStatus(accessToken),
    fetchMicrosoftHubStatus(accessToken),
    fetchCanvasHubStatus(accessToken),
    fetchGithubHubStatus(accessToken),
  ]);

  const icsSubs = loadIcsSubscriptions();
  const hasAnyProvider =
    gStatus.connected ||
    mStatus.connected ||
    cStatus.connected ||
    ghStatus.connected ||
    icsSubs.length > 0;

  if (!hasAnyProvider) return [];

  const emails: HubEmailItem[] = [];
  let unreadCount = 0;
  const calendarLists: (readonly HubCalendarEvent[])[] = [];
  const assignments: HubAssignment[] = [];
  let githubItems: readonly HubGithubItem[] = [];

  const tasks: Promise<void>[] = [];

  if (gStatus.connected && gStatus.gmail) {
    tasks.push(
      fetchGoogleGmailSummary(accessToken).then((g) => {
        unreadCount += g.unreadEstimate;
        emails.push(...g.messages);
      }),
    );
  }
  if (mStatus.connected && mStatus.mail) {
    tasks.push(
      fetchMicrosoftMailSummary(accessToken).then((m) => {
        unreadCount += m.unreadEstimate;
        emails.push(...m.messages);
      }),
    );
  }
  if (gStatus.connected && gStatus.calendar) {
    tasks.push(
      fetchGoogleCalendarEvents(accessToken).then((evs) => {
        calendarLists.push(evs);
      }),
    );
  }
  if (mStatus.connected && mStatus.calendar) {
    tasks.push(
      fetchMicrosoftCalendarEvents(accessToken).then((evs) => {
        calendarLists.push(evs);
      }),
    );
  }
  if (icsSubs.length > 0) {
    tasks.push(
      Promise.all(icsSubs.map((sub) => fetchIcsFeedEvents(accessToken, sub))).then((lists) => {
        for (const list of lists) calendarLists.push(list);
      }),
    );
  }
  if (gStatus.connected && gStatus.classroom) {
    tasks.push(
      fetchGoogleClassroomUpcoming(accessToken).then((list) => {
        assignments.push(...list);
      }),
    );
  }
  if (cStatus.connected) {
    tasks.push(
      fetchCanvasUpcoming(accessToken).then((list) => {
        assignments.push(...list);
      }),
    );
  }
  if (ghStatus.connected) {
    tasks.push(
      fetchGithubActivity(accessToken).then((items) => {
        githubItems = items;
      }),
    );
  }

  await Promise.all(tasks);

  return evaluateHubSalience({
    emails,
    unreadCount,
    calendarEvents: mergeAndSortCalendarEvents(calendarLists),
    assignments,
    githubItems,
  });
}

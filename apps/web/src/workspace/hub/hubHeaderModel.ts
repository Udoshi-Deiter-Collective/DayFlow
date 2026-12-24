import { EMPTY_SPOTIFY_HUB_STATUS, type SpotifyHubStatus } from '../api/spotifyApi';
import type { ScenarioId } from '../scenarios/scenariosStore';
import type { ConnectionProviderSection } from './ConnectionsDialog';
import type {
  CanvasHubStatus,
  DropboxHubStatus,
  GithubHubStatus,
  GoogleHubStatus,
  HubCalendarEvent,
  IcsSubscription,
  ImapHubStatus,
  MicrosoftHubStatus,
  SlackHubStatus,
} from './hubApi';

export interface HubConnectionSummaryItem {
  readonly section: ConnectionProviderSection;
  readonly label: string;
  readonly shortLabel: string;
  readonly connected: boolean;
  readonly available: boolean;
  readonly detail: string;
}

export interface HubConnectionsSummary {
  readonly items: readonly HubConnectionSummaryItem[];
  readonly connectedCount: number;
  readonly triggerLabel: string;
  readonly triggerTitle: string;
}

const SCENARIO_NAMES: Readonly<Record<Exclude<ScenarioId, 'all'>, string>> = {
  personal: 'Personal',
  work: 'Work',
  school: 'School',
};

/**
 * Concise Hub heading reflecting active scenarios (e.g. "DayFlow Hub", "Work Hub",
 * "Work & School Hub") so the bar stays compact without a redundant subtitle line.
 */
export function formatHubSuiteTitle(activeScenarios: readonly ScenarioId[]): string {
  if (activeScenarios.length === 0 || activeScenarios.includes('all')) {
    return 'DayFlow Hub';
  }
  const names = activeScenarios
    .filter((id): id is Exclude<ScenarioId, 'all'> => id !== 'all')
    .map((id) => SCENARIO_NAMES[id]);
  if (names.length === 0 || names.length >= 3) return 'DayFlow Hub';
  if (names.length === 1) return `${names[0]} Hub`;
  return `${names[0]} & ${names[1]} Hub`;
}

export interface HubConnectionsInput {
  readonly googleStatus: GoogleHubStatus;
  readonly microsoftStatus: MicrosoftHubStatus;
  readonly imapStatus: ImapHubStatus;
  readonly icsSubscriptions: readonly IcsSubscription[];
  readonly canvasStatus: CanvasHubStatus;
  readonly slackStatus: SlackHubStatus;
  readonly githubStatus: GithubHubStatus;
  readonly dropboxStatus: DropboxHubStatus;
  readonly spotifyStatus?: SpotifyHubStatus;
  readonly masked: boolean;
}

/**
 * Collapses the 8 Hub integrations into a single compact status summary for the
 * unified top bar and its Connections quick-popover.
 */
export function summarizeHubConnections({
  googleStatus,
  microsoftStatus,
  imapStatus,
  icsSubscriptions,
  canvasStatus,
  slackStatus,
  githubStatus,
  dropboxStatus,
  spotifyStatus = EMPTY_SPOTIFY_HUB_STATUS,
  masked,
}: HubConnectionsInput): HubConnectionsSummary {
  const imapCount = imapStatus.accounts.length;
  const imapDetail =
    imapCount === 1
      ? masked
        ? (imapStatus.accounts[0]?.label ?? 'Connected')
        : (imapStatus.accounts[0]?.email ?? imapStatus.accounts[0]?.label ?? 'Connected')
      : imapCount > 1
        ? `${imapCount} mailboxes`
        : 'Not connected';

  const icsCount = icsSubscriptions.length;
  const items: readonly HubConnectionSummaryItem[] = [
    {
      section: 'google',
      label: 'Google Workspace',
      shortLabel: 'Google',
      connected: googleStatus.connected,
      available: googleStatus.configured || googleStatus.connected,
      detail: googleStatus.connected
        ? masked
          ? 'Connected'
          : (googleStatus.email ?? 'Connected')
        : googleStatus.configured
          ? 'Not connected'
          : 'Unavailable',
    },
    {
      section: 'microsoft',
      label: 'Microsoft 365',
      shortLabel: 'M365',
      connected: microsoftStatus.connected,
      available: microsoftStatus.configured || microsoftStatus.connected,
      detail: microsoftStatus.connected
        ? masked
          ? 'Connected'
          : (microsoftStatus.email ?? 'Connected')
        : microsoftStatus.configured
          ? 'Not connected'
          : 'Unavailable',
    },
    {
      section: 'imap',
      label: 'Apple Mail / IMAP',
      shortLabel: 'IMAP',
      connected: imapCount > 0,
      available: true,
      detail: imapDetail,
    },
    {
      section: 'ics',
      label: 'ICS Calendars',
      shortLabel: 'ICS',
      connected: icsCount > 0,
      available: true,
      detail: icsCount > 0 ? `${icsCount} ${icsCount === 1 ? 'feed' : 'feeds'}` : 'Add feed URL',
    },
    {
      section: 'canvas',
      label: 'Canvas LMS',
      shortLabel: 'Canvas',
      connected: canvasStatus.connected,
      available: true,
      detail: canvasStatus.connected
        ? masked
          ? 'Connected'
          : canvasStatus.domain || 'Connected'
        : 'Not connected',
    },
    {
      section: 'slack',
      label: 'Slack',
      shortLabel: 'Slack',
      connected: slackStatus.connected,
      available: slackStatus.configured || slackStatus.connected,
      detail: slackStatus.connected
        ? masked
          ? 'Connected'
          : (slackStatus.teamName ?? 'Connected')
        : slackStatus.configured
          ? 'Not connected'
          : 'Unavailable',
    },
    {
      section: 'github',
      label: 'GitHub',
      shortLabel: 'GitHub',
      connected: githubStatus.connected,
      available: githubStatus.configured || githubStatus.connected,
      detail: githubStatus.connected
        ? masked
          ? 'Connected'
          : githubStatus.login
            ? `@${githubStatus.login}`
            : 'Connected'
        : githubStatus.configured
          ? 'Not connected'
          : 'Unavailable',
    },
    {
      section: 'dropbox',
      label: 'Dropbox',
      shortLabel: 'Dropbox',
      connected: dropboxStatus.connected,
      available: dropboxStatus.configured || dropboxStatus.connected,
      detail: dropboxStatus.connected
        ? masked
          ? 'Connected'
          : (dropboxStatus.email ?? 'Connected')
        : dropboxStatus.configured
          ? 'Not connected'
          : 'Unavailable',
    },
    {
      section: 'spotify',
      label: 'Spotify',
      shortLabel: 'Spotify',
      connected: spotifyStatus.connected,
      available: spotifyStatus.configured || spotifyStatus.connected,
      detail: spotifyStatus.connected
        ? masked
          ? 'Connected'
          : (spotifyStatus.displayName ?? spotifyStatus.email ?? 'Connected')
        : spotifyStatus.configured
          ? 'Not connected'
          : 'Unavailable',
    },
  ];

  const connectedItems = items.filter((item) => item.connected);
  const connectedCount = connectedItems.length;

  const triggerLabel =
    connectedCount === 0
      ? 'Connect'
      : connectedCount === 1
        ? (connectedItems[0]?.shortLabel ?? '1 connected')
        : `${connectedCount} connected`;

  const triggerTitle =
    connectedCount === 0
      ? 'Connect Google, Microsoft 365, IMAP, ICS, Canvas, Slack, GitHub, Dropbox, or Spotify'
      : `Connected: ${connectedItems.map((item) => item.shortLabel).join(', ')} — click to manage`;

  return { items, connectedCount, triggerLabel, triggerTitle };
}

/**
 * Formats concise trailing metadata for the inline Live Pulse pill without
 * repeating time strings already embedded in relative/day countdown labels
 * (e.g. "Today · 3:00 PM").
 */
export function formatCompactUpNextMeta(
  ev: Pick<HubCalendarEvent, 'start' | 'allDay' | 'location'>,
  countdown: string,
  masked: boolean,
): string {
  const cleanLocation = ev.location.trim();
  if (cleanLocation) {
    return masked ? '••••' : cleanLocation;
  }
  if (ev.allDay) return 'All day';
  const isRelative = /^(Live now|In |Started)/i.test(countdown);
  if (!isRelative) return '';
  const ts = Date.parse(ev.start);
  if (!Number.isFinite(ts)) return '';
  return new Date(ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

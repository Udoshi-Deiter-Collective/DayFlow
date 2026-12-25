/** What each filter of "Files, Messaging & Activity" suggests: only what is not connected yet. */

import type { ServiceLogoId } from '../ui/ServiceLogo';
import type { ConnectionProviderSection } from './ConnectionsDialog';
import { HUB_APP_SHORTCUTS } from './hubData';

export type ActivityFilter = 'all' | 'files' | 'work' | 'messaging';

export type HubService =
  'slack' | 'teams' | 'gdrive' | 'onedrive' | 'dropbox' | 'canvas' | 'classroom' | 'github';
export type HubConnected = Readonly<Record<HubService, boolean>>;

export interface HubOffer {
  readonly id: HubService;
  readonly label: string;
  readonly logo: ServiceLogoId;
  /** Where the Connections dialog sets it up. */
  readonly section: ConnectionProviderSection;
}

const OFFERS: Readonly<Record<Exclude<ActivityFilter, 'all'>, readonly HubOffer[]>> = {
  messaging: [
    { id: 'slack', label: 'Slack', logo: 'slack', section: 'slack' },
    { id: 'teams', label: 'Microsoft Teams', logo: 'teams', section: 'microsoft' },
  ],
  files: [
    { id: 'gdrive', label: 'Google Drive', logo: 'gdrive', section: 'google' },
    { id: 'onedrive', label: 'OneDrive', logo: 'onedrive', section: 'microsoft' },
    { id: 'dropbox', label: 'Dropbox', logo: 'dropbox', section: 'dropbox' },
  ],
  work: [
    { id: 'canvas', label: 'Canvas', logo: 'canvas', section: 'canvas' },
    { id: 'classroom', label: 'Google Classroom', logo: 'classroom', section: 'google' },
    { id: 'github', label: 'GitHub', logo: 'github', section: 'github' },
  ],
};

export const activityOffers = (
  filter: ActivityFilter,
  connected: HubConnected,
): readonly HubOffer[] => {
  const open = (list: readonly HubOffer[]): readonly HubOffer[] =>
    list.filter((offer) => !connected[offer.id]);
  if (filter !== 'all') return open(OFFERS[filter]);
  return Object.values(OFFERS).flatMap((list) => open(list).slice(0, 1));
};

const CHAT_APPS = new Set(['whatsapp', 'messenger', 'discord']);
/** Chat apps that DayFlow cannot read, only open. */
export const chatAppLinks = HUB_APP_SHORTCUTS.filter((app) => CHAT_APPS.has(app.id));

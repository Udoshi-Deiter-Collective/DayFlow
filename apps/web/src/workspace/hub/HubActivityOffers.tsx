import type { JSX } from 'react';
import { resolveServiceLogoId, ServiceLogo } from '../ui/ServiceLogo';
import type { ConnectionProviderSection } from './ConnectionsDialog';
import {
  type ActivityFilter,
  activityOffers,
  chatAppLinks,
  type HubConnected,
} from './hubActivityOffers';

export interface HubActivityOffersProps {
  readonly filter: ActivityFilter;
  readonly connected: HubConnected;
  /** Whether the list above it is empty. */
  readonly empty: boolean;
  readonly onOpenMessages: () => void;
  readonly onOpenConnections: (section: ConnectionProviderSection) => void;
}

const EMPTY: Readonly<Record<ActivityFilter, readonly [title: string, text: string]>> = {
  all: ['Nothing here yet', 'Chats, files and work from what you connect show up here.'],
  messaging: ['No chats to show', 'Message people in DayFlow, or bring in chats from elsewhere.'],
  files: ['No recent files', 'Connect the places where your files are to see the latest ones.'],
  work: ['No coursework or code', 'Connect your classes or GitHub to see what is waiting for you.'],
};

/** What to open or connect next, for the filter that is chosen. */
export function HubActivityOffers({
  filter,
  connected,
  empty,
  onOpenMessages,
  onOpenConnections,
}: HubActivityOffersProps): JSX.Element {
  const chat = filter === 'messaging';
  const [title, text] = EMPTY[filter];
  return (
    <div className={empty ? 'df-cmd-empty' : 'df-hub-item'}>
      {empty ? (
        <>
          <h3>{title}</h3>
          <p>{text}</p>
        </>
      ) : null}
      <div className="df-hub-item__actions">
        {chat || filter === 'all' ? (
          <button type="button" className="df-bento-cta" onClick={onOpenMessages}>
            <span>DayFlow Messenger</span>
            <img src="/dayflow-messenger.webp" alt="" width={16} height={16} />
          </button>
        ) : null}
        {activityOffers(filter, connected).map(({ id, label, logo, section }) => (
          <button
            key={id}
            type="button"
            className="df-bento-pill-btn"
            onClick={() => onOpenConnections(section)}
          >
            <span>Connect {label}</span>
            <ServiceLogo id={logo} size={15} />
          </button>
        ))}
        {chat
          ? chatAppLinks.map(({ id, name, url }) => (
              <a
                key={id}
                className="df-bento-pill-btn"
                href={url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <span>Open {name}</span>
                <ServiceLogo id={resolveServiceLogoId({ id, name, url })} size={15} />
              </a>
            ))
          : null}
      </div>
    </div>
  );
}

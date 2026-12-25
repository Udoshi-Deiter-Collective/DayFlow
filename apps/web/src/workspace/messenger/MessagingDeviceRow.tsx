import type { JSX } from 'react';
import { Icon } from '../ui/Icon';
import type { MessagingDevice } from './devices';

const isPhone = (name: string): boolean => /android|iphone|ipad|ios|phone|mobile/i.test(name);

/** "Last used today" or "Last used 22 Dec": a day is enough to recognise one's own device. */
export const lastUsed = (at: number | null, now: number): string | null => {
  if (at === null) return null;
  const [then, today] = [new Date(at), new Date(now)];
  if (then.toDateString() === today.toDateString()) return 'Last used today';
  return `Last used ${then.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`;
};

/** One own device with messages on D1. The buttons name the device, for a reader that lists them. */
export function MessagingDeviceRow({
  device,
  now,
  onCheck,
  onSignOut,
}: {
  readonly device: MessagingDevice;
  readonly now: number;
  /** Missing where emoji can't be compared. */
  readonly onCheck: (() => void) | undefined;
  readonly onSignOut: () => void;
}): JSX.Element {
  const { name, isThisDevice, trust, relayDeviceId } = device;
  const when = isThisDevice ? 'This device' : lastUsed(device.lastUsedAt, now);
  return (
    <li className="df-msg-device">
      <Icon name={isPhone(name) ? 'smartphone' : 'monitor'} size={20} />
      <div className="df-msg-device__words">
        <p>
          {name}
          {when === null ? '' : ` · ${when}`}
        </p>
        {trust === 'confirmed' ? (
          <p className="df-msg-device__trust">
            <Icon name="shield-check" size={16} /> Confirmed
          </p>
        ) : trust === 'not_confirmed' ? (
          <p className="df-msg-device__trust">
            <Icon name="triangle-alert" size={16} /> Not confirmed
            {isThisDevice ? '. DayFlow confirms this device when it can reach the server.' : ''}
          </p>
        ) : null}
      </div>
      {isThisDevice ? null : (
        <div className="df-msg-device__actions">
          {trust === 'not_confirmed' && onCheck !== undefined ? (
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              aria-label={`Check ${name}`}
              onClick={onCheck}
            >
              Check
            </button>
          ) : null}
          {relayDeviceId === null ? null : (
            <button
              type="button"
              className="df-auth-btn df-auth-btn--soft"
              aria-label={`Sign out ${name}`}
              onClick={onSignOut}
            >
              Sign out
            </button>
          )}
        </div>
      )}
    </li>
  );
}

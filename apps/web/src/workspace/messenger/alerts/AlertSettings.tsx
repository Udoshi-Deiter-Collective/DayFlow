import type { MessengerPush } from '@dayflow/messenger';
import { type JSX, useEffect, useState } from 'react';
import { Failure, useAttempt } from '../MessageDialog';
import '../contacts/contacts.css';
import {
  addManifest,
  currentSupport,
  isOnHere,
  loadSettings,
  type PushSettings,
  turnOff,
  turnOn,
} from './alerts';

const toTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
const toMinutes = (time: string): number => {
  const [h = 0, m = 0] = time.split(':').map(Number);
  return h * 60 + m;
};

const QUIET = 'dayflow-messenger-quiet';
function savedQuiet(): { quietStart: number; quietEnd: number } {
  const [start, end] = (localStorage.getItem(QUIET) ?? '').split('-').map(Number);
  return Number.isInteger(start) && Number.isInteger(end)
    ? { quietStart: start as number, quietEnd: end as number }
    : { quietStart: 22 * 60, quietEnd: 7 * 60 };
}

/** Nothing shows where the relay offers no alerts. */
export function AlertSettings({ push }: { readonly push: MessengerPush }): JSX.Element | null {
  const [settings, setSettings] = useState<PushSettings | null>(null);
  const [isOn, setIsOn] = useState(isOnHere);
  const [quiet, setQuiet] = useState(savedQuiet);
  const { isWorking, hasFailed, attempt } = useAttempt();
  useEffect(() => {
    let isCurrent = true;
    void loadSettings().then((found) => {
      if (!isCurrent || found === null) return;
      addManifest();
      setSettings(found);
    });
    return () => {
      isCurrent = false;
    };
  }, []);
  if (settings === null) return null;
  const support = currentSupport();

  const change = (next: typeof quiet): void => {
    setQuiet(next);
    localStorage.setItem(QUIET, `${next.quietStart}-${next.quietEnd}`);
    if (isOn) void attempt(() => turnOn(push, settings, next));
  };
  const toggle = (): void => {
    if (isWorking) return;
    void attempt(async () => {
      if (isOn) {
        await turnOff(push);
        setIsOn(false);
      } else setIsOn(await turnOn(push, settings, quiet));
    });
  };

  return (
    <fieldset className="df-contacts__ways">
      <legend>Alerts</legend>
      <p className="df-contacts__hint">
        New messages show on your board without a sound. For chats that you pick, this device can
        alert you, at most 3 times a day. The alert says only that there is a new message.
      </p>
      {support === 'needs_home_screen' ? (
        <p>
          On iPhone and iPad, alerts work only from the Home Screen (iOS 16.4 or later). In Safari,
          press Share, then “Add to Home Screen”, open DayFlow from there and come back here.
        </p>
      ) : support === 'unsupported' ? (
        <p>This browser can’t show alerts.</p>
      ) : support === 'blocked' ? (
        <p>This browser blocks notifications from DayFlow. Allow them in its settings first.</p>
      ) : (
        <label className="df-msg-check">
          <input
            type="checkbox"
            role="switch"
            checked={isOn}
            aria-checked={isOn}
            onChange={toggle}
          />
          <span>Alerts on this device</span>
        </label>
      )}
      {support === 'ready' ? (
        <p>
          <label>
            Quiet from{' '}
            <input
              type="time"
              value={toTime(quiet.quietStart)}
              onChange={(e) => change({ ...quiet, quietStart: toMinutes(e.target.value) })}
            />
          </label>{' '}
          <label>
            until{' '}
            <input
              type="time"
              value={toTime(quiet.quietEnd)}
              onChange={(e) => change({ ...quiet, quietEnd: toMinutes(e.target.value) })}
            />
          </label>
        </p>
      ) : null}
      <Failure isShown={hasFailed} />
    </fieldset>
  );
}

import { relayClient } from '../../api/relayClient';
import { asking } from '../messengerApi';

/** The relay forgets a mark after 90 seconds. A hidden tab may only run a timer once a minute. */
const BEAT_MS = 30_000;

/** Says "online" now and then until stopped. The relay keeps nothing of anyone who is not listed. */
export function startHeartbeat(): () => void {
  const ask = asking(relayClient);
  const beat = (): void => {
    if (!navigator.onLine) return;
    void ask('/v1/messenger/presence', { method: 'POST' }).then((answer) => {
      // The messenger is off.
      if (answer?.status === 404) clearInterval(timer);
    });
  };
  const timer = setInterval(beat, BEAT_MS);
  beat();
  return () => clearInterval(timer);
}

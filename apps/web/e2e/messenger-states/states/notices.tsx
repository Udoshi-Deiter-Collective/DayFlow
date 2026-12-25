import { type JSX, useState } from 'react';
import { MessengerNotices } from '../../../src/workspace/messenger/MessengerNotices';
import type { NoticeApi, WaitStop } from '../../../src/workspace/messenger/notices';

/**
 * WN and the notice of A1, as they stand above the board. `?stop=` is the answer to "Stop it"
 * (stopped, used, unknown, nothing, unclear; `unclear-once` is clear at the second press),
 * `?mark=1` lets the relay name a mark after there was nothing left to stop.
 */

const query = new URLSearchParams(location.search);
const ENDS = Date.UTC(2026, 11, 25, 15, 40);
const AT = '2026-12-24T14:10:00.000Z';

const STOPS: Readonly<Record<string, WaitStop>> = {
  stopped: { kind: 'stopped', used: false },
  used: { kind: 'stopped', used: true },
  unknown: { kind: 'stopped', used: 'unknown' },
  nothing: { kind: 'nothing' },
  unclear: { kind: 'unclear' },
};

function Board({ note }: { readonly note: unknown }): JSX.Element {
  const [said, setSaid] = useState('');
  const [stops, setStops] = useState(0);
  const api: NoticeApi = {
    stopWait: async () => {
      setStops((n) => n + 1);
      await new Promise((resolve) => setTimeout(resolve, query.has('slow') ? 600 : 30));
      const stop = query.get('stop') ?? 'stopped';
      if (stop === 'unclear-once') return stops === 0 ? { kind: 'unclear' } : STOPS['stopped']!;
      return STOPS[stop] ?? { kind: 'unclear' };
    },
    mark: async () =>
      query.has('mark')
        ? { id: 'm1', at: Date.parse(AT), byThisDevice: false, answer: null, mustAnswer: true }
        : null,
    answerMark: async () => 'saved',
  };
  return (
    <main>
      <h1>Messenger states</h1>
      <button type="button">Before</button>
      <MessengerNotices
        note={note}
        api={api}
        onOpenMessenger={() => setSaid('Opened the messenger')}
        onOpenAccount={() => setSaid('Opened Account & devices')}
      />
      <p data-testid="stops">{stops}</p>
      <p>{said}</p>
    </main>
  );
}

export const STATES: Readonly<Record<string, () => JSX.Element>> = {
  WN: () => <Board note={{ id: 'w1', endsAt: ENDS, state: 'waiting', used: false }} />,
  'WN-ready': () => <Board note={{ id: 'w1', endsAt: ENDS, state: 'ready', used: false }} />,
  'WN-second': () => <Board note={{ id: 'w2', endsAt: ENDS, state: 'waiting', used: false }} />,
  'A1-notice': () => <Board note={{ id: 'm1', at: AT }} />,
  'notice-none': () => <Board note={{ id: 'w1', endsAt: ENDS, state: 'over' }} />,
};

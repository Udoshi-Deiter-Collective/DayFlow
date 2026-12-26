/**
 * Calls of this tab, whatever page is open: the ringing, and the call that goes on. The part that
 * holds the media loads only when somebody starts or answers one.
 */

import type { CallRing } from '@dayflow/messenger';
import { openLocalState } from '@dayflow/messenger/local';
import {
  type JSX,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { lazyPart } from '../../../version/lazyPart';
import { isQuietHoursNow } from '../../glance/glancePatterns';
import { useAuth } from '../../state/authStore';
import { Dialog } from '../../ui/Dialog';
import { titleOf, UNKNOWN_NAME } from '../chat/chatModel';
import { keySession } from '../clientHolder';
import { readyMessenger, showReady } from '../messengerHost';
import { holdsKeys } from '../routing';
import { openMessengerClient } from '../useMessenger';
import { areCallsOffered, askTicket } from './callApi';
import type { CallSession, EndReason } from './callSession';
import { type CallWish, callWish, inCall, mutedChats } from './callStore';
import { ringTone } from './ringTone';
import '../../auth/auth.css';
import './calls.css';

const CallView = lazyPart(() => import('./CallView').then((m) => m.CallView));
const RING_MS = 45_000;

export interface QuietHours {
  /** As the board keeps them: "22:00". */
  readonly start: string;
  readonly end: string;
}

export interface CallHostProps {
  /** The chats are open. Then they open the client themselves, and a setup may be going on. */
  readonly isPageOpen: boolean;
  /** The Privacy Curtain. */
  readonly masked: boolean;
  /** In these hours nothing rings. Null: quiet hours are off. */
  readonly quietHours: QuietHours | null;
}

const ENDED: Readonly<Record<EndReason, string | null>> = {
  left: null,
  removed: 'You were taken out of the call.',
  lost: 'The connection to the call was lost. You can join again from the chat.',
};

export function CallHost({ masked, quietHours, isPageOpen }: CallHostProps): JSX.Element | null {
  const ready = useSyncExternalStore(readyMessenger.subscribe, readyMessenger.getSnapshot);
  const { accountId, hasLiveSession } = useAuth();

  // With calls on, a device that is ready must hear them ring without the chats being opened.
  useEffect(() => {
    if (isPageOpen || ready !== null || accountId === null || !hasLiveSession) return;
    if (keySession.getSnapshot() !== null) return;
    let isCurrent = true;
    void (async () => {
      // Only a browser that already has messages: opening elsewhere would sign in a new device.
      // Looked up first, on this device, so that any other browser asks the relay nothing.
      if (!(await openLocalState().holdsStore(accountId)) || !isCurrent) return;
      if (!(await areCallsOffered()) || !isCurrent) return;
      const opened = await openMessengerClient(accountId);
      if (opened.kind !== 'open' || !isCurrent) return;
      const isReady = holdsKeys(await opened.client.keys.inspect()) === true;
      if (isReady && isCurrent) await showReady(accountId);
    })().catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [isPageOpen, ready, accountId, hasLiveSession]);

  return ready === null ? null : (
    <Calls
      key={ready.scope}
      ready={ready}
      masked={masked}
      quietHours={quietHours}
      isPageOpen={isPageOpen}
    />
  );
}

interface Active {
  readonly session: CallSession;
  readonly roomId: string;
}

function Calls({
  ready,
  masked,
  quietHours,
}: CallHostProps & {
  readonly ready: NonNullable<ReturnType<typeof readyMessenger.getSnapshot>>;
}): JSX.Element {
  const { calls, conversations, userId: me } = ready.client;
  const chats = useSyncExternalStore(conversations.list.subscribe, conversations.list.getSnapshot);
  const names = useSyncExternalStore(
    conversations.names.subscribe,
    conversations.names.getSnapshot,
  );
  const ring = useSyncExternalStore(calls.incoming.subscribe, calls.incoming.getSnapshot);
  const declined = useSyncExternalStore(calls.declined.subscribe, calls.declined.getSnapshot);
  const wish = useSyncExternalStore(callWish.subscribe, callWish.getSnapshot);

  const [active, setActive] = useState<Active | null>(null);
  const [, setVersion] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  /** While this device rings the others and nobody has come. */
  const [ringing, setRinging] = useState<string | null>(null);
  const activeRef = useRef<Active | null>(null);
  activeRef.current = active;
  const isStarting = useRef(false);

  const nameOf = useCallback(
    (userId: string): string => (masked ? 'Someone' : (names[userId] ?? UNKNOWN_NAME)),
    [masked, names],
  );
  const chatTitle = (roomId: string): string => {
    const chat = chats.find((c) => c.roomId === roomId);
    if (masked || chat === undefined) return 'Call';
    return titleOf(chat, me, nameOf);
  };

  const start = useCallback(
    async ({ roomId, video, ring: isRinging }: CallWish): Promise<void> => {
      if (isStarting.current || activeRef.current !== null) return;
      isStarting.current = true;
      setStatus('Joining the call…');
      try {
        const answer = await askTicket(roomId, calls.deviceId);
        if (answer.kind !== 'ticket') {
          setStatus(
            answer.kind === 'full'
              ? 'This call is full. It holds 12 people.'
              : 'The call is not available right now.',
          );
          return;
        }
        const { joinCall } = await import('./callSession');
        const session = await joinCall({
          calls,
          roomId,
          video,
          ticket: answer.ticket,
          onChange: () => setVersion((n) => n + 1),
          onEnd: (reason) => {
            setActive(null);
            setRinging(null);
            inCall.set(null);
            setStatus(ENDED[reason]);
          },
        });
        if (session === null) {
          setStatus('This browser can’t encrypt calls, so it can’t join them.');
          return;
        }
        setStatus(null);
        // Joined somebody else's call: none of this person's devices missed it.
        if (!isRinging || session.room.remoteParticipants.size > 0) {
          const ring = calls.incoming.getSnapshot();
          if (ring?.roomId === roomId) calls.dismiss(ring.callId);
          void calls.answered(roomId).catch(() => undefined);
        }
        setActive({ session, roomId });
        inCall.set(roomId);
        if (isRinging && session.room.remoteParticipants.size === 0) {
          setRinging(await calls.ring(roomId, video));
        }
      } catch {
        setStatus('The call could not be started. Check your connection and try again.');
      } finally {
        isStarting.current = false;
      }
    },
    [calls],
  );

  useEffect(() => {
    if (wish === null) return;
    callWish.set(null);
    void start(wish);
  }, [wish, start]);

  const others = active?.session.room.remoteParticipants.size ?? 0;
  const chat = chats.find((c) => c.roomId === active?.roomId);
  const isDirect = chat?.kind === 'direct';

  // Ringing ends when somebody comes, and after 45 seconds. A call of two ends with it.
  useEffect(() => {
    if (ringing === null) return;
    if (others > 0) {
      setRinging(null);
      return;
    }
    const timer = setTimeout(() => {
      setRinging(null);
      if (isDirect) {
        void activeRef.current?.session.hangUp().then(() => setStatus('No answer.'));
      }
    }, RING_MS);
    return () => clearTimeout(timer);
  }, [ringing, others, isDirect]);
  useEffect(() => {
    if (declined === null || declined.callId !== ringing || !isDirect) return;
    setRinging(null);
    void activeRef.current?.session.hangUp().then(() => setStatus('The call was declined.'));
  }, [declined, ringing, isDirect]);
  // In a call of two, the other one leaving ends it.
  const hadCompany = useRef(false);
  useEffect(() => {
    if (active === null) hadCompany.current = false;
    if (others > 0) hadCompany.current = true;
    if (others > 0 || !hadCompany.current || !isDirect) return undefined;
    const timer = setTimeout(() => void activeRef.current?.session.hangUp(), 3000);
    return () => clearTimeout(timer);
  }, [active, others, isDirect]);

  // A tab that goes away, or another account, takes camera and microphone with it.
  useEffect(
    () => () => {
      void activeRef.current?.session.hangUp();
      inCall.set(null);
    },
    [],
  );

  const isQuiet =
    quietHours !== null &&
    isQuietHoursNow({ quietEnabled: true, quietStart: quietHours.start, quietEnd: quietHours.end });
  const incoming: CallRing | null =
    ring === null || isQuiet || active !== null || mutedChats().includes(ring.roomId) ? null : ring;
  useEffect(() => (incoming === null ? undefined : ringTone()), [incoming]);

  const answer = (video: boolean): void => {
    if (incoming === null) return;
    calls.dismiss(incoming.callId);
    void start({ roomId: incoming.roomId, video, ring: false });
  };
  const decline = (): void => {
    if (incoming === null) return;
    calls.dismiss(incoming.callId);
    void calls.decline(incoming.roomId, incoming.callId).catch(() => undefined);
  };

  return (
    <>
      {status === null ? null : (
        <Dialog open onClose={() => setStatus(null)} title="Call" className="df-call-ring">
          <p role="status">{status}</p>
          <button type="button" className="df-auth-btn" onClick={() => setStatus(null)}>
            Close
          </button>
        </Dialog>
      )}
      {active === null ? null : (
        <Suspense fallback={null}>
          <CallView
            session={active.session}
            title={chatTitle(active.roomId)}
            nameOf={nameOf}
            note={ringing === null ? null : 'Ringing…'}
          />
        </Suspense>
      )}
      {incoming === null ? null : (
        <Dialog
          open
          onClose={() => calls.dismiss(incoming.callId)}
          closeOnBackdrop={false}
          title={incoming.video ? 'Incoming video call' : 'Incoming voice call'}
          className="df-call-ring"
        >
          <p role="alert">
            {nameOf(incoming.from)} is calling
            {chats.find((c) => c.roomId === incoming.roomId)?.kind === 'group'
              ? ` in ${chatTitle(incoming.roomId)}`
              : ''}
          </p>
          <div className="df-call__controls">
            {incoming.video ? (
              <button type="button" className="df-auth-btn" onClick={() => answer(true)}>
                Answer with video
              </button>
            ) : null}
            <button type="button" className="df-auth-btn" onClick={() => answer(false)}>
              {incoming.video ? 'Answer without camera' : 'Answer'}
            </button>
            <button type="button" className="df-auth-btn df-call__leave" onClick={decline}>
              Decline
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

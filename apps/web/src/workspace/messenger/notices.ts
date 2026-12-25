import { RelayApiError, type RelayClient } from '../api/relayClient';
import { field } from './answerField';

/**
 * The two notices above the board (UI-SPEC WN and A1): what the sign-in said, what they say, and
 * their questions to the relay. No package and no screen of the messenger is needed for them.
 */

const TIMEOUT_MS = 20_000;

/** A time from the relay, as a number or as text. Its clock counts, never the browser's. */
const time = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
};
const idOf = (value: unknown): string | null => {
  const id = field(value, 'id');
  return typeof id === 'string' && id !== '' ? id : null;
};

export type Note =
  | { readonly kind: 'mark'; readonly id: string; readonly at: number }
  | {
      readonly kind: 'wait';
      readonly id: string;
      readonly endsAt: number;
      readonly isReady: boolean;
    };

/** The sign-in hands on one of the two, the mark first. Anything else shows nothing. */
export function readNote(value: unknown): Note | null {
  const id = idOf(value);
  if (id === null) return null;
  const at = time(field(value, 'at'));
  if (at !== null) return { kind: 'mark', id, at };
  const endsAt = time(field(value, 'endsAt'));
  const state = field(value, 'state');
  if (endsAt === null || (state !== 'waiting' && state !== 'ready')) return null;
  return { kind: 'wait', id, endsAt, isReady: state === 'ready' };
}

// ---- The wait ----

export const waitNoticeText = (
  { endsAt, isReady }: { readonly endsAt: number; readonly isReady: boolean },
  when: (at: number) => string,
): string =>
  `Someone asked to start your messages again. This can happen ${
    isReady ? 'at any time now' : `after ${when(endsAt)}`
  }. If that wasn’t you, stop it.`;

export type WaitStop =
  | { readonly kind: 'stopped'; readonly used: boolean | 'unknown' }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'unclear' };

export type WaitNoticeResult = 'stopped' | 'stopped_used' | 'nothing';

/** Without a certain "not used", nothing claims that nothing was changed. */
export const afterStop = (stop: WaitStop): WaitNoticeResult | 'unclear' => {
  if (stop.kind !== 'stopped') return stop.kind;
  return stop.used === false ? 'stopped' : 'stopped_used';
};

const PROTECT =
  'Change the password of your email. Then sign out every device you don’t know, and remove every passkey or authenticator app you don’t know.';

export type NoticeButton = 'account' | 'messenger' | 'close';

export const NOTICE_BUTTONS: Readonly<Record<NoticeButton, string>> = {
  account: 'Open Account & devices',
  messenger: 'Open DayFlow Messenger',
  close: 'Close',
};

/** The first button is the main one. */
export const WAIT_NOTICE_RESULTS: Readonly<
  Record<
    WaitNoticeResult,
    { readonly text: string; readonly isGood: boolean; readonly buttons: readonly NoticeButton[] }
  >
> = {
  stopped: {
    text: `It was stopped. Nothing was changed. ${PROTECT}`,
    isGood: true,
    buttons: ['account', 'close'],
  },
  stopped_used: {
    text: `It was stopped, but messages may already have been started again. Open DayFlow Messenger to check. ${PROTECT}`,
    isGood: false,
    buttons: ['messenger', 'account', 'close'],
  },
  nothing: {
    text: 'There is nothing to stop any more. Messages may have been started again. Open DayFlow Messenger to check.',
    isGood: false,
    buttons: ['messenger', 'close'],
  },
};

export const STOP_UNCLEAR = 'We don’t know if it was stopped. Try again.';

/** Which wait this device called its own. Not a key of the messenger: it starts nothing. */
const MINE = 'dayflow-start-again-mine';

export const isMineSaid = (storage: Pick<Storage, 'getItem'>, waitId: string): boolean => {
  try {
    return storage.getItem(MINE) === waitId;
  } catch {
    return false;
  }
};

/** Only here: the relay does not learn of it. A new wait has a new ID, so it shows again. */
export const sayMine = (storage: Pick<Storage, 'setItem'>, waitId: string): void => {
  try {
    storage.setItem(MINE, waitId);
  } catch {
    // Then the notice returns at the next start, which is the safe side.
  }
};

// ---- The mark ----

export const markNoticeText = (at: number, when: (at: number) => string): string =>
  `Your messages were started again on ${when(at)}. Was that you?`;

export interface Mark {
  readonly id: string;
  readonly at: number;
  readonly byThisDevice: boolean;
  readonly answer: 'me' | 'not_me' | null;
  /** Another device did it, this one was approved before, and it has not answered. */
  readonly mustAnswer: boolean;
}

/** The answer of `GET /v1/messenger/restart-mark`. `unknown`: it does not look as agreed. */
export function readMark(body: unknown): Mark | null | 'unknown' {
  const mark = field(body, 'mark');
  if (mark === null) return null;
  const id = idOf(mark);
  const at = time(field(mark, 'at'));
  const [byThisDevice, answer, mustAnswer] = ['byThisDevice', 'answer', 'mustAnswer'].map((name) =>
    field(mark, name),
  );
  if (id === null || at === null) return 'unknown';
  if (typeof byThisDevice !== 'boolean' || typeof mustAnswer !== 'boolean') return 'unknown';
  if (answer !== null && answer !== 'me' && answer !== 'not_me') return 'unknown';
  return { id, at, byThisDevice, answer, mustAnswer };
}

// ---- The relay ----

export interface NoticeApi {
  /** `DELETE /v1/messenger/reset-waits/:id`. Needs no proof, because it can only stop. */
  stopWait(waitId: string): Promise<WaitStop>;
  /** `unknown`: no answer. That is never taken for "no mark". */
  mark(): Promise<Mark | null | 'unknown'>;
  /** `changed`: the relay no longer asks this device about this mark. */
  answerMark(markId: string, answer: 'me' | 'not_me'): Promise<'saved' | 'changed' | 'unclear'>;
}

export function createNoticeApi(client: RelayClient): NoticeApi {
  const ask = async (
    path: string,
    method: 'GET' | 'PUT' | 'DELETE',
    body?: unknown,
  ): Promise<{ readonly body: unknown } | { readonly refused: RelayApiError } | null> => {
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const answer = await client.request<unknown>(path, {
        method,
        signal,
        ...(body === undefined ? {} : { body }),
      });
      return { body: answer };
    } catch (error) {
      return error instanceof RelayApiError ? { refused: error } : null;
    }
  };

  return {
    stopWait: async (waitId) => {
      const reply = await ask(`/v1/messenger/reset-waits/${encodeURIComponent(waitId)}`, 'DELETE');
      const result = reply !== null && 'body' in reply ? field(reply.body, 'result') : undefined;
      if (result === 'nothing') return { kind: 'nothing' };
      if (result !== 'stopped' || reply === null || !('body' in reply)) return { kind: 'unclear' };
      const used = field(reply.body, 'used');
      return { kind: 'stopped', used: typeof used === 'boolean' ? used : 'unknown' };
    },
    mark: async () => {
      const reply = await ask('/v1/messenger/restart-mark', 'GET');
      return reply !== null && 'body' in reply ? readMark(reply.body) : 'unknown';
    },
    answerMark: async (markId, answer) => {
      const path = `/v1/messenger/restart-mark/${encodeURIComponent(markId)}/answer`;
      const reply = await ask(path, 'PUT', { answer });
      if (reply === null) return 'unclear';
      if ('refused' in reply) {
        const { status } = reply.refused;
        return status === 409 || status === 404 ? 'changed' : 'unclear';
      }
      const mark = readMark(reply.body);
      return mark !== null && mark !== 'unknown' && mark.answer === answer ? 'saved' : 'unclear';
    },
  };
}

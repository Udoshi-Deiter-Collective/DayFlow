import type { RelayPort, SessionResult } from '@dayflow/messenger';
import { readSessionAnswer } from '@dayflow/messenger/local';
import { RelayApiError, type RelayClient, type RelayRequestOptions } from '../api/relayClient';

/**
 * The messenger's questions to the relay. An answer that does not look as agreed counts as no
 * answer, so that nothing is concluded from it.
 */

const TIMEOUT_MS = 20_000;

export type AgeBand = '13-15' | '16-17' | '18+' | 'under-13';
export type Profile = 'none' | 'allowed' | 'not_allowed' | 'unknown';
/** `not_saved`: any other refusal, or no answer. The screen must not tell them apart (D-18). */
export type SavedProfile = 'allowed' | 'name_refused' | 'not_saved';

export interface MessengerApi {
  /** `GET /v1/messenger/status`. */
  isOffered(): Promise<boolean | 'unknown'>;
  profile(): Promise<Profile>;
  saveProfile(ageBand: AgeBand, name: string): Promise<SavedProfile>;
  isDeletionScheduled(): Promise<boolean>;
  /** `onDeletionScheduled`: the relay refused a session because of it. */
  sessionPort(onDeletionScheduled: () => void): RelayPort;
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)[name]
    : undefined;
const codeOf = (body: unknown): unknown => field(field(body, 'error'), 'code');

function readProfile(body: unknown): Profile {
  const [ageBand, isAvailable, isReviewPending] = ['ageBand', 'isAvailable', 'isReviewPending'].map(
    (name) => field(body, name),
  );
  if (typeof isAvailable !== 'boolean' || typeof isReviewPending !== 'boolean') return 'unknown';
  if (ageBand !== null && typeof ageBand !== 'string') return 'unknown';
  if (isAvailable) return 'allowed';
  return ageBand === null && !isReviewPending ? 'none' : 'not_allowed';
}

export function createMessengerApi(client: RelayClient): MessengerApi {
  /** Null: no answer at all. */
  const ask = async (path: string, options: RelayRequestOptions = {}): Promise<Answer | null> => {
    try {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      return { status: 200, body: await client.request<unknown>(path, { ...options, signal }) };
    } catch (error) {
      if (!(error instanceof RelayApiError)) return null;
      return { status: error.status, body: { error: { code: error.code } } };
    }
  };

  return {
    isOffered: async () => {
      const answer = await ask('/v1/messenger/status');
      const available = answer?.status === 200 ? field(answer.body, 'available') : undefined;
      if (typeof available === 'boolean') return available;
      // A relay from before the messenger.
      return answer?.status === 404 ? false : 'unknown';
    },
    profile: async () => {
      const answer = await ask('/v1/messenger/profile');
      return answer?.status === 200 ? readProfile(answer.body) : 'unknown';
    },
    saveProfile: async (ageBand, displayName) => {
      // The relay wants no name with this answer.
      const body = ageBand === 'under-13' ? { ageBand } : { ageBand, displayName };
      const answer = await ask('/v1/messenger/profile', { method: 'PUT', body });
      if (answer?.status === 200 && readProfile(answer.body) === 'allowed') return 'allowed';
      return codeOf(answer?.body) === 'MESSENGER_NAME_INVALID' ? 'name_refused' : 'not_saved';
    },
    isDeletionScheduled: async () => {
      const answer = await ask('/v1/account');
      return typeof field(field(answer?.body, 'account'), 'deletionScheduledFor') === 'string';
    },
    sessionPort: (onDeletionScheduled) => ({
      openSession: async (resumeDeviceId): Promise<SessionResult> => {
        const answer = await ask('/v1/messenger/session', {
          method: 'POST',
          ...(resumeDeviceId === null ? {} : { body: { resumeDeviceId } }),
        });
        if (answer === null) return { kind: 'unreachable', retryAfterMs: null };
        if (codeOf(answer.body) === 'ACCOUNT_DELETION_SCHEDULED') onDeletionScheduled();
        return readSessionAnswer(answer.status, answer.body);
      },
      // Starting again is not built yet (plan 24).
      bindIdentityReset: async () => false,
    }),
  };
}

import type { FastifyBaseLogger } from 'fastify';
import type { RelayRepository } from '../db/repository.js';
import { newMatrixIdentifiers } from './identifiers.js';
import type { MatrixSessions } from './matrix-client.js';
import type { RevocationWorker } from './revocation-worker.js';
import type { MatrixDevice, MessengerStore } from './store.js';

export type StartSessionResult =
  | {
      readonly kind: 'started';
      readonly userId: string;
      readonly deviceId: string;
      readonly accessToken: string;
      readonly refreshToken: string;
      readonly expiresAt: string;
    }
  | {
      readonly kind:
        | 'session_ended'
        | 'replaced'
        | 'resume_mismatch'
        | 'deletion_scheduled'
        | 'age_band_required'
        | 'not_available';
    }
  | { readonly kind: 'unavailable'; readonly retryAfterMs: number | null };

export interface MessengerHooks {
  /**
   * End the Matrix sessions of one device, or of the whole account. Never rejects and does not wait
   * for Synapse, so a revocation in DayFlow cannot fail because of the messenger.
   */
  endSessions(accountId: string, deviceId?: string): Promise<void>;
  /**
   * What the answer to a sign-in refresh adds for an approved device: optional fields, present only
   * while there is something to say. Never rejects.
   */
  warnings?(accountId: string, deviceId: string): Promise<object>;
}

export interface MessengerService extends MessengerHooks {
  /**
   * Without `resumeDeviceId`, opens a new Matrix device and ends the previous one. `familyId` names
   * the sign-in that asks. Null, from an older access token, is treated as ended.
   */
  startSession(
    accountId: string,
    deviceId: string,
    familyId: string | null,
    resumeDeviceId: string | null,
  ): Promise<StartSessionResult>;
  /**
   * End the Matrix session of one device because its owner asked for just that. Unlike
   * `endSessions` it rejects when the store fails: no revocation in DayFlow has queued the work, so
   * the caller has to try again.
   */
  endOwnSession(accountId: string, deviceId: string): Promise<void>;
  /** After a change in the safety store that can end sessions: log them out now, without waiting. */
  kick(): void;
}

export function createMessengerService({
  repo,
  store,
  safety,
  matrix,
  worker,
  log,
  now,
}: {
  readonly repo: Pick<RelayRepository, 'getAccount' | 'getDevice'>;
  readonly store: MessengerStore;
  /** Whether this account may use messages: its profile says so, or the directory is open. */
  readonly safety: {
    getProfile(accountId: string): Promise<{ readonly isAvailable: boolean } | null>;
  };
  readonly matrix: MatrixSessions;
  readonly worker: Pick<RevocationWorker, 'kick'>;
  readonly log: FastifyBaseLogger;
  readonly now: () => number;
}): MessengerService {
  /**
   * Whether the session may be handed out. A revocation during the login can finish its logout
   * before the login reaches Synapse, which brings the revoked device back. It is then queued
   * again. A revocation after this check needs no such care: its logout follows the login.
   *
   * `openDevice` does not look at the age band, so a change during the login shows only here.
   */
  const recheck = async (
    accountId: string,
    deviceId: string,
    familyId: string,
    matrixDevice: MatrixDevice,
  ): Promise<'current' | 'replaced' | 'session_ended' | 'not_available'> => {
    const [account, device, profile, isSignedIn, isCurrent] = await Promise.all([
      repo.getAccount(accountId),
      repo.getDevice(accountId, deviceId),
      safety.getProfile(accountId),
      store.isSignedIn(accountId, deviceId, familyId),
      store.isCurrent(accountId, deviceId, matrixDevice),
    ]);
    const isAllowed =
      account !== null &&
      account.suspendedAt === null &&
      account.deletionScheduledFor === null &&
      device?.approvalStatus === 'approved';
    const isAvailable = profile?.isAvailable === true;
    if (isAllowed && isAvailable && isSignedIn && isCurrent) return 'current';

    await store.enqueueRevocation(matrixDevice);
    // After a sign-out only this sign-in's own mapping: a newer sign-in may have replaced it.
    if (!isAllowed || !isAvailable || isCurrent) await store.endSessions(accountId, deviceId);
    worker.kick();
    if (!isAllowed || !isSignedIn) return 'session_ended';
    return isAvailable ? 'replaced' : 'not_available';
  };

  return {
    startSession: async (accountId, deviceId, familyId, resumeDeviceId) => {
      const account = await repo.getAccount(accountId);
      if (!account || account.suspendedAt !== null) return { kind: 'session_ended' };
      if (account.deletionScheduledFor !== null) return { kind: 'deletion_scheduled' };
      if (familyId === null) return { kind: 'session_ended' };
      const profile = await safety.getProfile(accountId);
      if (!profile) return { kind: 'age_band_required' };
      if (!profile.isAvailable) return { kind: 'not_available' };

      const candidate = newMatrixIdentifiers();
      const mapping = await store.openDevice(
        accountId,
        deviceId,
        familyId,
        candidate,
        resumeDeviceId,
      );
      if (mapping.kind === 'ineligible') return { kind: 'session_ended' };
      if (mapping.kind === 'resume_mismatch') return { kind: 'resume_mismatch' };
      worker.kick(); // for the device this one replaced

      const login = await matrix.startSession(mapping.device);
      const answeredAt = now();
      // Also after a failure: Synapse may have opened the session although its answer was lost.
      const state = await recheck(accountId, deviceId, familyId, mapping.device);
      if (state !== 'current') return { kind: state };
      if (!login.ok) {
        // The mapping stays, so the next new session queues this device for logout.
        const { reason, status, errcode, retryAfterMs } = login;
        log.warn({ reason, status, errcode }, 'Matrix session could not be started');
        return { kind: 'unavailable', retryAfterMs };
      }
      const { expiresInMs, ...session } = login.value;
      return {
        kind: 'started',
        ...session,
        expiresAt: new Date(answeredAt + expiresInMs).toISOString(),
      };
    },

    endOwnSession: async (accountId, deviceId) => {
      await store.endSessions(accountId, deviceId);
      worker.kick();
    },

    kick: () => worker.kick(),

    endSessions: async (accountId, deviceId) => {
      try {
        await store.endSessions(accountId, deviceId);
        worker.kick();
      } catch (err) {
        // The name only: a database error can quote the row. In Postgres the triggers have queued
        // the work already, so nothing is lost.
        log.error(
          { error: err instanceof Error ? err.name : 'unknown' },
          'Matrix sessions could not be queued for revocation',
        );
      }
    },
  };
}

/** One Matrix session: the user part of the Matrix ID and the device it runs on. */
export interface MatrixDevice {
  readonly localpart: string;
  readonly matrixDeviceId: string;
}

/**
 * A Matrix session that must end.
 *
 * Rows have a version because work on one can overlap with a new request for the same device: a
 * session that starts while its device is being revoked is queued again. Finishing the older
 * attempt must not remove that newer request, so `complete` and `reschedule` name the version they
 * worked on and do nothing when it has moved on.
 */
export interface PendingRevocation extends MatrixDevice {
  readonly id: string;
  readonly version: string;
  readonly attempts: number;
}

export type OpenDeviceResult =
  | { readonly kind: 'opened'; readonly device: MatrixDevice }
  /** The account or device may not have a session, or has signed out. */
  | { readonly kind: 'ineligible' }
  /** The device to resume is not the current one. Nothing changed. */
  | { readonly kind: 'resume_mismatch' };

export interface MessengerStore {
  /**
   * Record the Matrix device of a DayFlow device. Without `resumeDeviceId` the candidate becomes
   * the current device and the previous one is queued for revocation; the account keeps its first
   * localpart. With it, the current device is returned if it is the one named.
   *
   * The sign-in that asks, named by its refresh family, must be live: a DayFlow access token stays
   * valid for up to 15 minutes after sign-out and must not open a new Matrix session. Another
   * sign-in on the same device does not count.
   */
  openDevice(
    accountId: string,
    deviceId: string,
    familyId: string,
    candidate: MatrixDevice,
    resumeDeviceId: string | null,
  ): Promise<OpenDeviceResult>;
  /**
   * Whether the refresh family is live on this device: it has a session that has not expired, and
   * none that was revoked. Rotated sessions count.
   */
  isSignedIn(accountId: string, deviceId: string, familyId: string): Promise<boolean>;
  /** Whether `device` is still the mapped one, on an approved device of an open account. */
  isCurrent(accountId: string, deviceId: string, device: MatrixDevice): Promise<boolean>;
  /** Queue the sessions of one device, or of the whole account. Safe to repeat. */
  endSessions(accountId: string, deviceId?: string): Promise<void>;
  /**
   * Queue sessions whose device has no live DayFlow sign-in left, because the last one expired.
   * Deals with up to `limit` devices and returns their number; at `limit`, more may be waiting.
   */
  endExpired(limit: number): Promise<number>;
  /** Queue one session. If it is queued already, raise its version and make it due now. */
  enqueueRevocation(device: MatrixDevice): Promise<void>;
  /** Take due rows, oldest first, and hide them from other callers for `leaseMs`. */
  claimDue(limit: number, leaseMs: number): Promise<readonly PendingRevocation[]>;
  complete(id: string, version: string): Promise<void>;
  reschedule(id: string, version: string, delayMs: number): Promise<void>;
}

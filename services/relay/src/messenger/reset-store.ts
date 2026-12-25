import type { FactorFacts, Method } from './factors.js';
import type { CountedStart, WaitEnd } from './reset-wait.js';

/** How long a permission can be tied and used (D-03). In Postgres the migration holds the number. */
export const RESET_PERMISSION_TTL_MS = 10 * 60 * 1000;
/** How far back the stores report lost factors. More than the 24 hours that the rules look at. */
export const LOSS_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;

/** A new public identity key as Matrix writes it: 32 bytes in unpadded base64. */
export const MASTER_KEY_PATTERN = /^[A-Za-z0-9+/]{43}$/;

export interface ResetPermission {
  readonly permissionId: string;
  /** From the clock of the store. */
  readonly expiresAt: string;
}

/**
 * The way a permission was given on. `now`: a factor that counts was proven. `after_wait`: a wait
 * of the account is ready and its own method was proven again. `first_setup`: an interrupted first
 * setup is claimed, and the permission is good for that only.
 */
export type PermissionWay =
  | { readonly way: 'now' }
  | { readonly way: 'after_wait'; readonly waitId: string }
  | { readonly way: 'first_setup' };

export interface NewResetPermission {
  readonly id: string;
  /** The DayFlow device that passed the identity check. */
  readonly deviceId: string;
  readonly method: Method;
  /** Left out: `now`. */
  readonly way?: PermissionWay;
}

/** What Synapse knows of an earlier recovery setup of the person. No clear word is `unknown`. */
export type RecoverySetup = 'never' | 'exists' | 'unknown';

export type LostFactor = 'passkey' | 'totp';

/** A wait as an approved device of the account is told of it. Times are those of the store. */
export interface WaitView {
  readonly id: string;
  readonly state: 'waiting' | 'ready' | 'over';
  /** The proof that counts when the wait is over. */
  readonly method: 'totp' | 'email';
  readonly lost: readonly LostFactor[];
  readonly step: { readonly at: number; readonly of: number };
  readonly startedAt: number;
  readonly endsAt: number;
  readonly usableUntil: number;
  /** `endsAt` plus 24 hours for each step still to come. */
  readonly earliestAt: number;
  /** Whether the asking device started it. */
  readonly startedHere: boolean;
  /** A permission of this wait reached Synapse, and its outcome is no certain refusal. */
  readonly used: boolean;
  readonly reason: WaitEnd | null;
}

/**
 * What a device is told about the wait of its account. `wait` is `starting` while the first email
 * is on its way; a wait that runs or is ready for every approved device; one that is over only for
 * the device that started it, until it has seen that, another wait began or messages were started
 * again. Null otherwise, and for a device that is not approved.
 */
export interface WaitOverview {
  readonly now: number;
  /** The starts of the last 30 days that count towards the limit. */
  readonly starts: readonly CountedStart[];
  readonly wait: WaitView | { readonly state: 'starting' } | null;
  /** A claimed first setup of this device was refused, because Synapse could not rule one out. */
  readonly firstSetupRefused: boolean;
}

export interface NewWait {
  readonly id: string;
  readonly deviceId: string;
  readonly method: 'totp' | 'email';
  readonly lost: readonly LostFactor[];
  /** 2 if a second wait must follow before email counts. */
  readonly steps: 1 | 2;
  /** The wait that this one continues, for a second step. */
  readonly previousId: string | null;
  /** HMAC of the token in the email. */
  readonly tokenHash: string;
}

/**
 * `created`: the row is there, and the email can go out. `exists`: a wait runs, is ready or is
 * being started, and nothing changed. `limit`: not enough of the 3 starts in 30 days are free.
 * `refused`: the device or the account may not act, or the wait to continue is not ready.
 */
export type WaitCreated = 'created' | 'exists' | 'limit' | 'refused';
/**
 * `begun`: the times are set. `refused`: the email is out, so the start counts, but no wait began.
 * `gone`: no such start, or it is older than 30 seconds and can never become a wait.
 */
export type WaitBegun = 'begun' | 'refused' | 'gone';

/** Who stops a wait: an approved device of the account, or whoever holds the token of the email. */
export type WaitStopper =
  | { readonly accountId: string; readonly deviceId: string; readonly waitId: string }
  | { readonly tokenHash: string };

/** What Synapse reports after it was told yes: the keys were replaced, or it refused after all. */
export type RestartOutcome = 'replaced' | 'refused';

/** How long Synapse may stay silent before the email says that nobody can tell yet. */
export const NOTICE_WAIT_MS = 60_000;
/** The pauses between tries to send an email grow from the first to the second number. */
export const NOTICE_RETRY_MS = [60_000, 60 * 60_000] as const;
/** An email that could not be sent for this long is given up. */
export const NOTICE_GIVE_UP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The newest mark of an account, as one of its devices sees it: messages were started again, or
 * may have been. Both times that decide `approvedBefore` are those of the store.
 */
export interface RestartMark {
  readonly markId: string;
  readonly at: string;
  /** The DayFlow device that passed the identity check, if it still exists. */
  readonly deviceId: string | null;
  readonly byThisDevice: boolean;
  /** Whether the asking device was approved before the mark. Only such a device is asked. */
  readonly approvedBefore: boolean;
  readonly answer: 'me' | 'not_me' | null;
}

/** A DayFlow device that has a messaging session, as its owner is told of it. */
export interface MessagingDevice {
  readonly deviceId: string;
  readonly label: string;
  readonly matrixDeviceId: string;
  readonly lastSeenAt: string;
  /** From the clock of the store, like the time of a mark. */
  readonly approvedAt: string | null;
}

/** What an email can say: what Synapse reported, or that it has not reported yet. */
export type NoticeKind = RestartOutcome | 'unknown';

export interface SecurityNotice {
  readonly id: string;
  readonly to: string;
  readonly kind: NoticeKind;
  /** When the permission reached Synapse, from the clock of the store. */
  readonly at: string;
  readonly attempts: number;
}

/**
 * Permissions to start messages again, and the facts that decide which proof counts (D-03, D-34).
 * A permission belongs to one account, works once, ends after 10 minutes and is tied to one public
 * identity key. Every refusal looks the same: null or false.
 */
export interface ResetStore {
  /**
   * The facts of one account from one snapshot, with the time of the store. Null if the account or
   * the sign-in (`familyId`) is unknown.
   */
  readFacts(accountId: string, familyId: string): Promise<FactorFacts | null>;
  /**
   * A new permission. It ends the earlier ones of the account that were not used. Null if the
   * device is not an approved one of this account, or the account is suspended or about to go.
   */
  grantPermission(
    accountId: string,
    permission: NewResetPermission,
  ): Promise<ResetPermission | null>;
  /**
   * Ties the permission to the new public identity key, once. The same key from the same device
   * again answers the same and changes nothing. Null for another key, another device, another
   * account, and a permission that is unknown, expired, used or voided.
   */
  tiePermission(
    accountId: string,
    tie: { readonly permissionId: string; readonly deviceId: string; readonly masterKey: string },
  ): Promise<ResetPermission | null>;
  /** Ends a permission that was not used, for good. False if there is none that could end. */
  voidPermission(accountId: string, permissionId: string): Promise<boolean>;

  /**
   * Synapse asks whether this person may replace their identity keys with this one (D-31). True
   * once, for a permission tied to exactly this key that has not ended, while its device is still
   * approved and the account may act. The yes is stored together with its audit entry, the mark and
   * the job for the email, before anyone hears it.
   */
  usePermission(use: {
    readonly localpart: string;
    readonly masterKey: string;
    /** Left out: `unknown`. Only a permission for a first setup looks at it. */
    readonly recoverySetup?: RecoverySetup;
  }): Promise<boolean>;
  /**
   * Synapse reports what became of it (D-35). A refusal ends the permission and removes its mark,
   * whether it arrives before or after the yes. False if no permission of this person is tied to
   * this key; true otherwise, also when the report changes nothing.
   */
  reportOutcome(report: {
    readonly localpart: string;
    readonly masterKey: string;
    readonly outcome: RestartOutcome;
  }): Promise<boolean>;
  /** The newest mark of the account. Null without one, and for a device that is not approved. */
  readMark(accountId: string, deviceId: string): Promise<RestartMark | null>;
  /**
   * A device answers the newest mark. Only a device that is asked may: approved before the mark,
   * and not the one that started again. The answer is the device's own and can be changed, also
   * from `not_me` to `me` ("It was me after all"); a newer mark asks again. True if it was stored.
   */
  answerMark(
    accountId: string,
    answer: {
      readonly deviceId: string;
      readonly markId: string;
      readonly answer: 'me' | 'not_me';
    },
  ): Promise<boolean>;
  /** The wait of the account, brought up to date, and the starts that count. */
  readWaits(accountId: string, deviceId: string): Promise<WaitOverview>;
  /**
   * The first half of a start: a row that is no wait yet. The caller then sends the email, and
   * only `beginWait` makes a wait of it.
   */
  createWait(accountId: string, wait: NewWait): Promise<WaitCreated>;
  /**
   * The second half: the mail server has taken the email. The facts are read again under the lock:
   * a factor or the address that changed since `createWait`, or an account that may not act, give
   * `refused`.
   */
  beginWait(accountId: string, waitId: string): Promise<WaitBegun>;
  /** The email was not taken: the start is dropped and does not count. */
  dropWait(accountId: string, waitId: string): Promise<boolean>;
  /**
   * Stops a wait that runs or is ready. `stopped` is false for everything else, with `used` false
   * too, so that an unknown, old or used token learns nothing.
   */
  stopWait(by: WaitStopper): Promise<{ readonly stopped: boolean; readonly used: boolean }>;
  /** The device that started a wait has seen that it is over. Once, and only for one that is. */
  markWaitShown(
    accountId: string,
    shown: { readonly waitId: string; readonly deviceId: string },
  ): Promise<boolean>;

  /**
   * The approved devices of the account that have a messaging session, oldest first. A device that
   * is pending, revoked or signed out of messages is missing.
   */
  listDevices(accountId: string): Promise<readonly MessagingDevice[]>;
  /**
   * The emails that are due, each with what is known by now. A claimed one comes back after a
   * growing pause unless `finishNotice` is called, so a crash can send one twice, never not at all.
   */
  claimNotices(limit: number): Promise<readonly SecurityNotice[]>;
  /** The email went out and said this. A later outcome sends nothing more. */
  finishNotice(id: string, kind: NoticeKind): Promise<void>;
}

import type { FactorFacts, Method } from './factors.js';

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

export interface NewResetPermission {
  readonly id: string;
  /** The DayFlow device that passed the identity check. */
  readonly deviceId: string;
  readonly method: Method;
}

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
  usePermission(use: { readonly localpart: string; readonly masterKey: string }): Promise<boolean>;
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
   * and not the one that started again. `not_me` stays; `me` can still become `not_me`. True if the
   * stored answer is now the one given.
   */
  answerMark(
    accountId: string,
    answer: {
      readonly deviceId: string;
      readonly markId: string;
      readonly answer: 'me' | 'not_me';
    },
  ): Promise<boolean>;
  /**
   * The emails that are due, each with what is known by now. A claimed one comes back after a
   * growing pause unless `finishNotice` is called, so a crash can send one twice, never not at all.
   */
  claimNotices(limit: number): Promise<readonly SecurityNotice[]>;
  /** The email went out and said this. A later outcome sends nothing more. */
  finishNotice(id: string, kind: NoticeKind): Promise<void>;
}

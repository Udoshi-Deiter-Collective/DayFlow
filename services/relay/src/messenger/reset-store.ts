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
}

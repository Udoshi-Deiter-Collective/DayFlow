import type { AgeBand, ContactMethod } from './pair-rules.js';
import type { PolicyFacts } from './policy.js';

/** How long an invite can be redeemed. A code is short-lived, because it is read out in person. */
export const LINK_TTL_SECONDS = 259_200;
export const CODE_TTL_SECONDS = 300;
export const INVITE_TTL_SECONDS: Readonly<Record<ContactMethod, number>> = {
  link: LINK_TTL_SECONDS,
  code: CODE_TTL_SECONDS,
};

/** `review`: the band is set, but messaging is off until an admin has looked. */
export type SetBandResult = 'set' | 'unchanged' | 'review' | 'refused';

export interface MessagingProfile {
  readonly ageBand: AgeBand;
  /** Typed for messaging (D-43). The only name other people see, never the one of the account. */
  readonly displayName: string;
  readonly isReviewPending: boolean;
  /** Whether this person may message now. */
  readonly isAvailable: boolean;
}

/** An invite that can still be redeemed. */
export interface Invite {
  readonly id: string;
  readonly kind: ContactMethod;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface Contact {
  readonly id: string;
  readonly status: 'requested' | 'accepted';
  readonly isMineToAnswer: boolean;
  readonly displayName: string;
  /** Null until both have agreed. */
  readonly localpart: string | null;
  readonly updatedAt: string;
}

/** Shows how the person was known when they were blocked: by name, or by Matrix name. */
export interface Block {
  readonly id: string;
  readonly displayName: string | null;
  readonly localpart: string | null;
  readonly createdAt: string;
}

export interface MessagingName {
  readonly localpart: string;
  readonly displayName: string;
}

/** `notice`: may, once they have seen that name and online status are visible to others. */
export type PeopleAccess = 'listed' | 'notice' | 'refused';

/** One row of the People list. `accountId` is for the relay only and never leaves it. */
export interface ListedPerson {
  readonly accountId: string;
  /** Names the row. Neither an account ID nor a Matrix name. */
  readonly listingId: string;
  readonly displayName: string;
  /** The open request or contact between the two, if there is one. */
  readonly contact: {
    readonly id: string;
    readonly status: 'requested' | 'accepted';
    readonly isMineToAnswer: boolean;
    /** Null until both have agreed. */
    readonly localpart: string | null;
  } | null;
}

export type BlockTarget = { readonly contactId: string } | { readonly localpart: string };

/**
 * Work to do on Synapse as `actorLocalpart`: leave the rooms shared with the other person and keep
 * the ignore list right. The flags describe the pair at the time of the claim. `version` works as in
 * `PendingRevocation`.
 */
export interface RoomJob {
  readonly id: string;
  readonly version: string;
  readonly attempts: number;
  /** Attempts that failed although Synapse answered. Zero again once the job is queued anew. */
  readonly failures: number;
  readonly actorLocalpart: string;
  readonly otherLocalpart: string;
  /** The same for every attempt. */
  readonly matrixDeviceId: string;
  readonly isBlocked: boolean;
  readonly isContact: boolean;
  readonly isUnignore: boolean;
}

export interface BandReview {
  readonly accountId: string;
  readonly displayName: string;
  readonly ageBand: AgeBand;
  readonly previousBand: AgeBand | null;
  readonly reviewSince: string;
}

/**
 * Who may reach whom. No method says why it refused (D-12, D-20): a caller could pass it on, and it
 * would tell someone that they were blocked or that an account is a minor's.
 */
export interface SafetyStore {
  peopleAccess(accountId: string): Promise<PeopleAccess>;
  /** The notice was seen: list this person. False: they may not be listed. */
  joinPeople(accountId: string): Promise<boolean>;
  /** Takes the person off the list. Also succeeds when they are not on it. */
  leavePeople(accountId: string): Promise<void>;
  /** Empty for anyone who is not listed. Never includes the caller or a blocked pair. */
  listPeople(accountId: string): Promise<readonly ListedPerson[]>;
  /** The ID of the new request. Null for every refusal. */
  requestPerson(accountId: string, listingId: string): Promise<string | null>;

  getProfile(accountId: string): Promise<MessagingProfile | null>;
  /**
   * With the same band this only changes the name and returns `unchanged`. Another band is refused
   * during a review, within 365 days of the last change, and always once an admin has set it (D-54).
   * A change to or from 18+ needs a review (D-55). A name that is empty,
   * longer than 40 characters or holds an `@` is a mistake of the caller and rejects.
   */
  setProfile(
    accountId: string,
    profile: { readonly ageBand: AgeBand; readonly displayName: string },
  ): Promise<SetBandResult>;
  /**
   * After an answer under 13 (D-44). Turns messaging off and ends the sessions of an account that
   * has a band. Otherwise it writes nothing and returns false.
   */
  requireReview(accountId: string): Promise<boolean>;
  /** Also ends a review, and locks the band for the person (D-54). False when the account has no band. */
  adminSetAgeBand(accountId: string, band: AgeBand, adminUsername: string): Promise<boolean>;
  /** Oldest first, at most 100. */
  listBandReviews(limit: number): Promise<readonly BandReview[]>;
  /** End the sessions of everyone who may not message under the current settings. */
  endDisallowedSessions(): Promise<number>;

  /** Null when the person may not message or has reached the daily limit. */
  createInvite(
    accountId: string,
    kind: ContactMethod,
    tokenHmac: string,
  ): Promise<{ readonly id: string; readonly expiresAt: string } | null>;
  listInvites(accountId: string): Promise<readonly Invite[]>;
  revokeInvite(accountId: string, inviteId: string): Promise<boolean>;
  /** The ID of the new request, or null. A refusal leaves the invite unused and counts as a wrong try. */
  redeemInvite(accountId: string, tokenHmac: string): Promise<string | null>;

  listContacts(accountId: string): Promise<readonly Contact[]>;
  /** Only the person who made the invite can answer. */
  answerRequest(accountId: string, contactId: string, accept: boolean): Promise<boolean>;
  removeContact(accountId: string, contactId: string): Promise<boolean>;
  /** Returns nothing, also for an unknown target. */
  block(accountId: string, target: BlockTarget): Promise<void>;
  /** Does not restore the contact. */
  unblock(accountId: string, blockId: string): Promise<boolean>;
  listBlocks(accountId: string): Promise<readonly Block[]>;

  /** The Matrix name of this account, or null if it has none yet. */
  localpartOf(accountId: string): Promise<string | null>;
  /**
   * The names that these people chose for messaging. Deleted accounts are missing. A block, a
   * suspension or a review changes nothing, because the answer would show it.
   */
  messagingNames(localparts: readonly string[]): Promise<readonly MessagingName[]>;
  /** Puts each of `localparts` into `people` or into `deleted` (D-48). */
  policyFacts(localparts: readonly string[]): Promise<PolicyFacts>;
  /**
   * Take due jobs and hide them from other callers for `leaseMs`. At most one for each person, and
   * none for `busy` localparts. A job that has failed comes after the person's other ones (D-59).
   */
  claimRoomJobs(
    limit: number,
    leaseMs: number,
    busy?: readonly string[],
  ): Promise<readonly RoomJob[]>;
  /**
   * The first time, this only puts the job off for 10 seconds. The second run finds an invitation or
   * a join that Synapse was already processing when the job was queued (D-62).
   */
  completeRoomJob(id: string, version: string): Promise<void>;
  /** `isOwnFailure` when Synapse answered, so that the trouble is with this job. */
  rescheduleRoomJob(
    id: string,
    version: string,
    delayMs: number,
    isOwnFailure: boolean,
  ): Promise<void>;
}

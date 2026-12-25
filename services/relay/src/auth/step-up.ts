import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hmacDigest } from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import {
  type AuthContext,
  type AuthenticatedPrincipal,
  authenticateRequest,
  recentSignInKey,
  type SignInProof,
} from './sessions.js';
import type { CheckedFactor } from './totp-check.js';

/**
 * Fresh identity check ("step-up"). A session shows that someone signed in on this device once. It
 * does not show who is sitting there now, so changing how an account opens needs a check that is at
 * least as strong as a full sign-in to that account.
 *
 *   openStepUp     the server decides which methods and passkeys may answer
 *   issueProof     a passed check becomes a proof for one purpose (step-up-routes.ts)
 *   requireStepUp  the protected route uses the proof up, or refuses with STEP_UP_REQUIRED
 */

interface PurposeRule {
  /** Completes “Use this code to …” in the email and names the action in the dialog. */
  readonly action: string;
  /** 'client': the browser may open the check itself. 'server': only a route on the relay may. */
  readonly openedBy: 'client' | 'server';
  /** Whether a complete sign-in in this session within the last 10 minutes is enough. */
  readonly recentSignIn: boolean;
  /**
   * Whether a code by email counts although the account has a verified authenticator. Only where
   * the answer opens nothing by itself: the wait of 24 hours that comes before a weaker proof
   * (D-40), for someone whose authenticator is lost. It counts when the check is opened and again
   * when the proof is used. Never for a purpose that the browser can open.
   */
  readonly emailDespiteAuthenticator: boolean;
}

/** Every purpose there is. A new one is one line here. */
const CLIENT = {
  openedBy: 'client',
  recentSignIn: true,
  emailDespiteAuthenticator: false,
} as const;
const SERVER = { openedBy: 'server', recentSignIn: false } as const;

export const STEP_UP_PURPOSES = {
  'passkey.add': { action: 'add a passkey', ...CLIENT },
  'passkey.remove': { action: 'remove a passkey', ...CLIENT },
  'totp.enroll': { action: 'set up an authenticator app', ...CLIENT },
  'messenger.start_again': {
    action: 'start your messages again',
    ...SERVER,
    emailDespiteAuthenticator: false,
  },
  /** After the wait of 24 hours, with the factor that the wait was for. */
  'messenger.start_again_after_wait': {
    action: 'start your messages again',
    ...SERVER,
    emailDespiteAuthenticator: true,
  },
  /** An interrupted first setup. Its permission counts only where Synapse never had a setup. */
  'messenger.first_setup': {
    action: 'set up your messages',
    ...SERVER,
    emailDespiteAuthenticator: true,
  },
  /** Starts the wait only. Its proof gives no permission. */
  'messenger.start_wait': {
    action: 'ask to start your messages again',
    ...SERVER,
    emailDespiteAuthenticator: true,
  },
} as const satisfies Readonly<Record<string, PurposeRule>>;

export type StepUpPurpose = keyof typeof STEP_UP_PURPOSES;
export type StepUpMethod = 'passkey' | 'totp' | 'recovery_code' | 'email';

export function purposeRule(purpose: StepUpPurpose): PurposeRule {
  return STEP_UP_PURPOSES[purpose];
}

/** What the relay route that needs the check accepts. Leaving a field out means no extra limit. */
export interface StepUpLimits {
  readonly methods?: readonly StepUpMethod[];
  /** WebAuthn credential IDs that may answer. Other methods are not affected by it. */
  readonly credentialIds?: readonly string[];
}

/** Who passed which check. `credentialId` is set only for a passkey, `basis` only for the codes. */
export interface StepUpResult {
  readonly accountId: string;
  readonly familyId: string;
  readonly purpose: StepUpPurpose;
  readonly source: 'check' | 'recent_sign_in';
  readonly method: StepUpMethod | 'oauth';
  readonly credentialId: string | null;
  readonly basis: string | null;
}

export interface StepUpSession extends AuthenticatedPrincipal {
  readonly familyId: string;
}

/** An open check: what the server allows as an answer. */
export interface StepUpCheck {
  readonly purpose: StepUpPurpose;
  readonly methods: readonly StepUpMethod[];
  readonly credentialIds: readonly string[];
}

export interface OpenedStepUp {
  readonly checkId: string;
  readonly purpose: StepUpPurpose;
  readonly methods: readonly StepUpMethod[];
  /** Where a code by email would go. The caller is signed in to this account. */
  readonly email: string;
  readonly expiresInSeconds: number;
}

export const STEP_UP_CHECK_TTL_SECONDS = 10 * 60;
export const STEP_UP_PROOF_TTL_SECONDS = 5 * 60;

export const stepUpProofField = z.string().trim().min(20).max(128).optional();

export function stepUpCheckKey(session: StepUpSession, checkId: string): string {
  return `step_up_check:${session.accountId}:${session.familyId}:${checkId}`;
}

/** The binding is part of the key, so finding a proof, comparing it and using it up is one step. */
function proofKey(
  ctx: AuthContext,
  session: StepUpSession,
  purpose: StepUpPurpose,
  proof: string,
): string {
  const bound = JSON.stringify([session.accountId, session.familyId, purpose, proof]);
  return `step_up_proof:${hmacDigest(ctx.config.tokenHmacKey, `step_up_proof:${bound}`)}`;
}

/**
 * Like `authenticateRequest`, and the sign-in must still exist. An access token stays valid for some
 * minutes after a sign-out, which must not be enough to change how the account opens.
 */
export async function authenticateSession(
  ctx: AuthContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<StepUpSession | null> {
  const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
  if (!principal) return null;
  const { familyId } = principal;
  if (familyId === null) {
    // A token from before the family was in it. The clients answer this code with a refresh.
    reply.code(401).send({
      error: { code: 'INVALID_TOKEN', message: 'Access token is invalid or expired.' },
    });
    return null;
  }
  if (!(await ctx.repo.isRefreshFamilyActive(principal.accountId, familyId))) {
    reply.code(401).send({
      error: { code: 'SESSION_EXPIRED', message: 'Session has been revoked or expired.' },
    });
    return null;
  }
  return { ...principal, familyId };
}

export async function isEmailSignInAvailable(ctx: AuthContext): Promise<boolean> {
  if (!ctx.config.emailAuthEnabled) return false;
  const settings = ctx.telemetry ? await ctx.telemetry.getSettings() : null;
  return settings?.authControls.emailAuthEnabled !== false;
}

/**
 * What an authenticator or recovery code proof rests on. It changes when the authenticator does, and
 * for a recovery code also when another one is used, because then somebody else may hold the list.
 */
function factorBasis(ctx: AuthContext, method: 'totp' | 'recovery_code', factor: CheckedFactor) {
  const codes = method === 'recovery_code' ? [...factor.recoveryHashes].sort() : [];
  const state = JSON.stringify([factor.encryptedSecret.toString('base64'), codes]);
  return hmacDigest(ctx.config.tokenHmacKey, `step_up_basis:${state}`);
}

/**
 * Whether what a check rested on is still there. Asked when a proof is used and again at the end of a
 * longer action, so that removing a lost passkey or authenticator also ends what it had opened.
 */
export async function stillHolds(ctx: AuthContext, result: StepUpResult): Promise<boolean> {
  if (result.method === 'passkey') {
    const passkeys = await ctx.repo.listPasskeys(result.accountId);
    return passkeys.some((pk) => pk.credentialId === result.credentialId);
  }
  const factor = await ctx.repo.getTotpFactor(result.accountId);
  if (result.method === 'email' || result.method === 'oauth') {
    // These open an account by themselves only while it has no authenticator. The one exception is
    // a code by email for a purpose that says so, and never a sign-in.
    const isExcepted =
      result.method === 'email' &&
      result.source === 'check' &&
      purposeRule(result.purpose).emailDespiteAuthenticator;
    return !factor?.verifiedAt || isExcepted;
  }
  return factor?.verifiedAt ? factorBasis(ctx, result.method, factor) === result.basis : false;
}

function isWithinLimits(result: StepUpResult, limits: StepUpLimits): boolean {
  if (limits.methods && !limits.methods.some((m) => m === result.method)) return false;
  return (
    result.method !== 'passkey' ||
    !limits.credentialIds ||
    (result.credentialId !== null && limits.credentialIds.includes(result.credentialId))
  );
}

/** Open a check. The methods are settled here, on the server, before the person is asked. */
export async function openStepUp(
  ctx: AuthContext,
  session: StepUpSession,
  purpose: StepUpPurpose,
  limits: StepUpLimits = {},
): Promise<OpenedStepUp | null> {
  const { accountId } = session;
  const [account, passkeys, factor, emailAvailable] = await Promise.all([
    ctx.repo.getAccount(accountId),
    ctx.repo.listPasskeys(accountId),
    ctx.repo.getTotpFactor(accountId),
    isEmailSignInAvailable(ctx),
  ]);
  if (!account) return null;

  const credentialIds = passkeys
    .map((pk) => pk.credentialId)
    .filter((id) => !limits.credentialIds || limits.credentialIds.includes(id));
  const hasAuthenticator = Boolean(factor?.verifiedAt);
  const emailCounts = !hasAuthenticator || purposeRule(purpose).emailDespiteAuthenticator;
  const emailOpensAccount = emailCounts && emailAvailable && account.emailVerifiedAt !== null;
  const usable: readonly (readonly [StepUpMethod, boolean])[] = [
    ['passkey', credentialIds.length > 0],
    ['totp', hasAuthenticator],
    ['recovery_code', hasAuthenticator && (factor?.recoveryHashes.length ?? 0) > 0],
    ['email', emailOpensAccount],
  ];
  const methods = usable
    .filter(([method, ok]) => ok && (!limits.methods || limits.methods.includes(method)))
    .map(([method]) => method);

  const checkId = newUlid();
  const check: StepUpCheck = { purpose, methods, credentialIds };
  await ctx.challenges.setJson(stepUpCheckKey(session, checkId), check, STEP_UP_CHECK_TTL_SECONDS);

  return {
    checkId,
    purpose,
    methods,
    email: account.email,
    expiresInSeconds: STEP_UP_CHECK_TTL_SECONDS,
  };
}

export type PassedCheck =
  | { readonly method: 'passkey'; readonly credentialId: string }
  | { readonly method: 'totp' | 'recovery_code'; readonly factor: CheckedFactor }
  | { readonly method: 'email' };

/** Turn a passed check into a proof. Only step-up-routes.ts calls this, after verifying a method. */
export async function issueProof(
  ctx: AuthContext,
  session: StepUpSession,
  purpose: StepUpPurpose,
  passed: PassedCheck,
): Promise<string> {
  const proof = generateOpaqueToken(32);
  const result: StepUpResult = {
    accountId: session.accountId,
    familyId: session.familyId,
    purpose,
    source: 'check',
    method: passed.method,
    credentialId: passed.method === 'passkey' ? passed.credentialId : null,
    basis: 'factor' in passed ? factorBasis(ctx, passed.method, passed.factor) : null,
  };
  await ctx.challenges.setJson(
    proofKey(ctx, session, purpose, proof),
    result,
    STEP_UP_PROOF_TTL_SECONDS,
  );
  return proof;
}

async function readRecentSignIn(
  ctx: AuthContext,
  session: StepUpSession,
  purpose: StepUpPurpose,
): Promise<StepUpResult | null> {
  if (!purposeRule(purpose).recentSignIn) return null;
  const signIn = await ctx.challenges.getJson<SignInProof>(
    recentSignInKey(session.accountId, session.familyId),
  );
  if (!signIn) return null;
  return {
    accountId: session.accountId,
    familyId: session.familyId,
    purpose,
    source: 'recent_sign_in',
    method: signIn.method,
    credentialId: signIn.credentialId,
    basis: null,
  };
}

/**
 * Guard a route. Uses the proof up and says who passed which check, or refuses the request and
 * returns null. Pass the same limits as to `openStepUp`: a proof from a wider check is refused.
 */
export async function requireStepUp(
  ctx: AuthContext,
  reply: FastifyReply,
  session: StepUpSession,
  purpose: StepUpPurpose,
  proof: string | undefined,
  limits: StepUpLimits = {},
): Promise<StepUpResult | null> {
  const result =
    (proof
      ? await ctx.challenges.consumeJson<StepUpResult>(proofKey(ctx, session, purpose, proof))
      : null) ?? (await readRecentSignIn(ctx, session, purpose));
  if (result && isWithinLimits(result, limits) && (await stillHolds(ctx, result))) {
    return result;
  }
  // 403, not 401: a client answers 401 with a token refresh, which can never help here.
  reply.code(403).send({
    error: {
      code: 'STEP_UP_REQUIRED',
      message:
        'Confirm that it is you before changing how you sign in. If DayFlow does not ask you, reload the page and try again.',
    },
  });
  return null;
}

/** How the check reads in the audit log. */
export function describeStepUp(result: StepUpResult): string {
  return result.source === 'check' ? result.method : `recent_sign_in_${result.method}`;
}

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
}

/** Every purpose there is. A new one is one line here. */
export const STEP_UP_PURPOSES = {
  'passkey.add': { action: 'add a passkey', openedBy: 'client', recentSignIn: true },
  'passkey.remove': { action: 'remove a passkey', openedBy: 'client', recentSignIn: true },
  'totp.enroll': { action: 'set up an authenticator app', openedBy: 'client', recentSignIn: true },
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

/** Who passed which check. `credentialId` is set only for a passkey. */
export interface StepUpResult {
  readonly accountId: string;
  readonly familyId: string;
  readonly purpose: StepUpPurpose;
  readonly source: 'check' | 'recent_sign_in';
  readonly method: StepUpMethod | 'oauth';
  readonly credentialId: string | null;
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
  /** Whether signing out and in again would count as the check for the next 10 minutes. */
  readonly signInAgain: boolean;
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

/** Count first, compare after: requests that arrive together cannot all slip under the limit. */
export async function withinAccountLimit(
  ctx: AuthContext,
  reply: FastifyReply,
  accountId: string,
  limit: { readonly name: string; readonly max: number; readonly windowSeconds: number },
): Promise<boolean> {
  const count = await ctx.challenges.incrementWithTtl(
    `rl:${limit.name}:${accountId}`,
    limit.windowSeconds,
  );
  if (count <= limit.max) return true;
  reply.code(429).send({
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many attempts for this account. Please wait before trying again.',
      retryAfterSeconds: limit.windowSeconds,
    },
  });
  return false;
}

/** One budget for everything that can be guessed: authenticator, recovery and email codes. */
export async function withinCodeGuessLimit(
  ctx: AuthContext,
  reply: FastifyReply,
  accountId: string,
): Promise<boolean> {
  return (
    (await withinAccountLimit(ctx, reply, accountId, {
      name: 'step_up_code',
      max: 10,
      windowSeconds: 15 * 60,
    })) &&
    (await withinAccountLimit(ctx, reply, accountId, {
      name: 'step_up_code_day',
      max: 30,
      windowSeconds: 24 * 60 * 60,
    }))
  );
}

export async function isEmailSignInAvailable(ctx: AuthContext): Promise<boolean> {
  if (!ctx.config.emailAuthEnabled) return false;
  const settings = ctx.telemetry ? await ctx.telemetry.getSettings() : null;
  return settings?.authControls.emailAuthEnabled !== false;
}

/**
 * Email and provider sign-in open an account by themselves only while it has no authenticator. This
 * is asked again when a proof is used, because an authenticator may have been added in between.
 */
async function isStrongEnough(
  ctx: AuthContext,
  accountId: string,
  method: StepUpResult['method'],
): Promise<boolean> {
  if (method !== 'email' && method !== 'oauth') return true;
  const factor = await ctx.repo.getTotpFactor(accountId);
  return !factor?.verifiedAt;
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
  const [account, passkeys, factor, identities, emailAvailable] = await Promise.all([
    ctx.repo.getAccount(accountId),
    ctx.repo.listPasskeys(accountId),
    ctx.repo.getTotpFactor(accountId),
    ctx.repo.listOAuthIdentities(accountId),
    isEmailSignInAvailable(ctx),
  ]);
  if (!account) return null;

  const credentialIds = passkeys
    .map((pk) => pk.credentialId)
    .filter((id) => !limits.credentialIds || limits.credentialIds.includes(id));
  const hasAuthenticator = Boolean(factor?.verifiedAt);
  const emailOpensAccount = !hasAuthenticator && emailAvailable && account.emailVerifiedAt !== null;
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
    signInAgain:
      purposeRule(purpose).recentSignIn &&
      !limits.methods &&
      !limits.credentialIds &&
      !hasAuthenticator &&
      (emailOpensAccount || identities.length > 0),
    expiresInSeconds: STEP_UP_CHECK_TTL_SECONDS,
  };
}

/** Turn a passed check into a proof. Only step-up-routes.ts calls this, after verifying a method. */
export async function issueProof(
  ctx: AuthContext,
  session: StepUpSession,
  purpose: StepUpPurpose,
  passed: { readonly method: StepUpMethod; readonly credentialId: string | null },
): Promise<string> {
  const proof = generateOpaqueToken(32);
  const result: StepUpResult = {
    accountId: session.accountId,
    familyId: session.familyId,
    purpose,
    source: 'check',
    method: passed.method,
    credentialId: passed.credentialId,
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
  if (
    result &&
    isWithinLimits(result, limits) &&
    (await isStrongEnough(ctx, session.accountId, result.method))
  ) {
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

/** Whether a check that allowed a longer action still holds at its end. */
export async function stillHolds(ctx: AuthContext, result: StepUpResult): Promise<boolean> {
  return isStrongEnough(ctx, result.accountId, result.method);
}

/** How the check reads in the audit log. */
export function describeStepUp(result: StepUpResult): string {
  return result.source === 'check' ? result.method : `recent_sign_in_${result.method}`;
}

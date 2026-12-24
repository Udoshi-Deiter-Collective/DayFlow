import {
  type AuthenticationResponseJSON,
  generateAuthenticationOptions,
} from '@simplewebauthn/server';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { constantTimeEqualHex, hmacDigest } from '../crypto/envelope.js';
import { formatCode6, generateOtp6, normalizeCode6 } from '../crypto/tokens.js';
import { type AuthContext, MAX_VERIFY_ATTEMPTS } from './sessions.js';
import {
  authenticateSession,
  issueProof,
  openStepUp,
  purposeRule,
  STEP_UP_CHECK_TTL_SECONDS,
  STEP_UP_PROOF_TTL_SECONDS,
  STEP_UP_PURPOSES,
  type StepUpCheck,
  type StepUpMethod,
  type StepUpPurpose,
  type StepUpSession,
  stepUpCheckKey,
  withinAccountLimit,
  withinCodeGuessLimit,
} from './step-up.js';
import { verifyAccountTotpOrRecovery } from './totp-check.js';
import {
  checkPasskeyAnswer,
  describePasskeys,
  getRpConfig,
  type StoredWebAuthnChallenge,
  WEBAUTHN_CHALLENGE_TTL_SECONDS,
} from './webauthn.js';

const PURPOSES = Object.keys(STEP_UP_PURPOSES) as [StepUpPurpose, ...StepUpPurpose[]];

const checkIdField = z.string().regex(/^[0-9A-HJKMNP-TV-Z]{26}$/);
const openBodySchema = z.object({ purpose: z.enum(PURPOSES) });
const checkBodySchema = z.object({ checkId: checkIdField });
const verifyBodySchema = z.discriminatedUnion('method', [
  z.object({
    checkId: checkIdField,
    method: z.literal('passkey'),
    response: z.looseObject({ id: z.string().min(1).max(2048) }),
  }),
  z.object({
    checkId: checkIdField,
    method: z.enum(['totp', 'recovery_code', 'email']),
    code: z.string().trim().min(6).max(24),
  }),
]);

interface StoredEmailCode {
  readonly codeHash: string;
}

const passkeyKey = (checkKey: string): string => `${checkKey}:passkey`;
const emailKey = (checkKey: string): string => `${checkKey}:email`;
const triesKey = (checkKey: string): string => `${checkKey}:tries`;

const fail = (reply: FastifyReply, status: number, code: string, message: string): null => {
  reply.code(status).send({ error: { code, message } });
  return null;
};
const expired = (reply: FastifyReply): null =>
  fail(reply, 400, 'STEP_UP_EXPIRED', 'This check has expired. Start again.');

export function registerStepUpRoutes(app: FastifyInstance, ctx: AuthContext): void {
  const codeHash = (checkKey: string, code: string): string =>
    hmacDigest(ctx.config.tokenHmacKey, `step_up_email:${checkKey}:${normalizeCode6(code)}`);

  /** Load an open check of this session that allows the method, or answer the request. */
  const loadCheck = async (
    reply: FastifyReply,
    session: StepUpSession,
    checkId: string,
    method: StepUpMethod,
  ): Promise<{ readonly key: string; readonly check: StepUpCheck } | null> => {
    const key = stepUpCheckKey(session, checkId);
    const check = await ctx.challenges.getJson<StepUpCheck>(key);
    if (!check) return expired(reply);
    if (!check.methods.includes(method)) {
      return fail(
        reply,
        400,
        'STEP_UP_METHOD_NOT_ALLOWED',
        'That way of checking is not available for this account.',
      );
    }
    return { key, check };
  };

  const verifyPasskey = async (
    request: FastifyRequest,
    reply: FastifyReply,
    session: StepUpSession,
    open: { readonly key: string; readonly check: StepUpCheck },
    answer: AuthenticationResponseJSON,
  ): Promise<string | null> => {
    const stored = await ctx.challenges.consumeJson<StoredWebAuthnChallenge>(passkeyKey(open.key));
    if (!stored) return expired(reply);
    const passkey = open.check.credentialIds.includes(answer.id)
      ? await ctx.repo.lookupPasskeyByCredentialId(answer.id)
      : null;
    const result =
      passkey?.accountId === session.accountId
        ? await checkPasskeyAnswer(ctx, request, {
            answer,
            challenge: stored.challenge,
            passkey,
            requireUserVerification: true,
          })
        : null;
    if (passkey && result?.ok) return passkey.credentialId;
    return fail(
      reply,
      400,
      'STEP_UP_FAILED',
      'That passkey could not be checked. Try again or choose another way.',
    );
  };

  const verifyCode = async (
    reply: FastifyReply,
    session: StepUpSession,
    key: string,
    method: 'totp' | 'recovery_code' | 'email',
    code: string,
  ): Promise<boolean> => {
    const tries = await ctx.challenges.incrementWithTtl(triesKey(key), STEP_UP_CHECK_TTL_SECONDS);
    if (tries > MAX_VERIFY_ATTEMPTS) {
      await ctx.challenges.delete(key);
      expired(reply);
      return false;
    }
    if (!(await withinCodeGuessLimit(ctx, reply, session.accountId))) return false;

    if (method === 'email') {
      const candidate = codeHash(key, code);
      const stored = await ctx.challenges.getJson<StoredEmailCode>(emailKey(key));
      if (stored && constantTimeEqualHex(stored.codeHash, candidate)) return true;
      fail(reply, 400, 'STEP_UP_FAILED', 'That code is wrong or has expired.');
      return false;
    }
    const result = await verifyAccountTotpOrRecovery(ctx, session.accountId, code, {
      allowTotp: method === 'totp',
      allowRecovery: method === 'recovery_code',
    });
    if (result.ok) return true;
    fail(
      reply,
      400,
      'STEP_UP_FAILED',
      result.reason === 'REPLAYED'
        ? 'That code was already used. Wait for the next one in your authenticator app.'
        : 'That code did not match.',
    );
    return false;
  };

  app.post(
    '/v1/auth/step-up',
    { config: { rateLimit: { max: 40, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const parsed = openBodySchema.safeParse(request.body);
      if (!parsed.success || purposeRule(parsed.data.purpose).openedBy !== 'client') {
        fail(reply, 400, 'INVALID_REQUEST', 'Say what the check is for.');
        return;
      }
      const allowed = await withinAccountLimit(ctx, reply, session.accountId, {
        name: 'step_up_open',
        max: 40,
        windowSeconds: 15 * 60,
      });
      if (!allowed) return;
      const opened = await openStepUp(ctx, session, parsed.data.purpose);
      if (!opened) {
        fail(reply, 404, 'ACCOUNT_NOT_FOUND', 'Account not found.');
        return;
      }
      return reply.code(200).send(opened);
    },
  );

  app.post(
    '/v1/auth/step-up/passkey/options',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const parsed = checkBodySchema.safeParse(request.body);
      if (!parsed.success) {
        expired(reply);
        return;
      }
      const open = await loadCheck(reply, session, parsed.data.checkId, 'passkey');
      if (!open) return;
      const allowed = await withinAccountLimit(ctx, reply, session.accountId, {
        name: 'step_up_passkey',
        max: 20,
        windowSeconds: 15 * 60,
      });
      if (!allowed) return;

      const passkeys = await ctx.repo.listPasskeys(session.accountId);
      const options = await generateAuthenticationOptions({
        rpID: getRpConfig(ctx.config.webOrigin).rpID,
        userVerification: 'required',
        allowCredentials: describePasskeys(
          passkeys.filter((pk) => open.check.credentialIds.includes(pk.credentialId)),
        ),
      });
      const stored: StoredWebAuthnChallenge = { challenge: options.challenge };
      await ctx.challenges.setJson(passkeyKey(open.key), stored, WEBAUTHN_CHALLENGE_TTL_SECONDS);
      return reply.code(200).send({ options });
    },
  );

  app.post(
    '/v1/auth/step-up/email/start',
    { config: { rateLimit: { max: 15, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const parsed = checkBodySchema.safeParse(request.body);
      if (!parsed.success) {
        expired(reply);
        return;
      }
      const open = await loadCheck(reply, session, parsed.data.checkId, 'email');
      if (!open) return;
      // Not shared with the public sign-in limit, or anyone who knows the address could use it up.
      const allowed = await withinAccountLimit(ctx, reply, session.accountId, {
        name: 'step_up_email',
        max: 5,
        windowSeconds: 60 * 60,
      });
      if (!allowed) return;
      const account = await ctx.repo.getAccount(session.accountId);
      if (!account) {
        fail(reply, 404, 'ACCOUNT_NOT_FOUND', 'Account not found.');
        return;
      }

      const code = generateOtp6();
      const stored: StoredEmailCode = { codeHash: codeHash(open.key, code) };
      await ctx.challenges.setJson(emailKey(open.key), stored, STEP_UP_CHECK_TTL_SECONDS);
      try {
        await ctx.mailer.sendIdentityCheck({
          to: account.email,
          code: formatCode6(code),
          action: purposeRule(open.check.purpose).action,
          expiresMinutes: Math.round(STEP_UP_CHECK_TTL_SECONDS / 60),
        });
      } catch {
        // Mail servers repeat the address in their errors, so the error stays out of the log.
        request.log.warn({ event: 'step_up.email' }, 'Identity check email could not be sent');
        await ctx.challenges.delete(emailKey(open.key));
        fail(
          reply,
          503,
          'STEP_UP_EMAIL_FAILED',
          'The email could not be sent. Try again in a few minutes.',
        );
        return;
      }
      return reply.code(202).send({ sent: true, expiresInSeconds: STEP_UP_CHECK_TTL_SECONDS });
    },
  );

  app.post(
    '/v1/auth/step-up/verify',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const session = await authenticateSession(ctx, request, reply);
      if (!session) return;
      const parsed = verifyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        fail(reply, 400, 'INVALID_REQUEST', 'Enter the code or use your passkey.');
        return;
      }
      const body = parsed.data;
      const open = await loadCheck(reply, session, body.checkId, body.method);
      if (!open) return;

      let credentialId: string | null = null;
      if (body.method === 'passkey') {
        const answer = body.response as unknown as AuthenticationResponseJSON;
        credentialId = await verifyPasskey(request, reply, session, open, answer);
        if (credentialId === null) return;
      } else if (!(await verifyCode(reply, session, open.key, body.method, body.code))) {
        return;
      }

      // Taking the check away is what makes it count once, also for answers that arrive together.
      const taken = await ctx.challenges.consumeJson<StepUpCheck>(open.key);
      if (!taken) {
        expired(reply);
        return;
      }
      await ctx.challenges.delete(emailKey(open.key));
      const proof = await issueProof(ctx, session, taken.purpose, {
        method: body.method,
        credentialId,
      });
      return reply.code(200).send({ proof, expiresInSeconds: STEP_UP_PROOF_TTL_SECONDS });
    },
  );
}

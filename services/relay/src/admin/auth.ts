import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hashClientIp, isSecureCookie } from '../auth/sessions.js';
import type { RelayConfig } from '../config.js';
import { hmacDigest } from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import type { AdminRepository } from '../db/admin-repository.js';
import type { MessengerHooks } from '../messenger/service.js';
import type { ChallengeStore } from '../redis/stores.js';
import type { TelemetryHub } from './telemetry.js';

export const ADMIN_SESSION_COOKIE = 'df_admin_session';
export const ADMIN_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours
const MAX_FAILED_LOGIN_ATTEMPTS = 5;
const LOCKOUT_WINDOW_SECONDS = 15 * 60; // 15 minutes

export interface AdminContext {
  readonly config: RelayConfig;
  readonly adminRepo: AdminRepository;
  readonly challenges: ChallengeStore;
  readonly telemetry: TelemetryHub;
  readonly messenger?: MessengerHooks;
}

export interface AuthenticatedAdmin {
  readonly sessionId: string;
  readonly username: string;
}

export function hashAdminPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyAdminPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  if (!salt || !expectedHex || !Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) {
    return false;
  }
  try {
    const derived = scryptSync(password, salt, 64, { N: n, r, p });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) {
    // Perform dummy comparison of equal length to avoid early-return timing leak
    timingSafeEqual(bufA, bufA);
    return false;
  }
  return timingSafeEqual(bufA, bufB);
}

function setAdminSessionCookie(reply: FastifyReply, config: RelayConfig, rawToken: string): void {
  reply.setCookie(ADMIN_SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/v1/admin',
    secure: isSecureCookie(config),
    maxAge: ADMIN_SESSION_TTL_SECONDS,
  });
}

function clearAdminSessionCookie(reply: FastifyReply, config: RelayConfig): void {
  reply.clearCookie(ADMIN_SESSION_COOKIE, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/v1/admin',
    secure: isSecureCookie(config),
  });
}

function extractAdminToken(request: FastifyRequest): string | null {
  const fromCookie = request.cookies[ADMIN_SESSION_COOKIE];
  if (fromCookie && fromCookie.length >= 20) return fromCookie;
  const fromHeader = request.headers['x-admin-session'];
  if (typeof fromHeader === 'string' && fromHeader.trim().length >= 20) {
    return fromHeader.trim();
  }
  return null;
}

export async function authenticateAdmin(
  ctx: AdminContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthenticatedAdmin | null> {
  const rawToken = extractAdminToken(request);
  if (!rawToken) {
    reply.code(401).send({
      error: { code: 'ADMIN_UNAUTHORIZED', message: 'Administrator authentication required.' },
    });
    return null;
  }

  const tokenHash = hmacDigest(ctx.config.tokenHmacKey, `admin-sess:${rawToken}`);
  const session = await ctx.adminRepo.getAdminSessionByTokenHash(tokenHash);
  if (!session || session.revokedAt !== null || Date.parse(session.expiresAt) <= Date.now()) {
    clearAdminSessionCookie(reply, ctx.config);
    reply.code(401).send({
      error: {
        code: 'ADMIN_SESSION_EXPIRED',
        message: 'Administrator session is invalid or expired. Please sign in again.',
      },
    });
    return null;
  }

  void ctx.adminRepo.touchAdminSession(session.id).catch(() => {});
  return { sessionId: session.id, username: session.username };
}

async function verifySuperuserCredentials(
  ctx: AdminContext,
  username: string,
  password: string,
): Promise<boolean> {
  const expectedUsername = ctx.config.adminUsername;
  const usernameOk = constantTimeStringEqual(username, expectedUsername);
  const stored = await ctx.adminRepo.getAdminCredential(expectedUsername);
  const passwordOk = stored
    ? verifyAdminPassword(password, stored.passwordHash)
    : constantTimeStringEqual(password, ctx.config.adminPassword);
  return usernameOk && passwordOk;
}

const loginBodySchema = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
});

const changePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(8).max(256),
});

export function registerAdminAuthRoutes(app: FastifyInstance, ctx: AdminContext): void {
  app.post(
    '/v1/admin/auth/login',
    { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const ipHash = hashClientIp(ctx.config, request.ip) ?? 'unknown';
      const lockoutKey = `admin_fail:${ipHash}`;
      const failedCount = (await ctx.challenges.getJson<{ count: number }>(lockoutKey))?.count ?? 0;
      if (failedCount >= MAX_FAILED_LOGIN_ATTEMPTS) {
        return reply.code(429).send({
          error: {
            code: 'ADMIN_LOCKED_OUT',
            message: 'Too many failed administrator login attempts. Try again in 15 minutes.',
            retryAfterSeconds: LOCKOUT_WINDOW_SECONDS,
          },
        });
      }

      const parsed = loginBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Username and password are required.',
          },
        });
      }

      const ok = await verifySuperuserCredentials(ctx, parsed.data.username, parsed.data.password);
      if (!ok) {
        const nextCount = failedCount + 1;
        await ctx.challenges.setJson(lockoutKey, { count: nextCount }, LOCKOUT_WINDOW_SECONDS);
        const auditId = newUlid();
        await ctx.adminRepo.appendAdminAudit({
          id: auditId,
          adminUsername: parsed.data.username.slice(0, 64),
          sessionId: null,
          action: 'admin.login_failed',
          targetType: 'admin_auth',
          targetId: null,
          details: { attempts: nextCount, lockedOut: nextCount >= MAX_FAILED_LOGIN_ATTEMPTS },
          ipHash,
        });
        ctx.telemetry.emitLiveEvent({
          id: auditId,
          kind: 'admin',
          level: 'warn',
          timestamp: new Date().toISOString(),
          summary: `Failed admin login attempt (${nextCount}/${MAX_FAILED_LOGIN_ATTEMPTS})`,
          metadata: { action: 'admin.login_failed', attempts: nextCount },
        });
        return reply.code(401).send({
          error: {
            code: 'INVALID_CREDENTIALS',
            message:
              nextCount >= MAX_FAILED_LOGIN_ATTEMPTS
                ? 'Invalid credentials. Login temporarily locked for 15 minutes.'
                : `Invalid administrator credentials (${MAX_FAILED_LOGIN_ATTEMPTS - nextCount} attempts remaining).`,
          },
        });
      }

      await ctx.challenges.delete(lockoutKey);

      const sessionId = newUlid();
      const rawToken = generateOpaqueToken(32);
      const tokenHash = hmacDigest(ctx.config.tokenHmacKey, `admin-sess:${rawToken}`);
      const expiresAt = new Date(Date.now() + ADMIN_SESSION_TTL_SECONDS * 1000);
      const userAgent = String(request.headers['user-agent'] ?? '').slice(0, 240);

      const session = await ctx.adminRepo.createAdminSession({
        id: sessionId,
        username: ctx.config.adminUsername,
        tokenHash,
        ipHash,
        userAgent,
        expiresAt,
      });

      setAdminSessionCookie(reply, ctx.config, rawToken);

      const auditId = newUlid();
      await ctx.adminRepo.appendAdminAudit({
        id: auditId,
        adminUsername: ctx.config.adminUsername,
        sessionId: session.id,
        action: 'admin.login',
        targetType: 'admin_session',
        targetId: session.id,
        details: { userAgent },
        ipHash,
      });
      ctx.telemetry.emitLiveEvent({
        id: auditId,
        kind: 'admin',
        level: 'info',
        timestamp: new Date().toISOString(),
        summary: `Superuser "${ctx.config.adminUsername}" signed in`,
        metadata: { action: 'admin.login', sessionId: session.id },
      });

      return reply.code(200).send({
        authenticated: true,
        admin: {
          username: ctx.config.adminUsername,
          role: 'superuser',
          sessionId: session.id,
          expiresAt: session.expiresAt,
        },
      });
    },
  );

  app.post(
    '/v1/admin/auth/logout',
    { config: { rateLimit: { max: 30, timeWindow: '15 minutes' } } },
    async (request, reply) => {
      const rawToken = extractAdminToken(request);
      if (rawToken) {
        const tokenHash = hmacDigest(ctx.config.tokenHmacKey, `admin-sess:${rawToken}`);
        const session = await ctx.adminRepo.getAdminSessionByTokenHash(tokenHash);
        if (session) {
          await ctx.adminRepo.revokeAdminSession(session.id);
          await ctx.adminRepo.appendAdminAudit({
            id: newUlid(),
            adminUsername: session.username,
            sessionId: session.id,
            action: 'admin.logout',
            targetType: 'admin_session',
            targetId: session.id,
            details: {},
            ipHash: hashClientIp(ctx.config, request.ip),
          });
        }
      }
      clearAdminSessionCookie(reply, ctx.config);
      return reply.code(200).send({ ok: true });
    },
  );

  app.get(
    '/v1/admin/auth/me',
    { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const rawToken = extractAdminToken(request);
      if (!rawToken) {
        return reply.code(200).send({ authenticated: false, admin: null });
      }
      const tokenHash = hmacDigest(ctx.config.tokenHmacKey, `admin-sess:${rawToken}`);
      const session = await ctx.adminRepo.getAdminSessionByTokenHash(tokenHash);
      if (!session || session.revokedAt !== null || Date.parse(session.expiresAt) <= Date.now()) {
        clearAdminSessionCookie(reply, ctx.config);
        return reply.code(200).send({ authenticated: false, admin: null });
      }
      void ctx.adminRepo.touchAdminSession(session.id).catch(() => {});
      const cred = await ctx.adminRepo.getAdminCredential(session.username);
      return reply.code(200).send({
        authenticated: true,
        admin: {
          username: session.username,
          role: 'superuser',
          sessionId: session.id,
          usingCustomPassword: cred !== null,
          passwordUpdatedAt: cred?.updatedAt ?? null,
        },
      });
    },
  );

  app.post(
    '/v1/admin/auth/password',
    { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(ctx, request, reply);
      if (!principal) return;

      const parsed = changePasswordBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_PASSWORD',
            message: 'New password must be at least 8 characters long.',
          },
        });
      }

      const valid = await verifySuperuserCredentials(
        ctx,
        principal.username,
        parsed.data.currentPassword,
      );
      if (!valid) {
        return reply.code(401).send({
          error: {
            code: 'CURRENT_PASSWORD_INCORRECT',
            message: 'Current administrator password is incorrect.',
          },
        });
      }

      const nextHash = hashAdminPassword(parsed.data.newPassword);
      await ctx.adminRepo.upsertAdminCredential(principal.username, nextHash);

      const auditId = newUlid();
      await ctx.adminRepo.appendAdminAudit({
        id: auditId,
        adminUsername: principal.username,
        sessionId: principal.sessionId,
        action: 'admin.password_changed',
        targetType: 'admin_credentials',
        targetId: principal.username,
        details: {},
        ipHash: hashClientIp(ctx.config, request.ip),
      });
      ctx.telemetry.emitLiveEvent({
        id: auditId,
        kind: 'admin',
        level: 'warn',
        timestamp: new Date().toISOString(),
        summary: 'Superuser password rotated',
        metadata: { action: 'admin.password_changed' },
      });

      return reply.code(200).send({ ok: true, updatedAt: new Date().toISOString() });
    },
  );

  app.get(
    '/v1/admin/auth/sessions',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(ctx, request, reply);
      if (!principal) return;
      const sessions = await ctx.adminRepo.listAdminSessions(principal.username);
      return reply.code(200).send({
        sessions: sessions.map((s) => ({
          id: s.id,
          username: s.username,
          ipHash: s.ipHash,
          userAgent: s.userAgent,
          createdAt: s.createdAt,
          lastSeenAt: s.lastSeenAt,
          expiresAt: s.expiresAt,
          isCurrent: s.id === principal.sessionId,
        })),
      });
    },
  );

  app.delete<{ Params: { sessionId: string } }>(
    '/v1/admin/auth/sessions/:sessionId',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateAdmin(ctx, request, reply);
      if (!principal) return;
      const revoked = await ctx.adminRepo.revokeAdminSession(request.params.sessionId);
      if (!revoked) {
        return reply.code(404).send({
          error: {
            code: 'SESSION_NOT_FOUND',
            message: 'Admin session not found or already revoked.',
          },
        });
      }
      await ctx.adminRepo.appendAdminAudit({
        id: newUlid(),
        adminUsername: principal.username,
        sessionId: principal.sessionId,
        action: 'admin.session_revoked',
        targetType: 'admin_session',
        targetId: request.params.sessionId,
        details: { self: request.params.sessionId === principal.sessionId },
        ipHash: hashClientIp(ctx.config, request.ip),
      });
      if (request.params.sessionId === principal.sessionId) {
        clearAdminSessionCookie(reply, ctx.config);
      }
      return reply.code(200).send({ ok: true });
    },
  );
}

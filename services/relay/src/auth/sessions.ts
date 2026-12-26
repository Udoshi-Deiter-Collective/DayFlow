import type { FastifyReply, FastifyRequest } from 'fastify';
import type { TelemetryHub } from '../admin/telemetry.js';
import type { RelayConfig } from '../config.js';
import { constantTimeEqualHex, generateDek, hmacDigest, wrapDek } from '../crypto/envelope.js';
import {
  type DeviceApprovalStatus,
  formatCode6,
  generateOpaqueToken,
  generateOtp6,
  REFRESH_TOKEN_TTL_SECONDS,
  signAccessToken,
  verifyAccessToken,
} from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import type { AdminRepository } from '../db/admin-repository.js';
import type {
  AccountRecord,
  DevicePlatform,
  DeviceRecord,
  RelayRepository,
} from '../db/repository.js';
import type { Mailer } from '../mail/mailer.js';
import type { MessengerHooks } from '../messenger/service.js';
import type { ChallengeStore } from '../redis/stores.js';

export const REFRESH_COOKIE_NAME = 'df_refresh';
export const OAUTH_STATE_COOKIE_NAME = 'df_oauth_state';
export const DEVICE_ENROLL_TTL_SECONDS = 10 * 60; // 10 minutes
export const MAX_VERIFY_ATTEMPTS = 5;
const TRUSTED_DEVICE_TTL_SECONDS = 90 * 24 * 60 * 60;

export interface AuthContext {
  readonly config: RelayConfig;
  readonly repo: RelayRepository;
  readonly challenges: ChallengeStore;
  readonly mailer: Mailer;
  readonly adminRepo?: AdminRepository;
  readonly telemetry?: TelemetryHub;
  /** The messenger's part of a data export. Present also while the messenger is off. */
  readonly messengerExport?: (accountId: string) => Promise<object | null>;
  readonly messenger?: MessengerHooks;
}

export interface AuthenticatedPrincipal {
  readonly accountId: string;
  readonly deviceId: string;
  /** The refresh family of this sign-in, or null for a token from before the claim existed. */
  readonly familyId: string | null;
  readonly approvalStatus: DeviceApprovalStatus;
  readonly jti: string;
}

export interface PublicAccountView {
  readonly id: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly displayName: string;
  readonly role: 'admin' | 'member';
  readonly e2eeEnabled: boolean;
  readonly deletionRequestedAt: string | null;
  readonly deletionScheduledFor: string | null;
  readonly createdAt: string;
}

export interface PublicDeviceView {
  readonly id: string;
  readonly label: string;
  readonly platform: DevicePlatform;
  readonly approvalStatus: DeviceApprovalStatus;
  readonly approvedAt: string | null;
  readonly lastSeenAt: string;
  readonly createdAt: string;
}

export function toPublicAccount(account: AccountRecord, config: RelayConfig): PublicAccountView {
  return {
    id: account.id,
    email: account.email,
    emailVerified: account.emailVerifiedAt !== null,
    displayName: account.displayName,
    role:
      account.emailVerifiedAt !== null && account.email === config.testAdminEmail
        ? 'admin'
        : 'member',
    e2eeEnabled: account.e2eeEnabled,
    deletionRequestedAt: account.deletionRequestedAt,
    deletionScheduledFor: account.deletionScheduledFor,
    createdAt: account.createdAt,
  };
}

export function toPublicDevice(device: DeviceRecord): PublicDeviceView {
  return {
    id: device.id,
    label: device.label,
    platform: device.platform,
    approvalStatus: device.approvalStatus,
    approvedAt: device.approvedAt,
    lastSeenAt: device.lastSeenAt,
    createdAt: device.createdAt,
  };
}

export function isSecureCookie(config: RelayConfig): boolean {
  return config.publicUrl.startsWith('https://');
}

export function setRefreshCookie(reply: FastifyReply, config: RelayConfig, rawToken: string): void {
  reply.setCookie(REFRESH_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/v1/auth',
    secure: isSecureCookie(config),
    maxAge: REFRESH_TOKEN_TTL_SECONDS,
  });
}

export function clearRefreshCookie(reply: FastifyReply, config: RelayConfig): void {
  reply.clearCookie(REFRESH_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/v1/auth',
    secure: isSecureCookie(config),
  });
}

/** Daily-rotated keyed HMAC of client IP so raw IPs are never stored in audit_events. */
export function hashClientIp(config: RelayConfig, ip: string | undefined): string | null {
  if (!ip) return null;
  const day = new Date().toISOString().slice(0, 10);
  return hmacDigest(config.tokenHmacKey, `ip:${day}:${ip}`);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function inferDisplayName(email: string, preferred?: string | null): string {
  const trimmed = preferred?.trim();
  if (trimmed && trimmed.length >= 1) {
    return trimmed.slice(0, 40);
  }
  const local = email.split('@')[0] ?? '';
  const cleaned = local
    .replace(/[._+-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  return (cleaned || 'Member').slice(0, 40);
}

export function initialDisplayName(config: RelayConfig, email: string, preferred?: string | null) {
  return email === config.testAdminEmail
    ? config.testAdminName
    : inferDisplayName(email, preferred);
}

export function deriveDeviceLabel(explicit?: string | null, userAgent?: string): string {
  const trimmed = explicit?.trim();
  if (trimmed && trimmed.length >= 1) {
    return trimmed.slice(0, 80);
  }
  const ua = userAgent ?? '';
  let browser = 'Web browser';
  if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else if (/Chrome\//i.test(ua) && !/Chromium/i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

  let os = '';
  if (/Mac OS X|Macintosh/i.test(ua)) os = 'macOS';
  else if (/iPhone|iPad/i.test(ua)) os = 'iOS';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/Windows/i.test(ua)) os = 'Windows';
  else if (/Linux/i.test(ua)) os = 'Linux';

  return os ? `${browser} on ${os}` : browser;
}

export function detectDevicePlatform(
  explicit?: DevicePlatform,
  userAgent?: string,
): DevicePlatform {
  if (explicit) return explicit;
  const ua = userAgent ?? '';
  if (/iPhone|iPad/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'web';
}

export async function upsertAccountForVerifiedEmail(
  ctx: AuthContext,
  email: string,
  preferredDisplayName?: string | null,
): Promise<{ readonly account: AccountRecord; readonly isNew: boolean }> {
  const normalized = normalizeEmail(email);
  const existing = await ctx.repo.lookupAccountByEmail(normalized);
  if (existing) {
    if (!existing.emailVerifiedAt) {
      await ctx.repo.markEmailVerified(existing.accountId);
    }
    const account = await ctx.repo.getAccount(existing.accountId);
    if (!account) {
      throw new Error('Account lookup returned id that could not be loaded');
    }
    return { account, isNew: false };
  }

  const accountId = newUlid();
  const dek = generateDek();
  const wrappedDek = wrapDek(ctx.config.masterKey, dek, accountId);
  const account = await ctx.repo.createAccount({
    id: accountId,
    email: normalized,
    displayName: initialDisplayName(ctx.config, normalized, preferredDisplayName),
    emailVerifiedAt: new Date().toISOString(),
    wrappedDek,
  });
  return { account, isNew: true };
}

export interface DeviceEnrollChallenge {
  readonly codeHash: string;
  readonly displayCode: string;
  readonly attempts: number;
}

export function deviceEnrollKey(accountId: string, deviceId: string): string {
  return `device_enroll:${accountId}:${deviceId}`;
}

function trustedDeviceCookieName(accountId: string): string {
  return `df_device_${accountId}`;
}

function trustedDeviceDigest(
  config: RelayConfig,
  accountId: string,
  deviceId: string,
  expires: string,
) {
  return hmacDigest(config.tokenHmacKey, `trusted-device:${accountId}:${deviceId}:${expires}`);
}

function rememberApprovedDevice(
  reply: FastifyReply,
  config: RelayConfig,
  accountId: string,
  device: DeviceRecord,
): void {
  if (device.approvalStatus !== 'approved') return;
  const expires = String(Math.floor(Date.now() / 1000) + TRUSTED_DEVICE_TTL_SECONDS);
  const digest = trustedDeviceDigest(config, accountId, device.id, expires);
  reply.setCookie(trustedDeviceCookieName(accountId), `${device.id}.${expires}.${digest}`, {
    httpOnly: true,
    sameSite: 'lax',
    path: '/v1/auth',
    secure: isSecureCookie(config),
    maxAge: TRUSTED_DEVICE_TTL_SECONDS,
  });
}

/**
 * DF-141 second-device enrollment gate:
 *  - First device on an account is approved immediately.
 *  - Every subsequent device starts as 'pending' and requires a 6-digit approval code
 *    confirmed on an already-approved device (or two-factor last-device recovery).
 */
export async function enrollDeviceForLogin(
  ctx: AuthContext,
  request: FastifyRequest,
  input: {
    readonly account: AccountRecord;
    readonly deviceLabel: string;
    readonly platform: DevicePlatform;
    readonly ipHash: string | null;
  },
): Promise<{ readonly device: DeviceRecord; readonly verificationCode: string | null }> {
  const accountId = input.account.id;
  const remembered = request.cookies[trustedDeviceCookieName(accountId)];
  const match = remembered?.match(/^([0-9A-Z]{26})\.(\d{10,12})\.([0-9a-f]{64})$/);
  const [, rememberedId, expires, digest] = match ?? [];
  if (
    rememberedId &&
    expires &&
    digest &&
    Number(expires) > Date.now() / 1000 &&
    constantTimeEqualHex(digest, trustedDeviceDigest(ctx.config, accountId, rememberedId, expires))
  ) {
    const device = await ctx.repo.getDevice(accountId, rememberedId);
    if (device?.approvalStatus === 'approved') {
      await ctx.repo.touchDevice(accountId, device.id);
      return { device, verificationCode: null };
    }
  }
  const approvedCount = await ctx.repo.countApprovedDevices(input.account.id);
  const deviceId = newUlid();

  if (approvedCount === 0) {
    const device = await ctx.repo.createDevice(input.account.id, {
      id: deviceId,
      label: input.deviceLabel,
      platform: input.platform,
      approvalStatus: 'approved',
      approvedAt: new Date().toISOString(),
    });
    return { device, verificationCode: null };
  }

  const device = await ctx.repo.createDevice(input.account.id, {
    id: deviceId,
    label: input.deviceLabel,
    platform: input.platform,
    approvalStatus: 'pending',
    approvedAt: null,
  });

  const rawCode = generateOtp6();
  const formattedCode = formatCode6(rawCode);
  const challenge: DeviceEnrollChallenge = {
    codeHash: hmacDigest(ctx.config.tokenHmacKey, rawCode),
    displayCode: formattedCode,
    attempts: 0,
  };
  await ctx.challenges.setJson(
    deviceEnrollKey(input.account.id, device.id),
    challenge,
    DEVICE_ENROLL_TTL_SECONDS,
  );

  await ctx.repo.appendAuditEvent(input.account.id, {
    id: newUlid(),
    deviceId: device.id,
    eventType: 'device.pending_approval',
    ipHash: input.ipHash,
    metadata: { label: device.label, platform: device.platform },
  });

  await ctx.mailer.sendSecurityAlert({
    to: input.account.email,
    subject: `New device requesting access (${device.label})`,
    summary: `A new device ("${device.label}") signed in to your DayFlow account and is waiting for your approval. Open Account & Devices on an already-approved device to confirm the 6-digit code shown on the new screen, or revoke it if this wasn't you.`,
  });

  return { device, verificationCode: formattedCode };
}

/** A sign-in that just happened. `credentialId` is set only for a passkey. */
export interface SignInProof {
  readonly method: 'passkey' | 'email' | 'oauth';
  readonly credentialId: string | null;
}

export const RECENT_SIGN_IN_TTL_SECONDS = 10 * 60;

/** Written only by a complete sign-in. A token refresh keeps the family but never writes this. */
export function recentSignInKey(accountId: string, familyId: string): string {
  return `recent_sign_in:${accountId}:${familyId}`;
}

export async function issueSessionForDevice(
  ctx: AuthContext,
  reply: FastifyReply,
  input: {
    readonly accountId: string;
    readonly device: DeviceRecord;
    /** How the person just proved who they are, or null if that was not a complete check. */
    readonly signIn: SignInProof | null;
  },
): Promise<{ readonly accessToken: string; readonly expiresInSeconds: number }> {
  const familyId = newUlid();
  const sessionId = newUlid();
  const rawRefreshToken = generateOpaqueToken(32);
  const tokenHash = hmacDigest(ctx.config.tokenHmacKey, rawRefreshToken);
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);

  await ctx.repo.createRefreshSession(input.accountId, {
    id: sessionId,
    familyId,
    deviceId: input.device.id,
    tokenHash,
    expiresAt,
  });

  if (input.signIn && input.device.approvalStatus === 'approved') {
    await ctx.challenges.setJson(
      recentSignInKey(input.accountId, familyId),
      input.signIn,
      RECENT_SIGN_IN_TTL_SECONDS,
    );
  }

  setRefreshCookie(reply, ctx.config, rawRefreshToken);
  rememberApprovedDevice(reply, ctx.config, input.accountId, input.device);

  const signed = await signAccessToken(ctx.config.jwtPrivateKey, {
    accountId: input.accountId,
    deviceId: input.device.id,
    familyId,
    approvalStatus: input.device.approvalStatus,
  });

  return { accessToken: signed.token, expiresInSeconds: signed.expiresInSeconds };
}

export async function authenticateRequest(
  ctx: AuthContext,
  request: FastifyRequest,
  reply: FastifyReply,
  options: { readonly allowPending: boolean },
): Promise<AuthenticatedPrincipal | null> {
  const authHeader = request.headers.authorization;
  if (!authHeader?.startsWith('Bearer ')) {
    reply.code(401).send({
      error: { code: 'UNAUTHORIZED', message: 'Missing or malformed Authorization header.' },
    });
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  const claims = await verifyAccessToken(ctx.config.jwtPrivateKey, token);
  if (!claims) {
    reply.code(401).send({
      error: { code: 'INVALID_TOKEN', message: 'Access token is invalid or expired.' },
    });
    return null;
  }

  // Enforce immediate T-6 remote revocation & live DF-141 approval status on every call.
  const [device, account] = await Promise.all([
    ctx.repo.getDevice(claims.accountId, claims.deviceId),
    ctx.repo.getAccount(claims.accountId),
  ]);
  if (!device || device.approvalStatus === 'revoked') {
    reply.code(401).send({
      error: { code: 'DEVICE_REVOKED', message: 'This device session has been revoked.' },
    });
    return null;
  }

  if (account?.suspendedAt) {
    reply.code(403).send({
      error: {
        code: 'ACCOUNT_SUSPENDED',
        message: account.suspendedReason || 'This account has been suspended by an administrator.',
      },
    });
    return null;
  }

  if (!options.allowPending && device.approvalStatus !== 'approved') {
    reply.code(403).send({
      error: {
        code: 'DEVICE_PENDING_APPROVAL',
        message:
          'Approve this device from an already-approved device before accessing account data.',
      },
    });
    return null;
  }

  request._dfAccountId = claims.accountId;
  request._dfDeviceId = claims.deviceId;

  return {
    accountId: claims.accountId,
    deviceId: claims.deviceId,
    familyId: claims.familyId,
    approvalStatus: device.approvalStatus,
    jti: claims.jti,
  };
}

export async function rotateRefreshSession(
  ctx: AuthContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const rawToken = request.cookies[REFRESH_COOKIE_NAME];
  if (!rawToken || rawToken.length < 16) {
    clearRefreshCookie(reply, ctx.config);
    reply.code(401).send({
      error: { code: 'MISSING_REFRESH_TOKEN', message: 'No active session cookie was provided.' },
    });
    return;
  }

  const tokenHash = hmacDigest(ctx.config.tokenHmacKey, rawToken);
  const existing = await ctx.repo.lookupRefreshSessionByHash(tokenHash);
  if (!existing) {
    clearRefreshCookie(reply, ctx.config);
    reply.code(401).send({
      error: { code: 'INVALID_REFRESH_TOKEN', message: 'Session is invalid or has expired.' },
    });
    return;
  }

  const handleReuse = async (): Promise<void> => {
    await ctx.repo.revokeRefreshFamily(existing.accountId, existing.familyId, true);
    await ctx.messenger?.endSessions(existing.accountId, existing.deviceId);
    await ctx.repo.appendAuditEvent(existing.accountId, {
      id: newUlid(),
      deviceId: existing.deviceId,
      eventType: 'session.reuse_detected',
      ipHash: hashClientIp(ctx.config, request.ip),
      metadata: { familyId: existing.familyId },
    });
    const account = await ctx.repo.getAccount(existing.accountId);
    if (account) {
      await ctx.mailer.sendSecurityAlert({
        to: account.email,
        subject: 'Suspicious session reuse detected — sessions signed out',
        summary:
          'A previously rotated DayFlow session token was replayed. To protect your account, all sessions in that login family were immediately signed out.',
      });
    }
    clearRefreshCookie(reply, ctx.config);
    reply.code(401).send({
      error: {
        code: 'SESSION_REUSE_DETECTED',
        message: 'Session token reuse detected. All sessions in this family were revoked.',
      },
    });
  };

  if (existing.rotatedAt !== null) {
    await handleReuse();
    return;
  }

  const refuseEnded = async (): Promise<void> => {
    // Only a certain end lets a browser delete its messages, so the messenger needs to be told (D-33).
    const device = ctx.messenger
      ? await ctx.repo.getDevice(existing.accountId, existing.deviceId)
      : null;
    clearRefreshCookie(reply, ctx.config);
    if (device?.approvalStatus === 'revoked') {
      reply.code(401).send({
        error: { code: 'DEVICE_REVOKED', message: 'This device has been revoked.' },
      });
      return;
    }
    reply.code(401).send({
      error: { code: 'SESSION_EXPIRED', message: 'Session has been revoked or expired.' },
    });
  };

  if (existing.revokedAt !== null || new Date(existing.expiresAt).getTime() <= Date.now()) {
    await refuseEnded();
    return;
  }

  const [device, accountCheck] = await Promise.all([
    ctx.repo.getDevice(existing.accountId, existing.deviceId),
    ctx.repo.getAccount(existing.accountId),
  ]);
  if (accountCheck?.suspendedAt) {
    clearRefreshCookie(reply, ctx.config);
    reply.code(403).send({
      error: {
        code: 'ACCOUNT_SUSPENDED',
        message:
          accountCheck.suspendedReason || 'This account has been suspended by an administrator.',
      },
    });
    return;
  }
  if (!device || device.approvalStatus === 'revoked') {
    clearRefreshCookie(reply, ctx.config);
    reply.code(401).send({
      error: { code: 'DEVICE_REVOKED', message: 'This device has been revoked.' },
    });
    return;
  }

  const newSessionId = newUlid();
  const newRawToken = generateOpaqueToken(32);
  const newTokenHash = hmacDigest(ctx.config.tokenHmacKey, newRawToken);
  const newExpiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000);

  const rotated = await ctx.repo.rotateRefreshSession(existing.accountId, {
    oldSessionId: existing.id,
    newSessionId,
    familyId: existing.familyId,
    deviceId: existing.deviceId,
    newTokenHash,
    newExpiresAt,
  });

  if (!rotated) {
    // A sign-out may have ended the session in the meantime. That is not a stolen token, so it must
    // not send the member a security alert.
    const current = await ctx.repo.lookupRefreshSessionByHash(tokenHash);
    if (current && current.rotatedAt === null) {
      await refuseEnded();
      return;
    }
    // Concurrent replay lost the atomic rotation check — revoke the whole family.
    await handleReuse();
    return;
  }

  await ctx.repo.touchDevice(existing.accountId, existing.deviceId);
  setRefreshCookie(reply, ctx.config, newRawToken);
  rememberApprovedDevice(reply, ctx.config, existing.accountId, device);

  const signed = await signAccessToken(ctx.config.jwtPrivateKey, {
    accountId: existing.accountId,
    deviceId: device.id,
    familyId: existing.familyId,
    approvalStatus: device.approvalStatus,
  });

  const account = await ctx.repo.getAccount(existing.accountId);
  // After the rotation, and never part of it: the warnings cannot fail a sign-in (T-03-53). With
  // the messenger off there is no hook, and the answer is as it always was.
  const warnings =
    device.approvalStatus === 'approved' && ctx.messenger?.warnings
      ? await ctx.messenger.warnings(existing.accountId, device.id)
      : {};
  reply.code(200).send({
    accessToken: signed.token,
    expiresInSeconds: signed.expiresInSeconds,
    account: account ? toPublicAccount(account, ctx.config) : null,
    device: toPublicDevice(device),
    deviceStatus: device.approvalStatus === 'approved' ? 'approved' : 'pending_approval',
    ...warnings,
  });
}

export async function logoutCurrentSession(
  ctx: AuthContext,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const rawToken = request.cookies[REFRESH_COOKIE_NAME];
  if (rawToken && rawToken.length >= 16) {
    const tokenHash = hmacDigest(ctx.config.tokenHmacKey, rawToken);
    const existing = await ctx.repo.lookupRefreshSessionByHash(tokenHash);
    if (existing) {
      await ctx.repo.revokeRefreshFamily(existing.accountId, existing.familyId, false);
      await ctx.messenger?.endSessions(existing.accountId, existing.deviceId);
      await ctx.repo.appendAuditEvent(existing.accountId, {
        id: newUlid(),
        deviceId: existing.deviceId,
        eventType: 'session.logout',
        ipHash: hashClientIp(ctx.config, request.ip),
        metadata: {},
      });
    }
  }
  clearRefreshCookie(reply, ctx.config);
  reply.code(200).send({ ok: true });
}

import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { hmacDigest } from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';
import {
  type AuthContext,
  hashClientIp,
  issueSessionForDevice,
  REFRESH_COOKIE_NAME,
} from './sessions.js';

const opaque = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const start = z
  .object({ port: z.coerce.number().int().min(1024).max(65535), challenge: opaque, state: opaque })
  .strict();
const exchange = z.object({ code: opaque, verifier: opaque }).strict();
type Grant = z.infer<typeof start> & { familyId: string; deviceId: string; accountId: string };
async function active(ctx: AuthContext, grant: Pick<Grant, 'accountId' | 'deviceId' | 'familyId'>) {
  const { accountId, deviceId, familyId } = grant;
  const [account, device, live] = await Promise.all([
    ctx.repo.getAccount(accountId),
    ctx.repo.getDevice(accountId, deviceId),
    ctx.repo.isRefreshFamilyActive(accountId, familyId),
  ]);
  return live && account && !account.suspendedAt && device?.approvalStatus === 'approved'
    ? account
    : null;
}
// Inspect the browser cookie without rotating it or passing it to the app.
async function browser(ctx: AuthContext, request: FastifyRequest) {
  const raw = request.cookies[REFRESH_COOKIE_NAME];
  if (!raw) return null;
  const session = await ctx.repo.lookupRefreshSessionByHash(
    hmacDigest(ctx.config.tokenHmacKey, raw),
  );
  if (
    !session ||
    session.rotatedAt ||
    session.revokedAt ||
    Date.parse(session.expiresAt) <= Date.now()
  )
    return null;
  const account = await active(ctx, session);
  if (!account) return null;
  const { familyId, accountId, deviceId } = session;
  return { familyId, accountId, deviceId, email: account.email };
}
export function registerDesktop(app: FastifyInstance, ctx: AuthContext) {
  const options = { config: { rateLimit: { max: 25, timeWindow: '1 minute' } } };
  app.get('/v1/auth/desktop', options, async (request, reply) => {
    const args = start.safeParse(request.query);
    reply
      .header('Referrer-Policy', 'same-origin')
      .header('Cache-Control', 'no-store')
      .header(
        'Content-Security-Policy',
        "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' http://127.0.0.1:*",
      );
    if (!args.success) return reply.code(400).send('Open this page from Messenger.');
    const user = await browser(ctx, request);
    const nonce = generateOpaqueToken();
    if (user) {
      const { accountId, familyId, deviceId } = user;
      await ctx.challenges.setJson(
        'desktop-confirm:' + nonce,
        { ...args.data, accountId, familyId, deviceId },
        180,
      );
    }
    const email = user?.email
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
    return reply
      .type('text/html; charset=utf-8')
      .send(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in to DayFlow Messenger</title>
 <style>body{margin:0;background:radial-gradient(ellipse at top,#182536,#080809 68%);color:#f3f4f6;font:17px/1.45 system-ui;display:grid;min-height:100vh;place-items:center}main{margin:16px;max-width:380px;padding:32px;border:1px solid #303540;background:#111214;border-radius:24px}h1{font-size:23px}button,a{font:inherit;font-weight:600;background:#56b4ff;color:#031326;border:none;border-radius:28px;padding:12px 22px;cursor:pointer;display:inline-block;text-decoration:none}p{color:#a6aab2;overflow-wrap:anywhere}</style>
 <main><h1>DayFlow Messenger</h1>${user ? `<p>Continue as <strong>${email}</strong>?</p><p>This gives the desktop app on this computer access to your DayFlow account. Only continue if you just opened Messenger.</p><form method="post" enctype="text/plain" action="/v1/auth/desktop/approve"><input type="hidden" name="grant" value="${nonce}"><button>Continue to Messenger</button></form>` : `<p>Sign in to DayFlow in this browser and approve it first. Then return to Messenger and try again.</p><a href="/login">Open DayFlow</a>`}</main></html>`);
  });
  app.post('/v1/auth/desktop/approve', options, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const nonce =
      typeof request.body === 'string'
        ? /^grant=([\w-]{43})$/.exec(request.body.trim())?.[1]
        : null;
    if (!nonce || request.headers.origin !== new URL(ctx.config.publicUrl).origin)
      return reply.code(403).send('Start again from Messenger.');
    const user = await browser(ctx, request);
    const grant = await ctx.challenges.consumeJson<Grant>('desktop-confirm:' + nonce);
    if (
      !user ||
      !grant ||
      user.familyId !== grant.familyId ||
      user.deviceId !== grant.deviceId ||
      user.accountId !== grant.accountId
    )
      return reply.code(403).send('Start again from Messenger.');
    const code = generateOpaqueToken();
    await ctx.challenges.setJson('desktop-code:' + code, grant, 60);
    return reply
      .code(303)
      .header(
        'location',
        `http://127.0.0.1:${grant.port}/callback?state=${grant.state}&code=${code}`,
      )
      .send();
  });
  app.post('/v1/auth/desktop/exchange', options, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const args = exchange.safeParse(request.body);
    if (!args.success) return reply.code(400).send();
    const grant = await ctx.challenges.consumeJson<Grant>('desktop-code:' + args.data.code);
    if (
      !grant ||
      createHash('sha256').update(args.data.verifier).digest('base64url') !== grant.challenge ||
      !(await active(ctx, grant))
    )
      return reply
        .code(403)
        .send({ error: { message: 'Sign-in expired. Start again in Messenger.' } });
    const accountId = grant.accountId;
    const device = await ctx.repo.createDevice(accountId, {
      id: newUlid(),
      label: 'DayFlow Messenger',
      platform: 'desktop',
      approvalStatus: 'approved',
      approvedAt: new Date().toISOString(),
    });
    await ctx.repo.appendAuditEvent(accountId, {
      id: newUlid(),
      deviceId: device.id,
      eventType: 'device.approved',
      ipHash: hashClientIp(ctx.config, request.ip),
      metadata: { approvedBy: grant.deviceId, platform: 'desktop' },
    });
    const session = await issueSessionForDevice(ctx, reply, { accountId, device, signIn: null });
    return { ...session, deviceStatus: 'approved' };
  });
}

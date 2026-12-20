import type { FastifyInstance } from 'fastify';
import { type AuthContext, authenticateRequest, isSecureCookie } from '../auth/sessions.js';
import {
  constantTimeEqualHex,
  decryptSecret,
  encryptSecret,
  hmacDigest,
  unwrapDek,
} from '../crypto/envelope.js';
import { generateOpaqueToken } from '../crypto/tokens.js';
import { newUlid } from '../crypto/ulid.js';

export type SlackFetch = typeof fetch;

const SLACK_PROVIDER_KEY = 'slack';
const TOKEN_PURPOSE = 'slack-token';
const STATE_COOKIE = 'df_slack_state';
const STATE_TTL_SECONDS = 10 * 60;

const SLACK_USER_SCOPES = ['channels:read', 'im:read', 'search:read', 'stars:read'];

interface StoredSlackTokens {
  accessToken: string;
  teamId: string | null;
  teamName: string | null;
  userId: string | null;
  userName: string | null;
  scopes: string[];
}

interface StoredSlackState {
  accountId: string;
}

function callbackUri(publicUrl: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/v1/integrations/slack/callback`;
}

async function loadTokens(ctx: AuthContext, accountId: string): Promise<StoredSlackTokens | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, SLACK_PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    return JSON.parse(plain.toString('utf8')) as StoredSlackTokens;
  } catch {
    return null;
  }
}

export function registerSlackRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: SlackFetch = fetch,
): void {
  // 1. Status
  app.get(
    '/v1/integrations/slack/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const configured = Boolean(ctx.config.oauth.slack);
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        return reply.code(200).send({
          configured,
          connected: false,
          teamName: null,
          userName: null,
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const tokens = await loadTokens(ctx, principal.accountId);
      return reply.code(200).send({
        configured,
        connected: Boolean(tokens),
        teamName: tokens?.teamName ?? null,
        userName: tokens?.userName ?? null,
      });
    },
  );

  // 2. Start OAuth v2 flow
  app.post(
    '/v1/integrations/slack/start',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const slackCfg = ctx.config.oauth.slack;
      if (!slackCfg) {
        return reply.code(503).send({
          error: {
            code: 'SLACK_NOT_CONFIGURED',
            message: 'Set SLACK_CLIENT_ID and SLACK_CLIENT_SECRET on Relay to enable Slack.',
          },
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const stateId = newUlid();
      const stateNonce = generateOpaqueToken(24);
      const stateValue = `${stateId}.${stateNonce}`;
      const stateHash = hmacDigest(ctx.config.tokenHmacKey, `slack-state:${stateValue}`);

      await ctx.challenges.setJson(
        `slack_state:${stateId}`,
        { accountId: principal.accountId } satisfies StoredSlackState,
        STATE_TTL_SECONDS,
      );

      reply.setCookie(STATE_COOKIE, stateHash, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecureCookie(ctx.config),
        path: '/v1/integrations/slack/callback',
        maxAge: STATE_TTL_SECONDS,
      });

      const params = new URLSearchParams({
        client_id: slackCfg.clientId,
        user_scope: SLACK_USER_SCOPES.join(','),
        redirect_uri: callbackUri(ctx.config.publicUrl),
        state: stateValue,
      });
      return reply.code(200).send({
        authUrl: `https://slack.com/oauth/v2/authorize?${params.toString()}`,
      });
    },
  );

  // 3. OAuth v2 callback
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/v1/integrations/slack/callback',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const landing = `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}`;
      const slackCfg = ctx.config.oauth.slack;
      if (!slackCfg || request.query.error || !request.query.code || !request.query.state) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }

      const [stateId] = request.query.state.split('.');
      const cookieHash = request.cookies[STATE_COOKIE];
      reply.clearCookie(STATE_COOKIE, { path: '/v1/integrations/slack/callback' });
      if (!stateId || !cookieHash) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }

      const expectedHash = hmacDigest(
        ctx.config.tokenHmacKey,
        `slack-state:${request.query.state}`,
      );
      if (!constantTimeEqualHex(cookieHash, expectedHash)) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }

      const parsedState = await ctx.challenges.consumeJson<StoredSlackState>(
        `slack_state:${stateId}`,
      );
      if (!parsedState) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }
      const account = await ctx.repo.getAccount(parsedState.accountId);
      if (!account) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }

      const tokenBody = new URLSearchParams({
        client_id: slackCfg.clientId,
        client_secret: slackCfg.clientSecret,
        code: request.query.code,
        redirect_uri: callbackUri(ctx.config.publicUrl),
      });

      const tokenRes = await fetchFn('https://slack.com/api/oauth.v2.access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }
      const data = (await tokenRes.json()) as {
        ok?: boolean;
        team?: { id?: string; name?: string };
        authed_user?: { id?: string; access_token?: string; scope?: string };
        access_token?: string;
      };
      const accessToken = data.authed_user?.access_token || data.access_token;
      if (!data.ok || !accessToken) {
        return reply.redirect(`${landing}#hub?slack=cancelled`);
      }

      const scopes = (data.authed_user?.scope ?? SLACK_USER_SCOPES.join(','))
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const stored: StoredSlackTokens = {
        accessToken,
        teamId: data.team?.id ?? null,
        teamName: data.team?.name ?? null,
        userId: data.authed_user?.id ?? null,
        userName: null,
        scopes,
      };

      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, parsedState.accountId);
      const ciphertext = encryptSecret(
        dek,
        Buffer.from(JSON.stringify(stored), 'utf8'),
        parsedState.accountId,
        TOKEN_PURPOSE,
      );
      await ctx.repo.upsertOAuthToken(parsedState.accountId, {
        provider: SLACK_PROVIDER_KEY,
        ciphertext,
        scopes,
      });

      return reply.redirect(`${landing}#hub?slack=ok`);
    },
  );

  // 4. Disconnect + revoke
  app.delete(
    '/v1/integrations/slack/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const tokens = await loadTokens(ctx, principal.accountId);
      if (tokens?.accessToken) {
        await fetchFn('https://slack.com/api/auth.revoke', {
          method: 'POST',
          headers: { Authorization: `Bearer ${tokens.accessToken}` },
          signal: AbortSignal.timeout(5_000),
        }).catch(() => undefined);
      }
      await ctx.repo.deleteOAuthToken(principal.accountId, SLACK_PROVIDER_KEY);
      return reply.code(200).send({ disconnected: true });
    },
  );

  // 5. Triage mentions & saved items (stateless)
  app.get(
    '/v1/integrations/slack/summary',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const tokens = await loadTokens(ctx, principal.accountId);
      if (!tokens) {
        return reply.code(404).send({
          error: { code: 'SLACK_NOT_CONNECTED', message: 'Slack is not connected.' },
        });
      }

      const headers = { Authorization: `Bearer ${tokens.accessToken}` };
      try {
        const searchRes = await fetchFn(
          'https://slack.com/api/search.messages?query=to%3Ame&sort=timestamp&sort_dir=desc&count=8',
          { headers, signal: AbortSignal.timeout(8_000) },
        );
        const searchData = (await searchRes.json()) as {
          ok?: boolean;
          error?: string;
          messages?: {
            matches?: Array<{
              iid?: string;
              ts?: string;
              username?: string;
              text?: string;
              permalink?: string;
              channel?: { id?: string; name?: string };
            }>;
          };
        };

        if (searchData.ok) {
          const mentions = (searchData.messages?.matches ?? []).map((m, idx) => {
            const channelName = m.channel?.name ? `#${m.channel.name}` : 'Direct message';
            const fallbackUrl =
              tokens.teamId && m.channel?.id
                ? `https://app.slack.com/client/${encodeURIComponent(tokens.teamId)}/${encodeURIComponent(m.channel.id)}`
                : 'https://app.slack.com/client';
            return {
              id: m.iid || m.ts || `slack-${idx}`,
              channel: channelName.slice(0, 64),
              sender: (m.username || 'Teammate').slice(0, 64),
              text: (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 220),
              timestamp: m.ts
                ? new Date(Number.parseFloat(m.ts) * 1000).toISOString()
                : new Date().toISOString(),
              url: m.permalink || fallbackUrl,
              source: 'slack' as const,
            };
          });
          return reply.code(200).send({
            available: true,
            teamName: tokens.teamName,
            mentions,
          });
        }

        // Graceful fallback if workspace admin restricts search:read -> try saved/starred items
        const starsRes = await fetchFn('https://slack.com/api/stars.list?count=8', {
          headers,
          signal: AbortSignal.timeout(8_000),
        }).catch(() => null);
        if (starsRes?.ok) {
          const starsData = (await starsRes.json()) as {
            ok?: boolean;
            items?: Array<{
              type?: string;
              channel?: string;
              message?: { ts?: string; user?: string; text?: string; permalink?: string };
            }>;
          };
          if (starsData.ok) {
            const mentions = (starsData.items ?? [])
              .filter((it) => it.type === 'message' && it.message?.text)
              .map((it, idx) => ({
                id: it.message?.ts || `star-${idx}`,
                channel: 'Saved item',
                sender: it.message?.user || 'Slack',
                text: (it.message?.text || '').replace(/\s+/g, ' ').trim().slice(0, 220),
                timestamp: it.message?.ts
                  ? new Date(Number.parseFloat(it.message.ts) * 1000).toISOString()
                  : new Date().toISOString(),
                url: it.message?.permalink || 'https://app.slack.com/client',
                source: 'slack' as const,
              }));
            return reply.code(200).send({
              available: true,
              teamName: tokens.teamName,
              mentions,
            });
          }
        }

        return reply.code(200).send({
          available: false,
          teamName: tokens.teamName,
          mentions: [],
        });
      } catch {
        return reply.code(502).send({
          error: { code: 'SLACK_FETCH_FAILED', message: 'Could not reach Slack API.' },
        });
      }
    },
  );
}

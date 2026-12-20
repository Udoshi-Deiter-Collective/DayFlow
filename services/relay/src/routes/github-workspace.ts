import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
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

export type GithubWorkspaceFetch = typeof fetch;

const GITHUB_PROVIDER_KEY = 'github_workspace';
const TOKEN_PURPOSE = 'github-workspace-token';
const STATE_COOKIE = 'df_gh_ws_state';
const STATE_TTL_SECONDS = 10 * 60;

interface StoredGithubTokens {
  accessToken: string;
  login: string | null;
  scopes: string[];
}

interface StoredGithubState {
  accountId: string;
  scopes: string[];
}

const startSchema = z.object({
  includePrivateRepos: z.boolean().optional(),
});

function callbackUri(publicUrl: string): string {
  return `${publicUrl.replace(/\/+$/, '')}/v1/integrations/github/callback`;
}

async function loadTokens(ctx: AuthContext, accountId: string): Promise<StoredGithubTokens | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, GITHUB_PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    return JSON.parse(plain.toString('utf8')) as StoredGithubTokens;
  } catch {
    return null;
  }
}

function repoNameFromApiUrl(repositoryUrl?: string): string {
  if (!repositoryUrl) return 'GitHub';
  const match = repositoryUrl.match(/\/repos\/([^/]+\/[^/]+)$/);
  return match?.[1] ?? 'GitHub';
}

export function registerGithubWorkspaceRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: GithubWorkspaceFetch = fetch,
): void {
  // 1. Status
  app.get(
    '/v1/integrations/github/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const configured = Boolean(ctx.config.oauth.github);
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        return reply.code(200).send({
          configured,
          connected: false,
          login: null,
          includePrivateRepos: false,
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const tokens = await loadTokens(ctx, principal.accountId);
      return reply.code(200).send({
        configured,
        connected: Boolean(tokens),
        login: tokens?.login ?? null,
        includePrivateRepos: Boolean(tokens?.scopes.includes('repo')),
      });
    },
  );

  // 2. Start OAuth flow
  app.post(
    '/v1/integrations/github/start',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const ghCfg = ctx.config.oauth.github;
      if (!ghCfg) {
        return reply.code(503).send({
          error: {
            code: 'GITHUB_NOT_CONFIGURED',
            message: 'Set GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET on Relay to enable GitHub.',
          },
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = startSchema.safeParse(request.body ?? {});
      const scopes = ['read:user', 'notifications'];
      if (parsed.success && parsed.data.includePrivateRepos) {
        scopes.push('repo');
      }

      const stateId = newUlid();
      const stateNonce = generateOpaqueToken(24);
      const stateValue = `${stateId}.${stateNonce}`;
      const stateHash = hmacDigest(ctx.config.tokenHmacKey, `gh-ws-state:${stateValue}`);

      await ctx.challenges.setJson(
        `gh_ws_state:${stateId}`,
        { accountId: principal.accountId, scopes } satisfies StoredGithubState,
        STATE_TTL_SECONDS,
      );

      reply.setCookie(STATE_COOKIE, stateHash, {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecureCookie(ctx.config),
        path: '/v1/integrations/github/callback',
        maxAge: STATE_TTL_SECONDS,
      });

      const params = new URLSearchParams({
        client_id: ghCfg.clientId,
        redirect_uri: callbackUri(ctx.config.publicUrl),
        scope: scopes.join(' '),
        state: stateValue,
      });
      return reply.code(200).send({
        authUrl: `https://github.com/login/oauth/authorize?${params.toString()}`,
      });
    },
  );

  // 3. OAuth callback
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>(
    '/v1/integrations/github/callback',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const landing = `${ctx.config.webOrigin}${ctx.config.webAppLandingPath}`;
      const ghCfg = ctx.config.oauth.github;
      if (!ghCfg || request.query.error || !request.query.code || !request.query.state) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }

      const [stateId] = request.query.state.split('.');
      const cookieHash = request.cookies[STATE_COOKIE];
      reply.clearCookie(STATE_COOKIE, { path: '/v1/integrations/github/callback' });
      if (!stateId || !cookieHash) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }

      const expectedHash = hmacDigest(
        ctx.config.tokenHmacKey,
        `gh-ws-state:${request.query.state}`,
      );
      if (!constantTimeEqualHex(cookieHash, expectedHash)) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }

      const parsedState = await ctx.challenges.consumeJson<StoredGithubState>(
        `gh_ws_state:${stateId}`,
      );
      if (!parsedState) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }
      const account = await ctx.repo.getAccount(parsedState.accountId);
      if (!account) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }

      const tokenRes = await fetchFn('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: ghCfg.clientId,
          client_secret: ghCfg.clientSecret,
          code: request.query.code,
          redirect_uri: callbackUri(ctx.config.publicUrl),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!tokenRes.ok) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        scope?: string;
      };
      if (!tokenData.access_token) {
        return reply.redirect(`${landing}#hub?github=cancelled`);
      }

      let login: string | null = null;
      const userRes = await fetchFn('https://api.github.com/user', {
        headers: {
          Authorization: `Bearer ${tokenData.access_token}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'DayFlow-Hub',
        },
        signal: AbortSignal.timeout(8_000),
      }).catch(() => null);
      if (userRes?.ok) {
        const u = (await userRes.json()) as { login?: string };
        login = u.login ?? null;
      }

      const scopes = (tokenData.scope ?? parsedState.scopes.join(','))
        .split(/[,\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);

      const stored: StoredGithubTokens = {
        accessToken: tokenData.access_token,
        login,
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
        provider: GITHUB_PROVIDER_KEY,
        ciphertext,
        scopes,
      });

      return reply.redirect(`${landing}#hub?github=ok`);
    },
  );

  // 4. Disconnect
  app.delete(
    '/v1/integrations/github/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      await ctx.repo.deleteOAuthToken(principal.accountId, GITHUB_PROVIDER_KEY);
      return reply.code(200).send({ disconnected: true });
    },
  );

  // 5. Activity: PR review requests, assigned issues, unread notifications (stateless)
  app.get(
    '/v1/integrations/github/activity',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const tokens = await loadTokens(ctx, principal.accountId);
      if (!tokens) {
        return reply.code(404).send({
          error: { code: 'GITHUB_NOT_CONNECTED', message: 'GitHub is not connected.' },
        });
      }

      const headers = {
        Authorization: `Bearer ${tokens.accessToken}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'DayFlow-Hub',
      };

      try {
        const [reviewsRes, assignedRes, notifRes] = await Promise.all([
          fetchFn(
            'https://api.github.com/search/issues?q=is%3Aopen+is%3Apr+review-requested%3A%40me&per_page=8',
            { headers, signal: AbortSignal.timeout(8_000) },
          ).catch(() => null),
          fetchFn('https://api.github.com/search/issues?q=is%3Aopen+assignee%3A%40me&per_page=6', {
            headers,
            signal: AbortSignal.timeout(8_000),
          }).catch(() => null),
          fetchFn('https://api.github.com/notifications?per_page=8', {
            headers,
            signal: AbortSignal.timeout(8_000),
          }).catch(() => null),
        ]);

        if (reviewsRes?.status === 401 || notifRes?.status === 401) {
          return reply.code(401).send({
            error: {
              code: 'GITHUB_TOKEN_EXPIRED',
              message: 'GitHub token expired or revoked. Reconnect in Manage Connections.',
            },
          });
        }

        const items: Array<{
          id: string;
          kind: 'review' | 'assigned' | 'notification';
          repo: string;
          title: string;
          number: number | null;
          updatedAt: string;
          url: string;
        }> = [];
        const seen = new Set<string>();

        if (reviewsRes?.ok) {
          const data = (await reviewsRes.json()) as {
            items?: Array<{
              id?: number;
              number?: number;
              title?: string;
              html_url?: string;
              repository_url?: string;
              updated_at?: string;
            }>;
          };
          for (const pr of data.items ?? []) {
            if (!pr.title || !pr.html_url) continue;
            const key = `pr:${pr.html_url}`;
            if (seen.has(key)) continue;
            seen.add(key);
            items.push({
              id: `gh-review-${pr.id ?? pr.number ?? items.length}`,
              kind: 'review',
              repo: repoNameFromApiUrl(pr.repository_url),
              title: pr.title.slice(0, 160),
              number: pr.number ?? null,
              updatedAt: pr.updated_at ?? '',
              url: pr.html_url,
            });
          }
        }

        if (assignedRes?.ok) {
          const data = (await assignedRes.json()) as {
            items?: Array<{
              id?: number;
              number?: number;
              title?: string;
              html_url?: string;
              repository_url?: string;
              updated_at?: string;
            }>;
          };
          for (const issue of data.items ?? []) {
            if (!issue.title || !issue.html_url) continue;
            const key = `pr:${issue.html_url}`;
            if (seen.has(key)) continue;
            seen.add(key);
            items.push({
              id: `gh-assigned-${issue.id ?? issue.number ?? items.length}`,
              kind: 'assigned',
              repo: repoNameFromApiUrl(issue.repository_url),
              title: issue.title.slice(0, 160),
              number: issue.number ?? null,
              updatedAt: issue.updated_at ?? '',
              url: issue.html_url,
            });
          }
        }

        if (notifRes?.ok) {
          const notifs = (await notifRes.json()) as Array<{
            id?: string;
            updated_at?: string;
            repository?: { full_name?: string; html_url?: string };
            subject?: { title?: string; url?: string };
          }>;
          for (const n of Array.isArray(notifs) ? notifs : []) {
            if (!n.subject?.title) continue;
            const repo = n.repository?.full_name ?? 'GitHub';
            const htmlUrl = n.subject.url
              ? n.subject.url
                  .replace('https://api.github.com/repos/', 'https://github.com/')
                  .replace('/pulls/', '/pull/')
              : n.repository?.html_url || 'https://github.com/notifications';
            const key = `pr:${htmlUrl}`;
            if (seen.has(key)) continue;
            seen.add(key);
            items.push({
              id: `gh-notif-${n.id ?? items.length}`,
              kind: 'notification',
              repo,
              title: n.subject.title.slice(0, 160),
              number: null,
              updatedAt: n.updated_at ?? '',
              url: htmlUrl,
            });
          }
        }

        return reply.code(200).send({
          login: tokens.login,
          items: items.slice(0, 18),
        });
      } catch {
        return reply.code(502).send({
          error: { code: 'GITHUB_FETCH_FAILED', message: 'Could not reach GitHub API.' },
        });
      }
    },
  );
}

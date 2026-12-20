import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';
import { validatePublicIcsUrl } from './ics-proxy.js';

export type CanvasFetch = typeof fetch;

const CANVAS_PROVIDER_KEY = 'canvas_lms';
const TOKEN_PURPOSE = 'canvas-lms-token';

interface StoredCanvasCredentials {
  origin: string;
  domain: string;
  accessToken: string;
  userName: string | null;
}

const connectSchema = z.object({
  domain: z.string().trim().min(4).max(253),
  accessToken: z.string().trim().min(10).max(512),
});

/**
 * Validates and normalizes a user-supplied Canvas institution domain or URL
 * (e.g. `canvas.university.edu` or `https://canvas.university.edu`) using the
 * strict public-HTTPS SSRF guard.
 */
export function normalizeCanvasOrigin(
  rawDomain: string,
): { ok: true; origin: string; domain: string } | { ok: false; error: string } {
  const trimmed = rawDomain.trim().replace(/\/+$/, '');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const checked = validatePublicIcsUrl(withScheme);
  if (!checked.ok) {
    return { ok: false, error: checked.error };
  }
  return {
    ok: true,
    origin: checked.url.origin,
    domain: checked.url.hostname.toLowerCase(),
  };
}

async function loadCredentials(
  ctx: AuthContext,
  accountId: string,
): Promise<StoredCanvasCredentials | null> {
  const account = await ctx.repo.getAccount(accountId);
  if (!account) return null;
  const record = await ctx.repo.getOAuthToken(accountId, CANVAS_PROVIDER_KEY);
  if (!record) return null;
  const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, accountId);
  try {
    const plain = decryptSecret(dek, record.ciphertext, accountId, TOKEN_PURPOSE);
    return JSON.parse(plain.toString('utf8')) as StoredCanvasCredentials;
  } catch {
    return null;
  }
}

export function registerCanvasRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: CanvasFetch = fetch,
): void {
  // 1. Status (safe for guest or signed-in)
  app.get(
    '/v1/integrations/canvas/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!request.headers.authorization?.startsWith('Bearer ')) {
        return reply.code(200).send({
          configured: true,
          connected: false,
          domain: null,
          userName: null,
        });
      }
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      const creds = await loadCredentials(ctx, principal.accountId);
      return reply.code(200).send({
        configured: true,
        connected: Boolean(creds),
        domain: creds?.domain ?? null,
        userName: creds?.userName ?? null,
      });
    },
  );

  // 2. Connect via institution domain + personal access token (encrypted at rest)
  app.post(
    '/v1/integrations/canvas/connect',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = connectSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_CANVAS_INPUT',
            message: 'Enter a valid Canvas domain and Personal Access Token.',
          },
        });
      }

      const norm = normalizeCanvasOrigin(parsed.data.domain);
      if (!norm.ok) {
        return reply.code(400).send({
          error: { code: 'BLOCKED_CANVAS_HOST', message: norm.error },
        });
      }

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply.code(404).send({
          error: { code: 'ACCOUNT_NOT_FOUND', message: 'Account not found.' },
        });
      }

      // Verify token against Canvas `/api/v1/users/self`
      let userName: string | null = null;
      try {
        const res = await fetchFn(`${norm.origin}/api/v1/users/self`, {
          headers: {
            Authorization: `Bearer ${parsed.data.accessToken}`,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(8_000),
        });
        if (res.status === 401 || res.status === 403) {
          return reply.code(401).send({
            error: {
              code: 'CANVAS_UNAUTHORIZED',
              message: 'Canvas rejected that Personal Access Token. Check that it is active.',
            },
          });
        }
        if (!res.ok) {
          return reply.code(502).send({
            error: {
              code: 'CANVAS_UPSTREAM_ERROR',
              message: `Canvas returned HTTP ${res.status}.`,
            },
          });
        }
        const profile = (await res.json()) as { name?: string; short_name?: string };
        userName = (profile.short_name || profile.name || '').trim().slice(0, 80) || null;
      } catch {
        return reply.code(502).send({
          error: {
            code: 'CANVAS_UNREACHABLE',
            message: `Could not reach ${norm.domain}. Check the institution domain.`,
          },
        });
      }

      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, principal.accountId);
      const payload: StoredCanvasCredentials = {
        origin: norm.origin,
        domain: norm.domain,
        accessToken: parsed.data.accessToken,
        userName,
      };
      const ciphertext = encryptSecret(
        dek,
        Buffer.from(JSON.stringify(payload), 'utf8'),
        principal.accountId,
        TOKEN_PURPOSE,
      );
      await ctx.repo.upsertOAuthToken(principal.accountId, {
        provider: CANVAS_PROVIDER_KEY,
        ciphertext,
        scopes: ['canvas:read'],
      });

      return reply.code(200).send({
        connected: true,
        domain: norm.domain,
        userName,
      });
    },
  );

  // 3. Disconnect
  app.delete(
    '/v1/integrations/canvas/disconnect',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;
      await ctx.repo.deleteOAuthToken(principal.accountId, CANVAS_PROVIDER_KEY);
      return reply.code(200).send({ disconnected: true });
    },
  );

  // 4. Upcoming assignments & coursework (stateless, zero server persistence)
  app.get(
    '/v1/integrations/canvas/upcoming',
    { config: { rateLimit: { max: 40, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const creds = await loadCredentials(ctx, principal.accountId);
      if (!creds) {
        return reply.code(404).send({
          error: { code: 'CANVAS_NOT_CONNECTED', message: 'Canvas LMS is not connected.' },
        });
      }

      const headers = {
        Authorization: `Bearer ${creds.accessToken}`,
        Accept: 'application/json',
      };

      try {
        const [coursesRes, todoRes, upcomingRes] = await Promise.all([
          fetchFn(`${creds.origin}/api/v1/courses?enrollment_state=active&per_page=25`, {
            headers,
            signal: AbortSignal.timeout(8_000),
          }).catch(() => null),
          fetchFn(`${creds.origin}/api/v1/users/self/todo?per_page=25`, {
            headers,
            signal: AbortSignal.timeout(8_000),
          }).catch(() => null),
          fetchFn(`${creds.origin}/api/v1/users/self/upcoming_events?per_page=25`, {
            headers,
            signal: AbortSignal.timeout(8_000),
          }).catch(() => null),
        ]);

        if (todoRes?.status === 401 || upcomingRes?.status === 401) {
          return reply.code(401).send({
            error: {
              code: 'CANVAS_TOKEN_EXPIRED',
              message: 'Canvas token expired or revoked. Reconnect in Manage Connections.',
            },
          });
        }

        const courseMap = new Map<number, string>();
        if (coursesRes?.ok) {
          const courses = (await coursesRes.json()) as Array<{
            id?: number;
            course_code?: string;
            name?: string;
          }>;
          for (const c of Array.isArray(courses) ? courses : []) {
            if (typeof c.id === 'number') {
              courseMap.set(c.id, (c.course_code || c.name || `Course ${c.id}`).slice(0, 60));
            }
          }
        }

        const seen = new Set<string>();
        const assignments: Array<{
          id: string;
          courseName: string;
          title: string;
          dueAt: string;
          url: string;
          source: 'canvas';
        }> = [];

        if (todoRes?.ok) {
          const todos = (await todoRes.json()) as Array<{
            course_id?: number;
            context_name?: string;
            html_url?: string;
            assignment?: {
              id?: number;
              name?: string;
              due_at?: string | null;
              html_url?: string;
            };
          }>;
          for (const item of Array.isArray(todos) ? todos : []) {
            const a = item.assignment;
            if (!a?.name) continue;
            const id = `canvas-a-${a.id ?? a.name}`;
            if (seen.has(id)) continue;
            seen.add(id);
            const courseName =
              (typeof item.course_id === 'number' ? courseMap.get(item.course_id) : undefined) ??
              item.context_name ??
              'Canvas Course';
            assignments.push({
              id,
              courseName: courseName.slice(0, 60),
              title: a.name.slice(0, 160),
              dueAt: a.due_at ?? '',
              url: a.html_url || item.html_url || `${creds.origin}/`,
              source: 'canvas',
            });
          }
        }

        if (upcomingRes?.ok) {
          const upcoming = (await upcomingRes.json()) as Array<{
            id?: string | number;
            title?: string;
            context_name?: string;
            start_at?: string;
            end_at?: string;
            html_url?: string;
            assignment?: {
              id?: number;
              name?: string;
              due_at?: string | null;
              html_url?: string;
            };
          }>;
          for (const ev of Array.isArray(upcoming) ? upcoming : []) {
            const title = ev.assignment?.name || ev.title;
            if (!title) continue;
            const id = ev.assignment?.id
              ? `canvas-a-${ev.assignment.id}`
              : `canvas-e-${ev.id ?? title}`;
            if (seen.has(id)) continue;
            seen.add(id);
            assignments.push({
              id,
              courseName: (ev.context_name || 'Canvas').slice(0, 60),
              title: title.slice(0, 160),
              dueAt: ev.assignment?.due_at || ev.end_at || ev.start_at || '',
              url: ev.assignment?.html_url || ev.html_url || `${creds.origin}/`,
              source: 'canvas',
            });
          }
        }

        assignments.sort((a, b) => {
          if (!a.dueAt && !b.dueAt) return 0;
          if (!a.dueAt) return 1;
          if (!b.dueAt) return -1;
          return a.dueAt.localeCompare(b.dueAt);
        });

        return reply.code(200).send({
          domain: creds.domain,
          coursesCount: courseMap.size,
          assignments: assignments.slice(0, 20),
        });
      } catch {
        return reply.code(502).send({
          error: { code: 'CANVAS_FETCH_FAILED', message: 'Could not reach Canvas LMS.' },
        });
      }
    },
  );
}

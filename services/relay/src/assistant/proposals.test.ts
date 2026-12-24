import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';
import type { InternalDispatchRequest } from './proposals.js';

async function signInUser(
  app: Awaited<ReturnType<typeof buildServer>>,
  mailer: ReturnType<typeof createMemoryMailer>,
  email: string,
): Promise<string> {
  const start = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/start',
    payload: { email, deviceLabel: 'Chrome' },
  });
  const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
  const verify = await app.inject({
    method: 'POST',
    url: '/v1/auth/email/verify',
    payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Chrome' },
  });
  return (verify.json() as { accessToken: string }).accessToken;
}

describe('Relay-held versioned external write proposals (Phase 2)', () => {
  it('mints proposals without dispatching, invalidates old versions on edit, blocks cross-account access, and prevents two-tab double sends', async () => {
    const dispatched: InternalDispatchRequest[] = [];
    const gate: { release: (() => void) | null } = { release: null };

    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'AIza-phase2-proposal-test-key-9999', // gitleaks:allow (placeholder)
      }),
    );
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();

    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
      assistantFetch: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Prepared an email to Alex for your review.' },
                    {
                      functionCall: {
                        name: 'compose_email',
                        args: {
                          to: 'alex@example.com',
                          subject: 'Q3 Sync',
                          body: 'Original body text.',
                          provider: 'google',
                        },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      proposalDispatcher: async (req) => {
        dispatched.push(req);
        // Hold the first dispatch open briefly so we can test concurrent two-tab approval!
        await new Promise<void>((resolve) => {
          gate.release = resolve;
        });
        return { statusCode: 201, body: { sent: true, id: 'gmail-msg-1' } };
      },
    });

    const tokenA = await signInUser(app, mailer, 'alice@example.com');
    const tokenB = await signInUser(app, mailer, 'bob@example.com');
    const authA = { authorization: `Bearer ${tokenA}` };
    const authB = { authorization: `Bearer ${tokenB}` };

    // 1. Model calls compose_email -> mints proposal v1, ZERO dispatch occurs
    const chat = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat',
      headers: authA,
      payload: { message: 'Draft an email to Alex about Q3 Sync' },
    });
    expect(chat.statusCode).toBe(200);
    const proposals = chat.json().externalProposals as Array<{
      id: string;
      version: number;
      status: string;
      payload: Record<string, unknown>;
    }>;
    expect(proposals).toHaveLength(1);
    const prop = proposals[0]!;
    expect(prop.version).toBe(1);
    expect(prop.status).toBe('pending');
    expect(dispatched).toHaveLength(0);

    // 2. Cross-account isolation: Bob cannot read, edit, or approve Alice's proposal
    const bobGet = await app.inject({
      method: 'GET',
      url: `/v1/assistant/proposals/${prop.id}`,
      headers: authB,
    });
    expect(bobGet.statusCode).toBe(404);
    const bobApprove = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: authB,
      payload: { version: 1 },
    });
    expect(bobApprove.statusCode).toBe(404);

    // 3. Edit increments version (1 -> 2) and invalidates approving stale version 1
    const edit = await app.inject({
      method: 'PATCH',
      url: `/v1/assistant/proposals/${prop.id}`,
      headers: authA,
      payload: {
        version: 1,
        payload: { text: 'Edited body approved by Alice.' },
      },
    });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().proposal.version).toBe(2);

    const staleApprove = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: authA,
      payload: { version: 1 },
    });
    expect(staleApprove.statusCode).toBe(409);
    expect(staleApprove.json().error.code).toBe('VERSION_MISMATCH');
    expect(dispatched).toHaveLength(0);

    // 4. Privacy Curtain blocks approval
    const curtainApprove = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: authA,
      payload: { version: 2, privacyCurtain: true },
    });
    expect(curtainApprove.statusCode).toBe(403);
    expect(curtainApprove.json().error.code).toBe('PRIVACY_CURTAIN_ACTIVE');
    expect(dispatched).toHaveLength(0);

    // 5. Concurrent two-tab approval at version 2 -> dispatches EXACTLY ONCE
    const tab1Promise = app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: authA,
      payload: { version: 2 },
    });
    // Wait a tick for tab 1 to enter executing state
    await new Promise((r) => setTimeout(r, 10));
    const tab2 = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: authA,
      payload: { version: 2 },
    });
    expect(tab2.statusCode).toBe(409);
    expect(tab2.json().error.code).toBe('ALREADY_EXECUTING');

    gate.release?.();
    const tab1 = await tab1Promise;
    expect(tab1.statusCode).toBe(200);
    expect(tab1.json().proposal.status).toBe('succeeded');

    // Exactly one provider call occurred, with the edited Relay-held payload
    expect(dispatched).toHaveLength(1);
    expect(dispatched[0]?.url).toBe('/v1/integrations/google/gmail/send');
    expect(dispatched[0]?.payload?.['text']).toBe('Edited body approved by Alice.');

    // Subsequent replay is also blocked
    const replay = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      headers: authA,
      payload: { version: 2 },
    });
    expect(replay.statusCode).toBe(409);
    expect(replay.json().error.code).toBe('ALREADY_COMPLETED');
    expect(dispatched).toHaveLength(1);

    await app.close();
  });

  it('settles provider timeouts as status=unknown and refuses blind retries', async () => {
    let calls = 0;
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'AIza-phase2-timeout-test-key-9999',
      }),
    );

    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async () =>
        new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Ready to book Design Review on Google Calendar.' },
                    {
                      functionCall: {
                        name: 'manage_calendar',
                        args: {
                          operation: 'add',
                          title: 'Design Review',
                          start: '2026-12-23T15:00:00Z',
                          durationMinutes: 45,
                          provider: 'google',
                          attendees: ['sam@example.com'],
                        },
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      proposalDispatcher: async () => {
        calls += 1;
        const err = new Error('upstream request timed out');
        err.name = 'TimeoutError';
        throw err;
      },
    });

    const chat = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat',
      payload: { message: 'Book Design Review on Google Calendar' },
    });
    const prop = chat.json().externalProposals[0] as { id: string; version: number };

    const first = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      payload: { version: prop.version },
    });
    expect(first.statusCode).toBe(200);
    expect(first.json().proposal.status).toBe('unknown');
    expect(calls).toBe(1);

    // Blind retry MUST be rejected with OUTCOME_UNKNOWN and zero extra dispatches
    const retry = await app.inject({
      method: 'POST',
      url: `/v1/assistant/proposals/${prop.id}/approve`,
      payload: { version: prop.version },
    });
    expect(retry.statusCode).toBe(409);
    expect(retry.json().error.code).toBe('OUTCOME_UNKNOWN');
    expect(calls).toBe(1);

    await app.close();
  });
});

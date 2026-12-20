import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createMemoryRepository } from '../db/repository.js';
import { createMemoryMailer } from '../mail/mailer.js';
import { createMemoryChallengeStore } from '../redis/stores.js';
import { buildServer } from '../server.js';
import { makeValidTestEnv } from '../test-helpers.js';

describe('Glance assistant relay routes', () => {
  it('reports disabled when DAYFLOW_AI_PROVIDER is omitted or none', async () => {
    const config = loadConfig(makeValidTestEnv());
    expect(config.ai.provider).toBe('none');
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const status = await app.inject({ method: 'GET', url: '/v1/assistant/status' });
    expect(status.statusCode).toBe(200);
    expect(status.json()).toEqual({
      enabled: false,
      provider: 'none',
      model: null,
      streaming: false,
      tts: { enabled: false, provider: 'none' },
    });

    const chat = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat',
      payload: { message: 'Brief me' },
    });
    expect(chat.statusCode).toBe(503);
    expect(chat.json().error.code).toBe('AI_NOT_CONFIGURED');
    await app.close();
  });

  it('requires API key for anthropic/gemini/openai and redacts it', () => {
    expect(() => loadConfig(makeValidTestEnv({ DAYFLOW_AI_PROVIDER: 'gemini' }))).toThrow(
      /GEMINI_API_KEY/,
    );
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_AI_PROVIDER: 'gemini',
        GEMINI_API_KEY: 'super-secret-gemini-key-1234',
      }),
    );
    expect(config.ai.provider).toBe('gemini');
    expect(config.ai.model).toBe('gemini-2.5-flash');
    expect(config.secretValuesForRedaction).toContain('super-secret-gemini-key-1234');
  });

  it('proxies structured JSON reply and filters unknown actions', async () => {
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_AI_PROVIDER: 'anthropic',
        ANTHROPIC_API_KEY: 'sk-ant-test-secret-key',
      }),
    );
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async () =>
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: JSON.stringify({
                  reply: 'Switching you to Work mode now.',
                  spoken: 'Switching to Work.',
                  actions: [
                    { type: 'switch_scenario', target: 'work' },
                    { type: 'evil_shell_exec', target: 'rm -rf /' },
                  ],
                }),
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat',
      payload: { message: 'Switch to work' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      reply: 'Switching you to Work mode now.',
      spoken: 'Switching to Work.',
      actions: [{ type: 'switch_scenario', target: 'work' }],
      provider: 'anthropic',
      model: 'claude-3-5-sonnet-latest',
    });
    await app.close();
  });

  it('requires authentication when bound beyond loopback', async () => {
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_RELAY_BIND: '0.0.0.0',
        DAYFLOW_AI_PROVIDER: 'ollama',
      }),
    );
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat',
      payload: { message: 'Hello' },
    });
    expect(res.statusCode).toBe(401);
    const stream = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat/stream',
      payload: { message: 'Hello' },
    });
    expect(stream.statusCode).toBe(401);
    const tts = await app.inject({
      method: 'POST',
      url: '/v1/assistant/tts',
      payload: { text: 'Hello' },
    });
    expect(tts.statusCode).toBe(401);
    await app.close();
  });

  it('streams SSE delta frames then a done frame with filtered actions and persona prompt', async () => {
    let capturedSystem = '';
    const config = loadConfig(
      makeValidTestEnv({ DAYFLOW_AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-openai-key' }),
    );
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async (_url, init) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: Array<{ role: string; content: string }>;
        };
        capturedSystem = body.messages[0]?.content ?? '';
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    reply: 'Watching Tokyo flights for you now.',
                    spoken: 'Watching Tokyo flights.',
                    actions: [
                      { type: 'create_watch', target: 'Tokyo flights | Markets | Daily brief' },
                      { type: 'not_allowed', target: 'x' },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const res = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat/stream',
      payload: { message: 'Watch Tokyo flights', persona: 'crisp', lang: 'es-ES' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/event-stream');
    expect(capturedSystem).toContain('CRISP');
    expect(capturedSystem).toContain('es-ES');

    const frames = res.body
      .split('\n\n')
      .filter(Boolean)
      .map((f) => ({
        event: f.match(/^event: (.+)$/m)?.[1],
        data: JSON.parse(f.match(/^data: (.+)$/m)?.[1] ?? 'null'),
      }));
    const deltas = frames.filter((f) => f.event === 'delta');
    expect(deltas.length).toBeGreaterThan(1);
    expect(deltas.map((d) => d.data.text).join('')).toBe('Watching Tokyo flights for you now.');
    const done = frames.find((f) => f.event === 'done');
    expect(done?.data.actions).toEqual([
      { type: 'create_watch', target: 'Tokyo flights | Markets | Daily brief' },
    ]);
    await app.close();
  });

  it('emits an SSE error frame when the upstream provider fails', async () => {
    const config = loadConfig(
      makeValidTestEnv({ DAYFLOW_AI_PROVIDER: 'openai', OPENAI_API_KEY: 'sk-test-openai-key' }),
    );
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async () => new Response('nope', { status: 500 }),
    });
    const res = await app.inject({
      method: 'POST',
      url: '/v1/assistant/chat/stream',
      payload: { message: 'Hi' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('event: error');
    expect(res.body).not.toContain('event: done');
    await app.close();
  });

  it('reports TTS status, returns 503 when unconfigured, and proxies audio when configured', async () => {
    const off = await buildServer({
      config: loadConfig(makeValidTestEnv()),
      checkDb: async () => true,
      checkRedis: async () => true,
    });
    expect((await off.inject({ method: 'GET', url: '/v1/assistant/status' })).json().tts).toEqual({
      enabled: false,
      provider: 'none',
    });
    const offRes = await off.inject({
      method: 'POST',
      url: '/v1/assistant/tts',
      payload: { text: 'Hello' },
    });
    expect(offRes.statusCode).toBe(503);
    await off.close();

    expect(() => loadConfig(makeValidTestEnv({ DAYFLOW_TTS_PROVIDER: 'elevenlabs' }))).toThrow(
      /ELEVENLABS_API_KEY/,
    );

    let requestedUrl = '';
    const config = loadConfig(
      makeValidTestEnv({
        DAYFLOW_TTS_PROVIDER: 'elevenlabs',
        ELEVENLABS_API_KEY: 'eleven-secret-key-123',
      }),
    );
    expect(config.secretValuesForRedaction).toContain('eleven-secret-key-123');
    const on = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      assistantFetch: async (url) => {
        requestedUrl = String(url);
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg' },
        });
      },
    });
    const res = await on.inject({
      method: 'POST',
      url: '/v1/assistant/tts',
      payload: { text: 'Good morning.' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('audio/mpeg');
    expect(res.rawPayload.subarray(0, 3).toString('latin1')).toBe('ID3');
    expect(requestedUrl).toContain('/v1/text-to-speech/');
    await on.close();
  });

  it('round-trips envelope-encrypted assistant memory for an authenticated account', async () => {
    const config = loadConfig(makeValidTestEnv());
    const repo = createMemoryRepository();
    const mailer = createMemoryMailer();
    const app = await buildServer({
      config,
      checkDb: async () => true,
      checkRedis: async () => true,
      repo,
      challenges: createMemoryChallengeStore(),
      mailer,
    });

    const unauth = await app.inject({ method: 'GET', url: '/v1/assistant/memory' });
    expect(unauth.statusCode).toBe(401);

    const start = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/start',
      payload: { email: 'glance@example.com', deviceLabel: 'Desktop Chrome' },
    });
    const code = mailer.sent.filter((m) => m.kind === 'challenge').at(-1)?.code ?? '';
    const verify = await app.inject({
      method: 'POST',
      url: '/v1/auth/email/verify',
      payload: { challengeId: start.json().challengeId, code, deviceLabel: 'Desktop Chrome' },
    });
    const { accessToken, account } = verify.json() as {
      accessToken: string;
      account: { id: string };
    };
    const auth = { authorization: `Bearer ${accessToken}` };

    const empty = await app.inject({ method: 'GET', url: '/v1/assistant/memory', headers: auth });
    expect(empty.json()).toEqual({ memory: null, updatedAt: null });

    const memory = {
      v: 2,
      prefs: { persona: 'crisp' },
      notes: [{ id: 'n1', text: 'Call Alex at 3', done: false }],
    };
    const put = await app.inject({
      method: 'PUT',
      url: '/v1/assistant/memory',
      headers: auth,
      payload: { memory },
    });
    expect(put.statusCode).toBe(200);

    // At rest the blob must be ciphertext, never the plaintext note.
    const stored = await repo.getAssistantMemory(account.id);
    expect(stored).not.toBeNull();
    expect(stored?.ciphertext.toString('utf8')).not.toContain('Call Alex');

    const got = await app.inject({ method: 'GET', url: '/v1/assistant/memory', headers: auth });
    expect(got.statusCode).toBe(200);
    expect(got.json().memory).toEqual(memory);

    const tooBig = await app.inject({
      method: 'PUT',
      url: '/v1/assistant/memory',
      headers: auth,
      payload: { memory: { blob: 'x'.repeat(40_000) } },
    });
    expect(tooBig.statusCode).toBe(413);
    await app.close();
  });
});

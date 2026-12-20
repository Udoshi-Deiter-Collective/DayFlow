import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import type { AiProviderConfig, TtsProviderConfig } from '../config.js';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';

export type AssistantFetch = typeof fetch;

const MEMORY_PURPOSE = 'assistant-memory';
const MAX_MEMORY_BYTES = 32 * 1024;

const historyItemSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(2000),
});

const chatBodySchema = z.object({
  message: z.string().trim().min(1).max(2000),
  history: z.array(historyItemSchema).max(16).default([]),
  context: z.string().trim().max(14_000).default(''),
  persona: z.enum(['crisp', 'warm', 'detailed']).default('warm'),
  lang: z.string().trim().max(24).optional(),
});

const ttsBodySchema = z.object({
  text: z.string().trim().min(1).max(800),
  voice: z.string().trim().max(80).optional(),
});

const memoryPutSchema = z.object({
  memory: z.record(z.unknown()),
});

const actionSchema = z.object({
  type: z.enum([
    'open_orbit',
    'explore_current',
    'go_home',
    'next_orbit',
    'prev_orbit',
    'open_site',
    'pin_site',
    'switch_scenario',
    'set_appearance',
    'set_preset',
    'toggle_ticker',
    'toggle_privacy',
    'refresh',
    'open_brief',
    'open_tune',
    'open_interests',
    'open_satellites',
    'open_scenarios',
    'open_saved',
    'open_markets',
    'open_search',
    'open_city_picker',
    'open_alerts',
    'open_new_watch',
    'create_watch',
    'open_board',
    'open_account',
    'save_current',
    'mute_orbit',
    'set_timer',
    'cancel_timer',
    'add_note',
    'run_routine',
    'summarize_story',
    'set_city',
    'set_voice',
  ]),
  target: z.string().trim().max(280).optional(),
});

export interface AssistantReply {
  readonly reply: string;
  readonly spoken: string;
  readonly actions: ReadonlyArray<z.infer<typeof actionSchema>>;
  readonly provider: AiProviderConfig['provider'];
  readonly model: string | null;
}

const PERSONA_GUIDANCE: Record<'crisp' | 'warm' | 'detailed', string> = {
  crisp:
    'Style: CRISP — ultra-short, sharp, witty, FRIDAY-style (1 sentence when possible, zero filler).',
  warm: 'Style: WARM — friendly, conversational, concise, helpful (1-3 sentences unless asked for a briefing).',
  detailed:
    'Style: DETAILED — thorough, clear, well-structured, including helpful context and follow-up suggestions.',
};

function buildSystemPrompt(
  persona: 'crisp' | 'warm' | 'detailed',
  lang: string | undefined,
  context: string,
): string {
  const langLine =
    lang && lang !== 'auto'
      ? `Language: Respond in ${lang} unless the user writes in another language.`
      : 'Language: Match the language of the user message.';
  const base = `You are Glance, the user's personal AI assistant inside DayFlow — inspired by FRIDAY from Iron Man.
${PERSONA_GUIDANCE[persona]}
${langLine}
You have full awareness of the user's current DayFlow board, weather, headlines, focused story, anomalies, markets (unless Privacy Curtain is active), active scenario, saved items, satellites, notes, routines, timers, and learned usage patterns provided in the context.

Rules:
- When the user asks you to do something or open something in DayFlow, include the matching actions in "actions".
- Never invent URLs or private data. For "open_site" / "pin_site", set "target" to the site/service name.
- For "create_watch", set "target" to "Name | Kind | Mode" (e.g. "Tokyo flights | Markets | Daily brief").
- For "add_note", set "target" to the note text.
- For "run_routine", set "target" to the routine name.
- If Privacy Curtain is active, do not repeat masked financial values or private satellite names.
- Always respond with ONLY a single valid JSON object (no markdown fences) matching:
  {"reply":"written text for the chat bubble","spoken":"short natural phrasing for voice synthesis","actions":[{"type":"...","target":"optional"}]}

Available action types:
open_orbit, explore_current, go_home, next_orbit, prev_orbit, open_site, pin_site, switch_scenario (personal|work|school|all), set_appearance (mixed|light|dark), set_preset (orient|focus|essential), toggle_ticker (on|off|toggle), toggle_privacy (on|off|toggle), refresh, open_brief, open_tune, open_interests, open_satellites, open_scenarios, open_saved, open_markets, open_search, open_city_picker, open_alerts, open_new_watch, create_watch, open_board, open_account, save_current, mute_orbit, set_timer, cancel_timer, add_note, run_routine, summarize_story, set_city, set_voice (on|off).`;
  return context ? `${base}\n\nCurrent user context:\n${context}` : base;
}

function parseModelJson(raw: string): {
  reply: string;
  spoken: string;
  actions: Array<z.infer<typeof actionSchema>>;
} {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fenced?.[1] ?? trimmed;
  try {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    const slice = start >= 0 && end > start ? candidate.slice(start, end + 1) : candidate;
    const obj = JSON.parse(slice) as {
      reply?: unknown;
      spoken?: unknown;
      actions?: unknown;
    };
    const reply =
      typeof obj.reply === 'string' && obj.reply.trim()
        ? obj.reply.trim().slice(0, 2800)
        : trimmed.slice(0, 2800);
    const spoken =
      typeof obj.spoken === 'string' && obj.spoken.trim()
        ? obj.spoken.trim().slice(0, 800)
        : reply.slice(0, 800);
    const actions: Array<z.infer<typeof actionSchema>> = [];
    if (Array.isArray(obj.actions)) {
      for (const item of obj.actions.slice(0, 8)) {
        const parsed = actionSchema.safeParse(item);
        if (parsed.success) actions.push(parsed.data);
      }
    }
    return { reply, spoken, actions };
  } catch {
    const fallback = trimmed.slice(0, 2800) || 'Done.';
    return { reply: fallback, spoken: fallback.slice(0, 800), actions: [] };
  }
}

async function callProvider(
  ai: AiProviderConfig,
  system: string,
  history: ReadonlyArray<{ role: 'user' | 'assistant'; text: string }>,
  message: string,
  fetchFn: AssistantFetch,
): Promise<string> {
  const signal = AbortSignal.timeout(25_000);
  const messages = [
    ...history.map((m) => ({ role: m.role, content: m.text })),
    { role: 'user' as const, content: message },
  ];

  if (ai.provider === 'anthropic' && ai.apiKey && ai.baseUrl && ai.model) {
    const res = await fetchFn(`${ai.baseUrl}/v1/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ai.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model: ai.model, max_tokens: 900, system, messages }),
      signal,
    });
    if (!res.ok) throw new Error(`Anthropic returned ${res.status}`);
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
    };
    return (
      data.content
        ?.filter((c) => c.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text)
        .join('\n') ?? ''
    );
  }

  if (ai.provider === 'gemini' && ai.apiKey && ai.baseUrl && ai.model) {
    const url = `${ai.baseUrl}/v1beta/models/${encodeURIComponent(ai.model)}:generateContent?key=${encodeURIComponent(ai.apiKey)}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        })),
        generationConfig: { maxOutputTokens: 900, responseMimeType: 'application/json' },
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Gemini returned ${res.status}`);
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    return data.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  }

  if (ai.provider === 'openai' && ai.apiKey && ai.baseUrl && ai.model) {
    const res = await fetchFn(`${ai.baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ai.apiKey}`,
      },
      body: JSON.stringify({
        model: ai.model,
        max_tokens: 900,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, ...messages],
      }),
      signal,
    });
    if (!res.ok) throw new Error(`OpenAI returned ${res.status}`);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return data.choices?.[0]?.message?.content ?? '';
  }

  if (ai.provider === 'ollama' && ai.baseUrl && ai.model) {
    const res = await fetchFn(`${ai.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ai.model,
        stream: false,
        format: 'json',
        messages: [{ role: 'system', content: system }, ...messages],
      }),
      signal,
    });
    if (!res.ok) throw new Error(`Ollama returned ${res.status}`);
    const data = (await res.json()) as { message?: { content?: string } };
    return data.message?.content ?? '';
  }

  throw new Error('AI provider not configured');
}

async function synthesizeSpeech(
  tts: TtsProviderConfig,
  text: string,
  voiceOverride: string | undefined,
  fetchFn: AssistantFetch,
): Promise<{ audio: Buffer; contentType: string }> {
  const signal = AbortSignal.timeout(20_000);
  const voice = voiceOverride?.trim() || tts.voice;

  if (tts.provider === 'openai' && tts.apiKey && tts.baseUrl) {
    const res = await fetchFn(`${tts.baseUrl}/v1/audio/speech`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tts.apiKey}`,
      },
      body: JSON.stringify({ model: 'tts-1', voice: voice || 'alloy', input: text }),
      signal,
    });
    if (!res.ok) throw new Error(`OpenAI TTS returned ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg' };
  }

  if (tts.provider === 'elevenlabs' && tts.apiKey && tts.baseUrl) {
    const res = await fetchFn(
      `${tts.baseUrl}/v1/text-to-speech/${encodeURIComponent(voice || tts.voice)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'xi-api-key': tts.apiKey,
          Accept: 'audio/mpeg',
        },
        body: JSON.stringify({ text, model_id: 'eleven_turbo_v2_5' }),
        signal,
      },
    );
    if (!res.ok) throw new Error(`ElevenLabs returned ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/mpeg' };
  }

  if (tts.provider === 'piper' && tts.baseUrl) {
    const res = await fetchFn(tts.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!res.ok) throw new Error(`Piper returned ${res.status}`);
    return { audio: Buffer.from(await res.arrayBuffer()), contentType: 'audio/wav' };
  }

  throw new Error('TTS provider not configured');
}

export function registerAssistantRoutes(
  app: FastifyInstance,
  ctx: AuthContext,
  fetchFn: AssistantFetch = fetch,
): void {
  app.get(
    '/v1/assistant/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      const { ai, tts } = ctx.config;
      return reply.code(200).send({
        enabled: ai.provider !== 'none',
        provider: ai.provider,
        model: ai.provider === 'none' ? null : ai.model,
        streaming: ai.provider !== 'none',
        tts: {
          enabled: tts.provider !== 'none',
          provider: tts.provider,
        },
      });
    },
  );

  app.post(
    '/v1/assistant/chat',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
      }

      const { ai } = ctx.config;
      if (ai.provider === 'none') {
        return reply.code(503).send({
          error: {
            code: 'AI_NOT_CONFIGURED',
            message: 'No AI provider is configured on this relay.',
          },
        });
      }

      const parsed = chatBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid assistant request.',
          },
        });
      }

      const { message, history, context, persona, lang } = parsed.data;
      const system = buildSystemPrompt(persona, lang, context);

      try {
        const raw = await callProvider(ai, system, history, message, fetchFn);
        const result = parseModelJson(raw);
        const payload: AssistantReply = {
          ...result,
          provider: ai.provider,
          model: ai.model,
        };
        return reply.code(200).send(payload);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : String(err), provider: ai.provider },
          'Glance assistant upstream call failed',
        );
        return reply.code(502).send({
          error: {
            code: 'AI_UPSTREAM_ERROR',
            message: 'Could not reach the configured AI provider.',
          },
        });
      }
    },
  );

  // Server-Sent Events streaming endpoint for progressive reply rendering.
  app.post(
    '/v1/assistant/chat/stream',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
      }

      const { ai } = ctx.config;
      if (ai.provider === 'none') {
        return reply.code(503).send({
          error: {
            code: 'AI_NOT_CONFIGURED',
            message: 'No AI provider is configured on this relay.',
          },
        });
      }

      const parsed = chatBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid assistant request.',
          },
        });
      }

      const { message, history, context, persona, lang } = parsed.data;
      const system = buildSystemPrompt(persona, lang, context);

      // Take over the raw socket for SSE, carrying forward headers set by hooks (CORS, helmet).
      reply.hijack();
      const inherited: Record<string, string | number | string[]> = {};
      for (const [name, value] of Object.entries(reply.getHeaders())) {
        if (value !== undefined) inherited[name] = value;
      }
      reply.raw.writeHead(200, {
        ...inherited,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Content-Type-Options': 'nosniff',
      });

      const sendEvent = (event: string, data: unknown) => {
        if (reply.raw.writableEnded) return;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const raw = await callProvider(ai, system, history, message, fetchFn);
        const result = parseModelJson(raw);
        // Emit structured delta chunks by phrase/word so the UI streams smoothly & can speak per sentence.
        const tokens = result.reply.match(/\S+\s*/g) ?? [result.reply];
        for (const tok of tokens) {
          if (reply.raw.destroyed) break;
          sendEvent('delta', { text: tok });
        }
        sendEvent('done', {
          ...result,
          provider: ai.provider,
          model: ai.model,
        });
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : String(err), provider: ai.provider },
          'Glance assistant stream failed',
        );
        sendEvent('error', { code: 'AI_UPSTREAM_ERROR', message: 'Upstream AI call failed.' });
      } finally {
        if (!reply.raw.writableEnded) reply.raw.end();
      }
    },
  );

  // Optional neural TTS endpoint.
  app.post(
    '/v1/assistant/tts',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
      }

      const { tts } = ctx.config;
      if (tts.provider === 'none') {
        return reply.code(503).send({
          error: {
            code: 'TTS_NOT_CONFIGURED',
            message: 'No neural TTS provider is configured on this relay.',
          },
        });
      }

      const parsed = ttsBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid TTS request.',
          },
        });
      }

      try {
        const { audio, contentType } = await synthesizeSpeech(
          tts,
          parsed.data.text,
          parsed.data.voice,
          fetchFn,
        );
        return reply
          .code(200)
          .header('Content-Type', contentType)
          .header('Cache-Control', 'no-store')
          .send(audio);
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : String(err), provider: tts.provider },
          'Glance TTS call failed',
        );
        return reply.code(502).send({
          error: {
            code: 'TTS_UPSTREAM_ERROR',
            message: 'Could not reach the configured TTS provider.',
          },
        });
      }
    },
  );

  // Envelope-encrypted cross-device assistant memory sync (always requires auth).
  app.get(
    '/v1/assistant/memory',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply
          .code(404)
          .send({ error: { code: 'NOT_FOUND', message: 'Account not found.' } });
      }
      const record = await ctx.repo.getAssistantMemory(principal.accountId);
      if (!record) {
        return reply.code(200).send({ memory: null, updatedAt: null });
      }
      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, principal.accountId);
      try {
        const plain = decryptSecret(dek, record.ciphertext, principal.accountId, MEMORY_PURPOSE);
        const memory = JSON.parse(plain.toString('utf8')) as Record<string, unknown>;
        return reply.code(200).send({ memory, updatedAt: record.updatedAt });
      } catch (err) {
        request.log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Glance memory envelope could not be decrypted',
        );
        return reply.code(200).send({ memory: null, updatedAt: null });
      }
    },
  );

  app.put(
    '/v1/assistant/memory',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
      if (!principal) return;

      const parsed = memoryPutSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid memory payload.',
          },
        });
      }

      const plain = Buffer.from(JSON.stringify(parsed.data.memory), 'utf8');
      if (plain.byteLength > MAX_MEMORY_BYTES) {
        return reply.code(413).send({
          error: {
            code: 'PAYLOAD_TOO_LARGE',
            message: 'Assistant memory exceeds 32 KB limit.',
          },
        });
      }

      const account = await ctx.repo.getAccount(principal.accountId);
      if (!account) {
        return reply
          .code(404)
          .send({ error: { code: 'NOT_FOUND', message: 'Account not found.' } });
      }
      const dek = unwrapDek(ctx.config.masterKey, account.wrappedDek, principal.accountId);
      const ciphertext = encryptSecret(dek, plain, principal.accountId, MEMORY_PURPOSE);
      const saved = await ctx.repo.upsertAssistantMemory(principal.accountId, ciphertext);
      return reply.code(200).send({ updatedAt: saved.updatedAt });
    },
  );
}

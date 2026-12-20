import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  type AssistantAttachment,
  type AssistantCitation,
  type AssistantDraft,
  type AssistantFetch,
  actionSchema,
  GEMINI_VOICE_IDS,
  GEMINI_VOICES,
  type GlanceAction,
  mintGeminiLiveToken,
  streamGeminiChat,
  synthesizeGeminiSpeech,
  transcribeGeminiAudio,
} from '../assistant/gemini.js';
import { type AuthContext, authenticateRequest } from '../auth/sessions.js';
import type { AiProviderConfig, TtsProviderConfig } from '../config.js';
import { decryptSecret, encryptSecret, unwrapDek } from '../crypto/envelope.js';
import { newUlid } from '../crypto/ulid.js';

export type { AssistantFetch };

const MEMORY_PURPOSE = 'assistant-memory';
const MAX_MEMORY_BYTES = 128 * 1024;
const MULTIMODAL_BODY_LIMIT = 8 * 1024 * 1024; // 8 MB for images/PDFs/audio clips

const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/json',
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/wav',
]);

const attachmentSchema = z.object({
  mimeType: z
    .string()
    .trim()
    .refine(
      (m) => ALLOWED_ATTACHMENT_MIMES.has(m.toLowerCase()),
      'Unsupported attachment MIME type',
    ),
  data: z.string().min(1).max(6_500_000), // base64 (~4.8 MB binary)
  name: z.string().trim().max(120).optional(),
});

const historyItemSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().trim().min(1).max(3000),
});

const chatBodySchema = z.object({
  message: z.string().trim().min(1).max(4000),
  history: z.array(historyItemSchema).max(24).default([]),
  context: z.string().trim().max(24_000).default(''),
  persona: z.enum(['crisp', 'warm', 'detailed']).default('warm'),
  lang: z.string().trim().max(24).optional(),
  mode: z.enum(['fast', 'deep']).default('fast'),
  webSearch: z.enum(['auto', 'on', 'off']).default('auto'),
  attachments: z.array(attachmentSchema).max(4).default([]),
});

const ttsBodySchema = z.object({
  text: z.string().trim().min(1).max(1200),
  voice: z.string().trim().max(80).optional(),
  persona: z.enum(['crisp', 'warm', 'detailed']).optional(),
});

const transcribeBodySchema = z.object({
  audioBase64: z.string().min(16).max(6_500_000),
  mimeType: z
    .string()
    .trim()
    .refine(
      (m) => /^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a)/i.test(m.split(';')[0]?.trim() ?? ''),
      'Unsupported audio MIME type',
    ),
  lang: z.string().trim().max(24).optional(),
});

const liveTokenBodySchema = z.object({
  voice: z.string().trim().max(40).optional(),
  persona: z.enum(['crisp', 'warm', 'detailed']).default('warm'),
  lang: z.string().trim().max(24).optional(),
  context: z.string().trim().max(16_000).default(''),
});

const localConfigSchema = z.object({
  geminiApiKey: z.string().trim().max(200).optional(),
  clear: z.boolean().optional(),
  model: z.string().trim().max(100).optional(),
  proModel: z.string().trim().max(100).optional(),
  voice: z.string().trim().max(40).optional(),
  verify: z.boolean().default(false),
});

const memoryPutSchema = z.object({
  memory: z.record(z.unknown()),
});

export interface AssistantReply {
  readonly reply: string;
  readonly spoken: string;
  readonly actions: ReadonlyArray<GlanceAction>;
  readonly provider: AiProviderConfig['provider'];
  readonly model: string | null;
  readonly citations?: ReadonlyArray<AssistantCitation>;
  readonly searchQueries?: ReadonlyArray<string>;
  readonly drafts?: ReadonlyArray<AssistantDraft>;
  readonly followUps?: ReadonlyArray<string>;
  readonly grounded?: boolean;
}

const PERSONA_GUIDANCE: Record<'crisp' | 'warm' | 'detailed', string> = {
  crisp:
    'Style: CRISP — ultra-short, sharp, witty, FRIDAY-style (1-2 sentences when possible, zero filler).',
  warm: 'Style: WARM — friendly, conversational, concise, helpful (1-3 sentences unless asked for a briefing or deep analysis).',
  detailed:
    'Style: DETAILED — thorough, clear, well-structured, including helpful context, breakdowns, and follow-up suggestions.',
};

function buildSystemPrompt(
  persona: 'crisp' | 'warm' | 'detailed',
  lang: string | undefined,
  context: string,
  forNonGeminiJson = false,
): string {
  const langLine =
    lang && lang !== 'auto'
      ? `Language: Respond in ${lang} unless the user writes in another language.`
      : 'Language: Match the language of the user message.';
  const jsonRule = forNonGeminiJson
    ? `\n- Always respond with ONLY a single valid JSON object (no markdown fences) matching:
  {"reply":"written text for the chat bubble","spoken":"short natural phrasing for voice synthesis","actions":[{"type":"...","target":"optional"}]}`
    : '';
  const base = `You are Glance, the user's personal AI chief of staff and assistant inside DayFlow — inspired by FRIDAY from Iron Man.
${PERSONA_GUIDANCE[persona]}
${langLine}
You have full awareness of the user's current DayFlow board, weather, headlines, focused story, anomalies, markets (unless Privacy Curtain is active), active scenario, saved items, satellites, structured tasks, daily agenda (including connected Google Calendar events & unread Gmail metadata), long-term personal memory facts, notes, routines, timers, and learned usage patterns provided in the context.

Rules:
- Be proactively helpful like a true executive personal assistant: anticipate needs, connect dots across tasks, calendar, news, and memory facts.
- Never invent URLs or private data. For "open_site" / "pin_site", set "target" to the site/service name.
- For "create_watch", set "target" to "Name | Kind | Mode" (e.g. "Tokyo flights | Markets | Daily brief").
- For "add_task", set "target" to "Title | due | priority (low|normal|high) | tag | recurrence (none|daily|weekdays|weekly)".
- For "add_agenda_event", set "target" to "Title | start (YYYY-MM-DD HH:MM or ISO) | durationMinutes | location".
- For "save_fact", set "target" to "Category | Concise personal fact".
- For "add_note", set "target" to the note text.
- For "run_routine", set "target" to the routine name.
- If Privacy Curtain is active, do not repeat masked financial values, email subjects, or private satellite names.${jsonRule}

Available action types:
open_orbit, explore_current, go_home, next_orbit, prev_orbit, open_site, pin_site, switch_scenario (personal|work|school|all), set_appearance (mixed|light|dark), set_preset (orient|focus|essential), toggle_ticker (on|off|toggle), toggle_privacy (on|off|toggle), refresh, open_brief, open_tune, open_interests, open_satellites, open_scenarios, open_saved, open_markets, open_search, open_city_picker, open_alerts, open_new_watch, create_watch, open_board, open_account, save_current, mute_orbit, set_timer, cancel_timer, add_note, run_routine, create_routine, summarize_story, set_city, set_voice (on|off), add_task, complete_task, delete_task, add_agenda_event, delete_agenda_event, save_fact, forget_fact, create_draft, sync_google_calendar, check_gmail_inbox.`;
  return context ? `${base}\n\nCurrent user context:\n${context}` : base;
}

function parseModelJson(raw: string): {
  reply: string;
  spoken: string;
  actions: Array<GlanceAction>;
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
        ? obj.reply.trim().slice(0, 4000)
        : trimmed.slice(0, 4000);
    const spoken =
      typeof obj.spoken === 'string' && obj.spoken.trim()
        ? obj.spoken.trim().slice(0, 800)
        : reply.slice(0, 800);
    const actions: Array<GlanceAction> = [];
    if (Array.isArray(obj.actions)) {
      for (const item of obj.actions.slice(0, 10)) {
        const parsed = actionSchema.safeParse(item);
        if (parsed.success) actions.push(parsed.data);
      }
    }
    return { reply, spoken, actions };
  } catch {
    const fallback = trimmed.slice(0, 4000) || 'Done.';
    return { reply: fallback, spoken: fallback.slice(0, 800), actions: [] };
  }
}

async function callNonGeminiProvider(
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
  ai: AiProviderConfig,
  text: string,
  voiceOverride: string | undefined,
  persona: 'crisp' | 'warm' | 'detailed' | undefined,
  fetchFn: AssistantFetch,
): Promise<{ audio: Buffer; contentType: string }> {
  const signal = AbortSignal.timeout(20_000);
  const voice = voiceOverride?.trim() || tts.voice;

  if (tts.provider === 'gemini' && tts.apiKey && tts.baseUrl) {
    return synthesizeGeminiSpeech({
      baseUrl: tts.baseUrl,
      apiKey: tts.apiKey,
      model: ai.ttsModel || 'gemini-2.5-flash-preview-tts',
      text,
      voice: voice || 'Kore',
      persona,
      fetchFn,
    });
  }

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
  // Localhost-only in-memory runtime Gemini override (never enabled on non-loopback binds).
  let localOverride: { ai: AiProviderConfig; tts: TtsProviderConfig } | null = null;

  function effectiveAi(): AiProviderConfig {
    return localOverride?.ai ?? ctx.config.ai;
  }

  function effectiveTts(): TtsProviderConfig {
    if (localOverride?.tts) return localOverride.tts;
    if (ctx.config.tts.provider !== 'none') return ctx.config.tts;
    // When Gemini AI is configured via env, automatically enable Gemini native HD TTS too.
    const ai = effectiveAi();
    if (ai.provider === 'gemini' && ai.apiKey && ai.baseUrl) {
      return {
        provider: 'gemini',
        apiKey: ai.apiKey,
        baseUrl: ai.baseUrl,
        voice: 'Kore',
      };
    }
    return ctx.config.tts;
  }

  async function checkAiQuota(
    kind: 'chat' | 'stream' | 'tts' | 'live' | 'stt',
    accountId: string | null,
  ): Promise<{ allowed: boolean; code?: string; message?: string }> {
    if (!ctx.telemetry || !ctx.adminRepo) return { allowed: true };
    const settings = await ctx.telemetry.getSettings();
    const gov = settings.aiGovernance;
    if (kind === 'tts' && !gov.ttsEnabled) {
      return {
        allowed: false,
        code: 'TTS_DISABLED',
        message: 'Neural TTS has been paused by the system administrator.',
      };
    }
    if (kind !== 'tts' && !gov.enabled) {
      return {
        allowed: false,
        code: 'AI_DISABLED',
        message: 'Glance AI assistant has been paused by the system administrator.',
      };
    }
    if (gov.globalDailyLimit > 0) {
      const globalToday = await ctx.adminRepo.countAiCallsToday();
      if (globalToday >= gov.globalDailyLimit) {
        return {
          allowed: false,
          code: 'AI_GLOBAL_QUOTA_EXCEEDED',
          message: 'Daily global Glance AI quota reached. Please try again tomorrow.',
        };
      }
    }
    if (accountId && gov.perUserDailyLimit > 0) {
      const userToday = await ctx.adminRepo.countAiCallsToday(accountId);
      if (userToday >= gov.perUserDailyLimit) {
        return {
          allowed: false,
          code: 'AI_USER_QUOTA_EXCEEDED',
          message: 'Your daily Glance AI call quota has been reached.',
        };
      }
    }
    return { allowed: true };
  }

  app.get(
    '/v1/assistant/status',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (_request, reply) => {
      const ai = effectiveAi();
      const tts = effectiveTts();
      const runtime = ctx.telemetry ? await ctx.telemetry.getSettings() : null;
      const aiEnabled = ai.provider !== 'none' && (runtime?.aiGovernance.enabled ?? true);
      const ttsEnabled = tts.provider !== 'none' && (runtime?.aiGovernance.ttsEnabled ?? true);
      const isGemini = aiEnabled && ai.provider === 'gemini';
      return reply.code(200).send({
        enabled: aiEnabled,
        provider: ai.provider,
        model: ai.provider === 'none' ? null : ai.model,
        proModel: isGemini ? ai.proModel : null,
        streaming: aiEnabled,
        localSetupAllowed: ctx.config.isLocalOnlyBind,
        localOverrideActive: localOverride !== null,
        capabilities: {
          liveVoice: isGemini && Boolean(ai.liveModel),
          stt: isGemini,
          vision: isGemini,
          searchGrounding: isGemini && ai.searchGrounding,
          deepMode: isGemini && Boolean(ai.proModel),
          functionCalling: isGemini,
        },
        tts: {
          enabled: ttsEnabled,
          provider: tts.provider,
          ...(tts.provider === 'gemini'
            ? { voice: tts.voice || 'Kore', voices: GEMINI_VOICES }
            : {}),
        },
      });
    },
  );

  // Localhost-only setup helper for connecting Gemini without editing .env manually.
  app.post(
    '/v1/assistant/config/local',
    { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } },
    async (request, reply) => {
      if (!ctx.config.isLocalOnlyBind) {
        return reply.code(403).send({
          error: {
            code: 'LOCAL_ONLY_FEATURE',
            message:
              'In-app Gemini key configuration is only allowed when the relay binds to localhost.',
          },
        });
      }
      const parsed = localConfigSchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid local setup payload.',
          },
        });
      }
      if (parsed.data.clear) {
        localOverride = null;
        return reply
          .code(200)
          .send({ configured: ctx.config.ai.provider !== 'none', cleared: true });
      }
      const apiKey = parsed.data.geminiApiKey?.trim();
      if (!apiKey || apiKey.length < 16) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_API_KEY',
            message: 'Please provide a valid Gemini API key.',
          },
        });
      }
      const baseUrl = 'https://generativelanguage.googleapis.com';
      if (parsed.data.verify) {
        try {
          const check = await fetchFn(`${baseUrl}/v1beta/models?pageSize=1`, {
            headers: { 'x-goog-api-key': apiKey },
            signal: AbortSignal.timeout(10_000),
          });
          if (!check.ok) {
            return reply.code(400).send({
              error: {
                code: 'GEMINI_KEY_INVALID',
                message: `Gemini API key check failed (HTTP ${check.status}).`,
              },
            });
          }
        } catch {
          return reply.code(502).send({
            error: {
              code: 'GEMINI_UNREACHABLE',
              message: 'Could not reach Gemini API to verify key.',
            },
          });
        }
      }

      const voice =
        parsed.data.voice && GEMINI_VOICE_IDS.has(parsed.data.voice) ? parsed.data.voice : 'Kore';
      localOverride = {
        ai: {
          provider: 'gemini',
          apiKey,
          baseUrl,
          model: parsed.data.model || 'gemini-2.5-flash',
          proModel: parsed.data.proModel || 'gemini-2.5-pro',
          liveModel: 'gemini-2.5-flash-native-audio-preview-12-2025',
          ttsModel: 'gemini-2.5-flash-preview-tts',
          searchGrounding: true,
        },
        tts: {
          provider: 'gemini',
          apiKey,
          baseUrl,
          voice,
        },
      };
      return reply.code(200).send({
        configured: true,
        provider: 'gemini',
        model: localOverride.ai.model,
        proModel: localOverride.ai.proModel,
        voice,
      });
    },
  );

  app.post(
    '/v1/assistant/chat',
    {
      bodyLimit: MULTIMODAL_BODY_LIMIT,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      let accountId: string | null = null;
      let deviceId: string | null = null;
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
        accountId = principal.accountId;
        deviceId = principal.deviceId;
      }

      const ai = effectiveAi();
      if (ai.provider === 'none') {
        return reply.code(503).send({
          error: {
            code: 'AI_NOT_CONFIGURED',
            message: 'No AI provider is configured on this relay.',
          },
        });
      }

      const quota = await checkAiQuota('chat', accountId);
      if (!quota.allowed) {
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'chat',
              provider: ai.provider,
              model: ai.model,
              status: 'quota_exceeded',
              durationMs: 0,
              inputChars: 0,
              outputChars: 0,
              estTokens: 0,
              actionCount: 0,
              errorCode: quota.code ?? 'QUOTA_EXCEEDED',
            })
            .catch(() => {});
        }
        return reply.code(429).send({
          error: {
            code: quota.code ?? 'QUOTA_EXCEEDED',
            message: quota.message ?? 'Quota exceeded.',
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

      const { message, history, context, persona, lang, mode, webSearch, attachments } =
        parsed.data;
      const startMs = performance.now();
      const inputChars =
        context.length + message.length + history.reduce((a, h) => a + h.text.length, 0);

      try {
        let payload: AssistantReply;
        if (ai.provider === 'gemini') {
          const system = buildSystemPrompt(persona, lang, context, false);
          const gemRes = await streamGeminiChat({
            ai,
            system,
            history,
            message,
            attachments: attachments as ReadonlyArray<AssistantAttachment>,
            mode,
            webSearch,
            persona,
            fetchFn,
          });
          payload = {
            reply: gemRes.reply,
            spoken: gemRes.spoken,
            actions: gemRes.actions,
            citations: gemRes.citations,
            searchQueries: gemRes.searchQueries,
            drafts: gemRes.drafts,
            followUps: gemRes.followUps,
            grounded: gemRes.grounded,
            provider: 'gemini',
            model: gemRes.model,
          };
        } else {
          const system = buildSystemPrompt(persona, lang, context, true);
          const raw = await callNonGeminiProvider(ai, system, history, message, fetchFn);
          const result = parseModelJson(raw);
          payload = {
            ...result,
            provider: ai.provider,
            model: ai.model,
          };
        }

        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        const outputChars = payload.reply.length;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'chat',
              provider: ai.provider,
              model: payload.model,
              status: 'ok',
              durationMs,
              inputChars,
              outputChars,
              estTokens: Math.max(1, Math.round((inputChars + outputChars) / 4)),
              actionCount: payload.actions.length,
              errorCode: null,
            })
            .catch(() => {});
        }
        return reply.code(200).send(payload);
      } catch (err) {
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'chat',
              provider: ai.provider,
              model: ai.model,
              status: 'error',
              durationMs,
              inputChars,
              outputChars: 0,
              estTokens: 0,
              actionCount: 0,
              errorCode: 'AI_UPSTREAM_ERROR',
            })
            .catch(() => {});
        }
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

  // Server-Sent Events streaming endpoint (true token-by-token streaming for Gemini!).
  app.post(
    '/v1/assistant/chat/stream',
    {
      bodyLimit: MULTIMODAL_BODY_LIMIT,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      let accountId: string | null = null;
      let deviceId: string | null = null;
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
        accountId = principal.accountId;
        deviceId = principal.deviceId;
      }

      const ai = effectiveAi();
      if (ai.provider === 'none') {
        return reply.code(503).send({
          error: {
            code: 'AI_NOT_CONFIGURED',
            message: 'No AI provider is configured on this relay.',
          },
        });
      }

      const quota = await checkAiQuota('stream', accountId);
      if (!quota.allowed) {
        return reply.code(429).send({
          error: {
            code: quota.code ?? 'QUOTA_EXCEEDED',
            message: quota.message ?? 'Quota exceeded.',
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

      const { message, history, context, persona, lang, mode, webSearch, attachments } =
        parsed.data;
      const startMs = performance.now();
      const inputChars =
        context.length + message.length + history.reduce((a, h) => a + h.text.length, 0);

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
        if (reply.raw.writableEnded || reply.raw.destroyed) return;
        reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        let donePayload: AssistantReply;

        if (ai.provider === 'gemini') {
          const system = buildSystemPrompt(persona, lang, context, false);
          const gemRes = await streamGeminiChat({
            ai,
            system,
            history,
            message,
            attachments: attachments as ReadonlyArray<AssistantAttachment>,
            mode,
            webSearch,
            persona,
            fetchFn,
            onDelta: (chunk) => {
              if (chunk) sendEvent('delta', { text: chunk });
            },
          });
          donePayload = {
            reply: gemRes.reply,
            spoken: gemRes.spoken,
            actions: gemRes.actions,
            citations: gemRes.citations,
            searchQueries: gemRes.searchQueries,
            drafts: gemRes.drafts,
            followUps: gemRes.followUps,
            grounded: gemRes.grounded,
            provider: 'gemini',
            model: gemRes.model,
          };
        } else {
          const system = buildSystemPrompt(persona, lang, context, true);
          const raw = await callNonGeminiProvider(ai, system, history, message, fetchFn);
          const result = parseModelJson(raw);
          const tokens = result.reply.match(/\S+\s*/g) ?? [result.reply];
          for (const tok of tokens) {
            if (reply.raw.destroyed) break;
            sendEvent('delta', { text: tok });
          }
          donePayload = {
            ...result,
            provider: ai.provider,
            model: ai.model,
          };
        }

        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        const outputChars = donePayload.reply.length;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'stream',
              provider: ai.provider,
              model: donePayload.model,
              status: 'ok',
              durationMs,
              inputChars,
              outputChars,
              estTokens: Math.max(1, Math.round((inputChars + outputChars) / 4)),
              actionCount: donePayload.actions.length,
              errorCode: null,
            })
            .catch(() => {});
        }
        sendEvent('done', donePayload);
      } catch (err) {
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'stream',
              provider: ai.provider,
              model: ai.model,
              status: 'error',
              durationMs,
              inputChars,
              outputChars: 0,
              estTokens: 0,
              actionCount: 0,
              errorCode: 'AI_UPSTREAM_ERROR',
            })
            .catch(() => {});
        }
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

  // Neural TTS endpoint (supports Gemini Native HD TTS, OpenAI, ElevenLabs, Piper).
  app.post(
    '/v1/assistant/tts',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      let accountId: string | null = null;
      let deviceId: string | null = null;
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
        accountId = principal.accountId;
        deviceId = principal.deviceId;
      }

      const tts = effectiveTts();
      const ai = effectiveAi();
      if (tts.provider === 'none') {
        return reply.code(503).send({
          error: {
            code: 'TTS_NOT_CONFIGURED',
            message: 'No neural TTS provider is configured on this relay.',
          },
        });
      }

      const quota = await checkAiQuota('tts', accountId);
      if (!quota.allowed) {
        return reply.code(429).send({
          error: {
            code: quota.code ?? 'QUOTA_EXCEEDED',
            message: quota.message ?? 'Quota exceeded.',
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

      const startMs = performance.now();
      try {
        const { audio, contentType } = await synthesizeSpeech(
          tts,
          ai,
          parsed.data.text,
          parsed.data.voice,
          parsed.data.persona,
          fetchFn,
        );
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'tts',
              provider: tts.provider,
              model: parsed.data.voice || tts.voice || 'default',
              status: 'ok',
              durationMs,
              inputChars: parsed.data.text.length,
              outputChars: audio.byteLength,
              estTokens: Math.max(1, Math.round(parsed.data.text.length / 4)),
              actionCount: 0,
              errorCode: null,
            })
            .catch(() => {});
        }
        return reply
          .code(200)
          .header('Content-Type', contentType)
          .header('Cache-Control', 'no-store')
          .send(audio);
      } catch (err) {
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'tts',
              provider: tts.provider,
              model: tts.voice || 'default',
              status: 'error',
              durationMs,
              inputChars: parsed.data.text.length,
              outputChars: 0,
              estTokens: 0,
              actionCount: 0,
              errorCode: 'TTS_UPSTREAM_ERROR',
            })
            .catch(() => {});
        }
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

  // Gemini Audio Transcription (STT fallback for browsers without Web Speech API or noisy rooms).
  app.post(
    '/v1/assistant/transcribe',
    {
      bodyLimit: MULTIMODAL_BODY_LIMIT,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      let accountId: string | null = null;
      let deviceId: string | null = null;
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
        accountId = principal.accountId;
        deviceId = principal.deviceId;
      }

      const ai = effectiveAi();
      if (ai.provider !== 'gemini' || !ai.apiKey || !ai.baseUrl || !ai.model) {
        return reply.code(503).send({
          error: {
            code: 'STT_NOT_CONFIGURED',
            message: 'Gemini audio transcription requires DAYFLOW_AI_PROVIDER=gemini.',
          },
        });
      }

      const quota = await checkAiQuota('stt', accountId);
      if (!quota.allowed) {
        return reply.code(429).send({
          error: {
            code: quota.code ?? 'QUOTA_EXCEEDED',
            message: quota.message ?? 'Quota exceeded.',
          },
        });
      }

      const parsed = transcribeBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid audio transcription payload.',
          },
        });
      }

      const startMs = performance.now();
      try {
        const text = await transcribeGeminiAudio({
          baseUrl: ai.baseUrl,
          apiKey: ai.apiKey,
          model: ai.model,
          audioBase64: parsed.data.audioBase64,
          mimeType: parsed.data.mimeType.split(';')[0]?.trim() || 'audio/webm',
          lang: parsed.data.lang,
          fetchFn,
        });
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'stt',
              provider: 'gemini',
              model: ai.model,
              status: 'ok',
              durationMs,
              inputChars: parsed.data.audioBase64.length,
              outputChars: text.length,
              estTokens: Math.max(1, Math.round(text.length / 4)),
              actionCount: 0,
              errorCode: null,
            })
            .catch(() => {});
        }
        return reply.code(200).send({ text, durationMs });
      } catch (err) {
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'stt',
              provider: 'gemini',
              model: ai.model,
              status: 'error',
              durationMs,
              inputChars: parsed.data.audioBase64.length,
              outputChars: 0,
              estTokens: 0,
              actionCount: 0,
              errorCode: 'STT_UPSTREAM_ERROR',
            })
            .catch(() => {});
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Glance Gemini STT call failed',
        );
        return reply.code(502).send({
          error: {
            code: 'STT_UPSTREAM_ERROR',
            message: 'Could not transcribe audio via Gemini.',
          },
        });
      }
    },
  );

  // Mint short-lived ephemeral token for direct browser Gemini Live real-time voice sessions.
  app.post(
    '/v1/assistant/live/token',
    { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } },
    async (request, reply) => {
      let accountId: string | null = null;
      let deviceId: string | null = null;
      if (!ctx.config.isLocalOnlyBind) {
        const principal = await authenticateRequest(ctx, request, reply, { allowPending: false });
        if (!principal) return;
        accountId = principal.accountId;
        deviceId = principal.deviceId;
      }

      const ai = effectiveAi();
      if (ai.provider !== 'gemini' || !ai.apiKey || !ai.baseUrl || !ai.liveModel) {
        return reply.code(503).send({
          error: {
            code: 'LIVE_NOT_CONFIGURED',
            message: 'Gemini Live voice requires DAYFLOW_AI_PROVIDER=gemini.',
          },
        });
      }

      const quota = await checkAiQuota('live', accountId);
      if (!quota.allowed) {
        return reply.code(429).send({
          error: {
            code: quota.code ?? 'QUOTA_EXCEEDED',
            message: quota.message ?? 'Quota exceeded.',
          },
        });
      }

      const parsed = liveTokenBodySchema.safeParse(request.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: 'INVALID_REQUEST',
            message: parsed.error.issues[0]?.message ?? 'Invalid Live session request.',
          },
        });
      }

      const { voice, persona, lang, context } = parsed.data;
      const systemInstruction = `${buildSystemPrompt(persona, lang, context, false)}

Voice Call Mode instructions:
- You are in a live, real-time spoken voice conversation. Keep answers crisp, natural, and conversational (avoid reading raw Markdown syntax, URLs, or long bullet lists aloud).
- Use the declared tools whenever the user asks you to control DayFlow, add tasks, schedule events, remember facts, or set timers, then confirm briefly in natural speech.`;

      const startMs = performance.now();
      try {
        const live = await mintGeminiLiveToken({
          baseUrl: ai.baseUrl,
          apiKey: ai.apiKey,
          liveModel: ai.liveModel,
          voice: voice || effectiveTts().voice || 'Kore',
          systemInstruction,
          fetchFn,
        });
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'live',
              provider: 'gemini',
              model: ai.liveModel,
              status: 'ok',
              durationMs,
              inputChars: systemInstruction.length,
              outputChars: 0,
              estTokens: Math.max(1, Math.round(systemInstruction.length / 4)),
              actionCount: 0,
              errorCode: null,
            })
            .catch(() => {});
        }
        return reply.code(200).send({
          ...live,
          systemInstruction,
        });
      } catch (err) {
        const durationMs = Math.round((performance.now() - startMs) * 100) / 100;
        if (ctx.telemetry) {
          void ctx.telemetry
            .recordAiUsage({
              id: newUlid(),
              accountId,
              deviceId,
              kind: 'live',
              provider: 'gemini',
              model: ai.liveModel,
              status: 'error',
              durationMs,
              inputChars: systemInstruction.length,
              outputChars: 0,
              estTokens: 0,
              actionCount: 0,
              errorCode: 'LIVE_TOKEN_ERROR',
            })
            .catch(() => {});
        }
        request.log.warn(
          { err: err instanceof Error ? err.message : String(err) },
          'Glance Gemini Live token mint failed',
        );
        return reply.code(502).send({
          error: {
            code: 'LIVE_TOKEN_ERROR',
            message: 'Could not start Gemini Live voice session.',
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
    {
      bodyLimit: 192 * 1024,
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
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
            message: 'Assistant memory exceeds 128 KB limit.',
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

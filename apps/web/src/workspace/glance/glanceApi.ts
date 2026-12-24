import type {
  GlanceCitation,
  GlanceDraft,
  GlanceExternalProposal,
  GlanceMessage,
  GlanceModelMode,
  GlancePersona,
  GlanceVoiceEngine,
  GlanceWebSearchMode,
} from './glanceStore';

export interface GlanceActionPayload {
  readonly type: string;
  readonly target?: string;
}

export interface GlanceAttachmentInput {
  readonly name: string;
  readonly mimeType: string;
  readonly data: string; // base64
}

export interface GlanceRelayStatus {
  readonly checked: boolean;
  readonly enabled: boolean;
  readonly provider: string;
  readonly model: string | null;
  readonly proModel: string | null;
  readonly streaming: boolean;
  readonly ttsEnabled: boolean;
  readonly ttsVoice: string;
  readonly liveVoice: boolean;
  readonly stt: boolean;
  readonly vision: boolean;
  readonly searchGrounding: boolean;
  readonly deepMode: boolean;
  readonly localSetupAllowed: boolean;
  readonly localOverrideActive: boolean;
}

export interface GoogleIntegrationStatus {
  readonly checked: boolean;
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
  readonly calendar: boolean;
  readonly gmail: boolean;
}

export interface GlanceStreamResult {
  readonly text: string;
  readonly spoken?: string;
  readonly model?: string;
  readonly actions: readonly GlanceActionPayload[];
  readonly externalProposals: readonly GlanceExternalProposal[];
  readonly citations: readonly GlanceCitation[];
  readonly searchQueries: readonly string[];
  readonly drafts: readonly GlanceDraft[];
  readonly followUps: readonly string[];
  readonly grounded: boolean;
  readonly completed: boolean;
}

export const INITIAL_RELAY_STATUS: GlanceRelayStatus = {
  checked: false,
  enabled: false,
  provider: 'local',
  model: null,
  proModel: null,
  streaming: false,
  ttsEnabled: false,
  ttsVoice: 'Kore',
  liveVoice: false,
  stt: false,
  vision: false,
  searchGrounding: false,
  deepMode: false,
  localSetupAllowed: false,
  localOverrideActive: false,
};

export const INITIAL_GOOGLE_STATUS: GoogleIntegrationStatus = {
  checked: false,
  configured: false,
  connected: false,
  email: null,
  calendar: false,
  gmail: false,
};

export async function probeGlanceRelay(): Promise<GlanceRelayStatus> {
  try {
    const res = await fetch('/v1/assistant/status', { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return { ...INITIAL_RELAY_STATUS, checked: true };
    const data = (await res.json()) as Record<string, unknown>;
    const caps =
      data['capabilities'] && typeof data['capabilities'] === 'object'
        ? (data['capabilities'] as Record<string, unknown>)
        : {};
    const tts =
      data['tts'] && typeof data['tts'] === 'object'
        ? (data['tts'] as Record<string, unknown>)
        : {};
    return {
      checked: true,
      enabled: Boolean(data['enabled']),
      provider: typeof data['provider'] === 'string' ? data['provider'] : 'local',
      model: typeof data['model'] === 'string' ? data['model'] : null,
      proModel: typeof data['proModel'] === 'string' ? data['proModel'] : null,
      streaming: Boolean(data['streaming']),
      ttsEnabled: Boolean(tts['enabled']),
      ttsVoice: typeof tts['voice'] === 'string' ? tts['voice'] : 'Kore',
      liveVoice: Boolean(caps['liveVoice']),
      stt: Boolean(caps['stt']),
      vision: Boolean(caps['vision']),
      searchGrounding: Boolean(caps['searchGrounding']),
      deepMode: Boolean(caps['deepMode']),
      localSetupAllowed: Boolean(data['localSetupAllowed']),
      localOverrideActive: Boolean(data['localOverrideActive']),
    };
  } catch {
    return { ...INITIAL_RELAY_STATUS, checked: true };
  }
}

export async function probeGoogleIntegration(
  accessToken: string | null,
): Promise<GoogleIntegrationStatus> {
  try {
    const { relayClient } = await import('../api/relayClient');
    const data = await relayClient.get<Record<string, unknown>>('/v1/integrations/google/status', {
      signal: AbortSignal.timeout(4000),
      skipAuthRefresh: !accessToken,
    });
    return {
      checked: true,
      configured: Boolean(data['configured']),
      connected: Boolean(data['connected']),
      email: typeof data['email'] === 'string' ? data['email'] : null,
      calendar: Boolean(data['calendar']),
      gmail: Boolean(data['gmail']),
    };
  } catch {
    return { ...INITIAL_GOOGLE_STATUS, checked: true };
  }
}

function parseActions(raw: unknown): GlanceActionPayload[] {
  if (!Array.isArray(raw)) return [];
  const out: GlanceActionPayload[] = [];
  for (const item of raw.slice(0, 10)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj['type'] !== 'string' || !obj['type'].trim()) continue;
    out.push({
      type: obj['type'].trim(),
      ...(typeof obj['target'] === 'string' && obj['target'].trim()
        ? { target: obj['target'].trim() }
        : {}),
    });
  }
  return out;
}

function parseCitations(raw: unknown): GlanceCitation[] {
  if (!Array.isArray(raw)) return [];
  const out: GlanceCitation[] = [];
  for (const item of raw.slice(0, 6)) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Record<string, unknown>;
    if (typeof c['url'] !== 'string' || !/^https:\/\//i.test(c['url'])) continue;
    out.push({
      title: typeof c['title'] === 'string' ? c['title'].slice(0, 120) : 'Source',
      url: c['url'],
      domain: typeof c['domain'] === 'string' ? c['domain'].slice(0, 80) : 'web',
    });
  }
  return out;
}

function parseDrafts(raw: unknown): GlanceDraft[] {
  if (!Array.isArray(raw)) return [];
  const out: GlanceDraft[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const d = item as Record<string, unknown>;
    if (typeof d['body'] !== 'string' || !d['body'].trim()) continue;
    const kind = d['kind'] === 'email' || d['kind'] === 'message' ? d['kind'] : 'note';
    out.push({
      kind,
      subject: typeof d['subject'] === 'string' ? d['subject'].slice(0, 160) : 'Draft',
      body: d['body'].slice(0, 2400),
    });
  }
  return out;
}

function parseExternalProposals(raw: unknown): GlanceExternalProposal[] {
  if (!Array.isArray(raw)) return [];
  const out: GlanceExternalProposal[] = [];
  for (const item of raw.slice(0, 4)) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Record<string, unknown>;
    if (
      typeof p['id'] !== 'string' ||
      typeof p['version'] !== 'number' ||
      (p['kind'] !== 'send_email' &&
        p['kind'] !== 'triage_email' &&
        p['kind'] !== 'calendar_write') ||
      (p['provider'] !== 'google' && p['provider'] !== 'microsoft' && p['provider'] !== 'imap') ||
      !p['payload'] ||
      typeof p['payload'] !== 'object'
    ) {
      continue;
    }
    const st = p['status'];
    const status: GlanceExternalProposal['status'] =
      st === 'executing' ||
      st === 'succeeded' ||
      st === 'failed' ||
      st === 'unknown' ||
      st === 'cancelled'
        ? st
        : 'pending';
    out.push({
      id: p['id'],
      version: p['version'],
      kind: p['kind'],
      provider: p['provider'],
      payload: p['payload'] as Record<string, unknown>,
      status,
      expiresAt: typeof p['expiresAt'] === 'number' ? p['expiresAt'] : Date.now() + 900_000,
      ...(typeof p['resultSummary'] === 'string' ? { resultSummary: p['resultSummary'] } : {}),
      ...(typeof p['errorMessage'] === 'string' ? { errorMessage: p['errorMessage'] } : {}),
    });
  }
  return out;
}

function parseStringList(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
    .map((x) => x.trim().slice(0, 120))
    .slice(0, max);
}

export async function streamGlanceChat(params: {
  readonly message: string;
  readonly history: readonly GlanceMessage[];
  readonly context: string;
  readonly persona: GlancePersona;
  readonly lang?: string;
  readonly mode: GlanceModelMode;
  readonly webSearch: GlanceWebSearchMode;
  readonly hasHubContext: boolean;
  readonly privacyCurtain: boolean;
  readonly attachments?: readonly GlanceAttachmentInput[];
  readonly accessToken: string | null;
  readonly signal: AbortSignal;
  readonly onDelta: (accumulated: string) => void;
}): Promise<GlanceStreamResult | null> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
    // Under Privacy Curtain, never transmit prior history, Hub context, attachments, or web search requests.
    const safeHistory = params.privacyCurtain
      ? []
      : params.history.slice(-14).map((m) => ({ role: m.role, text: m.text }));
    const safeAttachments = params.privacyCurtain ? [] : (params.attachments ?? []).slice(0, 4);
    const res = await fetch('/v1/assistant/chat/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: params.message,
        history: safeHistory,
        context: params.context,
        persona: params.persona,
        lang: params.lang || 'auto',
        mode: params.mode,
        webSearch: params.privacyCurtain ? 'off' : params.webSearch,
        hasHubContext: params.privacyCurtain ? false : params.hasHubContext,
        privacyCurtain: params.privacyCurtain,
        attachments: safeAttachments,
      }),
      signal: params.signal,
    });
    if (!res.ok || !res.body) return null;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let acc = '';
    let spoken: string | undefined;
    let model: string | undefined;
    let actions: GlanceActionPayload[] = [];
    let externalProposals: GlanceExternalProposal[] = [];
    let citations: GlanceCitation[] = [];
    let searchQueries: string[] = [];
    let drafts: GlanceDraft[] = [];
    let followUps: string[] = [];
    let grounded = false;
    let completed = false;

    const processFrame = (frame: string): void => {
      const ev = /^event:\s*(.+)$/m.exec(frame)?.[1]?.trim();
      const dataLine = /^data:\s*(.+)$/m.exec(frame)?.[1]?.trim();
      if (!dataLine) return;
      try {
        const payload = JSON.parse(dataLine) as Record<string, unknown>;
        if (ev === 'delta' && typeof payload['text'] === 'string') {
          acc += payload['text'];
          params.onDelta(acc);
        } else if (ev === 'done') {
          completed = true;
          if (typeof payload['reply'] === 'string' && payload['reply'].trim()) {
            acc = payload['reply'];
          }
          if (typeof payload['spoken'] === 'string') spoken = payload['spoken'];
          if (typeof payload['model'] === 'string') model = payload['model'];
          actions = parseActions(payload['actions']);
          externalProposals = parseExternalProposals(payload['externalProposals']);
          citations = parseCitations(payload['citations']);
          searchQueries = parseStringList(payload['searchQueries'], 6);
          drafts = parseDrafts(payload['drafts']);
          followUps = parseStringList(payload['followUps'], 4);
          grounded = Boolean(payload['grounded'] || citations.length > 0);
        }
      } catch {
        // ignore malformed SSE frame
      }
    };

    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
      const frames = buf.split('\n\n');
      buf = frames.pop() ?? '';
      for (const frame of frames) processFrame(frame);
    }
    if (buf.trim()) processFrame(buf);

    if (!acc) return null;
    // Security & reliability guardrail: if the stream disconnected before `done`, do NOT treat
    // partial output as actionable (strip actions/drafts).
    return {
      text: acc,
      ...(spoken ? { spoken } : {}),
      ...(model ? { model } : {}),
      actions: completed ? actions : [],
      externalProposals: completed ? externalProposals : [],
      citations: completed ? citations : [],
      searchQueries: completed ? searchQueries : [],
      drafts: completed ? drafts : [],
      followUps: completed ? followUps : [],
      grounded: completed ? grounded : false,
      completed,
    };
  } catch {
    return null;
  }
}

export async function editExternalProposal(params: {
  readonly id: string;
  readonly version: number;
  readonly provider?: 'google' | 'microsoft' | 'imap';
  readonly payload: Record<string, unknown>;
  readonly accessToken: string | null;
}): Promise<
  | { readonly ok: true; readonly proposal: GlanceExternalProposal }
  | { readonly ok: false; readonly error: string }
> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
    const res = await fetch(`/v1/assistant/proposals/${encodeURIComponent(params.id)}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        version: params.version,
        ...(params.provider ? { provider: params.provider } : {}),
        payload: params.payload,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data['error'] as Record<string, unknown> | undefined;
      return {
        ok: false,
        error:
          typeof errObj?.['message'] === 'string'
            ? errObj['message']
            : `Edit failed (${res.status}).`,
      };
    }
    const parsed = parseExternalProposals([data['proposal']])[0];
    return parsed
      ? { ok: true, proposal: parsed }
      : { ok: false, error: 'Malformed proposal response.' };
  } catch {
    return { ok: false, error: 'Could not reach Relay to save proposal edit.' };
  }
}

export async function approveExternalProposal(params: {
  readonly id: string;
  readonly version: number;
  readonly privacyCurtain: boolean;
  readonly accessToken: string | null;
}): Promise<
  | { readonly ok: true; readonly proposal: GlanceExternalProposal }
  | { readonly ok: false; readonly error: string; readonly proposal?: GlanceExternalProposal }
> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
    const res = await fetch(`/v1/assistant/proposals/${encodeURIComponent(params.id)}/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        version: params.version,
        privacyCurtain: params.privacyCurtain,
      }),
      signal: AbortSignal.timeout(40_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const parsed = parseExternalProposals([data['proposal']])[0];
    if (!res.ok) {
      const errObj = data['error'] as Record<string, unknown> | undefined;
      return {
        ok: false,
        error:
          typeof errObj?.['message'] === 'string'
            ? errObj['message']
            : `Approval failed (${res.status}).`,
        ...(parsed ? { proposal: parsed } : {}),
      };
    }
    return parsed
      ? { ok: true, proposal: parsed }
      : { ok: false, error: 'Malformed approval response.' };
  } catch {
    return {
      ok: false,
      error:
        'Connection lost while executing — outcome is unknown. Check your Sent folder or calendar before retrying.',
    };
  }
}

export async function cancelExternalProposal(params: {
  readonly id: string;
  readonly accessToken: string | null;
}): Promise<
  | { readonly ok: true; readonly proposal: GlanceExternalProposal }
  | { readonly ok: false; readonly error: string }
> {
  try {
    const headers: Record<string, string> = {};
    if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
    const res = await fetch(`/v1/assistant/proposals/${encodeURIComponent(params.id)}/cancel`, {
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      const errObj = data['error'] as Record<string, unknown> | undefined;
      return {
        ok: false,
        error:
          typeof errObj?.['message'] === 'string'
            ? errObj['message']
            : `Cancel failed (${res.status}).`,
      };
    }
    const parsed = parseExternalProposals([data['proposal']])[0];
    return parsed
      ? { ok: true, proposal: parsed }
      : { ok: false, error: 'Malformed cancel response.' };
  } catch {
    return { ok: false, error: 'Could not reach Relay to cancel proposal.' };
  }
}

let activeNeuralAudio: { audio: HTMLAudioElement; objectUrl: string } | null = null;
let ttsAbortController: AbortController | null = null;

function clampVolume(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 1;
  return Math.max(0, Math.min(1, v));
}

/** Updates the volume of any currently playing Gemini HD neural TTS audio element in real time. */
export function setActiveGlanceVolume(volume: number): void {
  if (activeNeuralAudio) {
    try {
      activeNeuralAudio.audio.volume = clampVolume(volume);
    } catch {
      // ignore
    }
  }
}

export function stopGlanceSpeech(): void {
  ttsAbortController?.abort();
  ttsAbortController = null;
  if (activeNeuralAudio) {
    try {
      activeNeuralAudio.audio.pause();
      activeNeuralAudio.audio.currentTime = 0;
    } catch {
      // ignore
    }
    try {
      URL.revokeObjectURL(activeNeuralAudio.objectUrl);
    } catch {
      // ignore
    }
    activeNeuralAudio = null;
  }
  stopBrowserSpeech();
}

/**
 * Gemini Native HD Neural TTS via `/v1/assistant/tts`, with clean cancellation,
 * engine/browser voice preference support, and automatic fallback to browser `speechSynthesis`.
 * Always a no-op while Privacy Curtain is active.
 */
export async function speakGlanceText(params: {
  readonly text: string;
  readonly voice: string;
  readonly voiceEngine?: GlanceVoiceEngine;
  readonly browserVoiceName?: string;
  readonly lang?: string;
  readonly volume?: number;
  readonly persona: GlancePersona;
  readonly relayTtsEnabled: boolean;
  readonly privacyCurtain: boolean;
  readonly accessToken: string | null;
  readonly onStart?: () => void;
  readonly onEnd?: () => void;
}): Promise<void> {
  const vol = clampVolume(params.volume);
  if (params.privacyCurtain || !params.text.trim() || vol <= 0) return;
  stopGlanceSpeech();

  const useNeural = params.relayTtsEnabled && params.voiceEngine !== 'browser';

  if (useNeural) {
    const controller = new AbortController();
    ttsAbortController = controller;
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
      const res = await fetch('/v1/assistant/tts', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: params.text.replace(/[#*_`[\]]/g, '').slice(0, 1100),
          voice: params.voice,
          persona: params.persona,
        }),
        signal: controller.signal,
      });
      if (res.ok && !controller.signal.aborted) {
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        const objectUrl = URL.createObjectURL(blob);
        const audio = new Audio(objectUrl);
        audio.volume = vol;
        activeNeuralAudio = { audio, objectUrl };
        audio.onended = () => {
          if (activeNeuralAudio?.objectUrl === objectUrl) {
            URL.revokeObjectURL(objectUrl);
            activeNeuralAudio = null;
          }
          params.onEnd?.();
        };
        audio.onerror = () => {
          if (activeNeuralAudio?.objectUrl === objectUrl) {
            URL.revokeObjectURL(objectUrl);
            activeNeuralAudio = null;
          }
          params.onEnd?.();
        };
        params.onStart?.();
        await audio.play();
        return;
      }
    } catch {
      if (controller.signal.aborted) return;
    } finally {
      if (ttsAbortController === controller) ttsAbortController = null;
    }
  }

  speakBrowserText(params.text, {
    volume: vol,
    ...(params.browserVoiceName ? { voiceName: params.browserVoiceName } : {}),
    ...(params.lang && params.lang !== 'auto' ? { lang: params.lang } : {}),
    ...(params.onStart ? { onStart: params.onStart } : {}),
    ...(params.onEnd ? { onEnd: params.onEnd } : {}),
  });
}

export async function transcribeGlanceAudio(params: {
  readonly audioBase64: string;
  readonly mimeType: string;
  readonly lang?: string;
  readonly accessToken: string | null;
}): Promise<string | null> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
    const res = await fetch('/v1/assistant/transcribe', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        audioBase64: params.audioBase64,
        mimeType: params.mimeType,
        ...(params.lang ? { lang: params.lang } : {}),
      }),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { text?: string };
    return typeof data.text === 'string' && data.text.trim() ? data.text.trim() : null;
  } catch {
    return null;
  }
}

export async function configureLocalGemini(params: {
  readonly geminiApiKey?: string;
  readonly clear?: boolean;
  readonly voice?: string;
  readonly verify?: boolean;
}): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> {
  try {
    const res = await fetch('/v1/assistant/config/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
    if (!res.ok) {
      return {
        ok: false,
        error: data.error?.message ?? `Local Gemini setup failed (${res.status}).`,
      };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'Could not reach Relay for local Gemini setup.' };
  }
}

export interface CloudMemoryFetchResult {
  readonly ok: boolean;
  readonly memory: Record<string, unknown> | null;
  readonly revision: string | null;
  readonly updatedAt: string | null;
}

export async function fetchCloudGlanceMemory(
  accessToken: string | null,
): Promise<CloudMemoryFetchResult> {
  if (!accessToken) return { ok: false, memory: null, revision: null, updatedAt: null };
  try {
    const res = await fetch('/v1/assistant/memory', {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { ok: false, memory: null, revision: null, updatedAt: null };
    const data = (await res.json()) as {
      memory?: Record<string, unknown> | null;
      revision?: string | null;
      updatedAt?: string | null;
    };
    return {
      ok: true,
      memory: data.memory ?? null,
      revision: typeof data.revision === 'string' ? data.revision : null,
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    };
  } catch {
    return { ok: false, memory: null, revision: null, updatedAt: null };
  }
}

export type CloudMemoryPushResult =
  | { readonly ok: true; readonly revision: string; readonly updatedAt: string }
  | {
      readonly ok: false;
      readonly conflict: true;
      readonly revision: string | null;
      readonly memory: Record<string, unknown> | null;
    }
  | { readonly ok: false; readonly conflict: false; readonly error: string };

export async function pushCloudGlanceMemory(params: {
  readonly accessToken: string | null;
  readonly memory: Record<string, unknown>;
  readonly expectedRevision: string | null;
}): Promise<CloudMemoryPushResult> {
  if (!params.accessToken) {
    return { ok: false, conflict: false, error: 'Sign in to enable encrypted cloud sync.' };
  }
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.accessToken}`,
    };
    if (params.expectedRevision) {
      headers['If-Match'] = `"${params.expectedRevision}"`;
    }
    const res = await fetch('/v1/assistant/memory', {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        memory: params.memory,
        ...(params.expectedRevision ? { expectedRevision: params.expectedRevision } : {}),
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (res.status === 409) {
      return {
        ok: false,
        conflict: true,
        revision: typeof data['revision'] === 'string' ? data['revision'] : null,
        memory:
          data['memory'] && typeof data['memory'] === 'object'
            ? (data['memory'] as Record<string, unknown>)
            : null,
      };
    }
    if (!res.ok) {
      const errObj = data['error'] as { message?: string } | undefined;
      return {
        ok: false,
        conflict: false,
        error: errObj?.message ?? `Cloud sync failed (${res.status}).`,
      };
    }
    return {
      ok: true,
      revision: typeof data['revision'] === 'string' ? data['revision'] : '',
      updatedAt:
        typeof data['updatedAt'] === 'string' ? data['updatedAt'] : new Date().toISOString(),
    };
  } catch {
    return { ok: false, conflict: false, error: 'Network error during cloud sync.' };
  }
}

export function speakBrowserText(
  text: string,
  opts?: {
    readonly volume?: number;
    readonly voiceName?: string;
    readonly lang?: string;
    readonly onStart?: () => void;
    readonly onEnd?: () => void;
  },
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    opts?.onEnd?.();
    return;
  }
  const vol = clampVolume(opts?.volume);
  if (vol <= 0) {
    opts?.onEnd?.();
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const clean = text.replace(/[#*_`[\]]/g, '').slice(0, 520);
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = 1.03;
    utter.volume = vol;
    if (opts?.lang) utter.lang = opts.lang;
    if (opts?.voiceName) {
      const match = window.speechSynthesis.getVoices().find((v) => v.name === opts.voiceName);
      if (match) utter.voice = match;
    }
    utter.onstart = () => opts?.onStart?.();
    utter.onend = () => opts?.onEnd?.();
    utter.onerror = () => opts?.onEnd?.();
    window.speechSynthesis.speak(utter);
  } catch {
    opts?.onEnd?.();
  }
}

export function stopBrowserSpeech(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

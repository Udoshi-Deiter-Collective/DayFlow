import type {
  GlanceMessage,
  GlanceModelMode,
  GlancePersona,
  GlanceWebSearchMode,
} from './glanceStore';

export interface GlanceRelayStatus {
  readonly checked: boolean;
  readonly enabled: boolean;
  readonly provider: string;
  readonly model: string | null;
  readonly streaming: boolean;
  readonly ttsEnabled: boolean;
  readonly searchGrounding: boolean;
  readonly deepMode: boolean;
}

export interface GoogleIntegrationStatus {
  readonly checked: boolean;
  readonly configured: boolean;
  readonly connected: boolean;
  readonly email: string | null;
  readonly calendar: boolean;
  readonly gmail: boolean;
}

export const INITIAL_RELAY_STATUS: GlanceRelayStatus = {
  checked: false,
  enabled: false,
  provider: 'local',
  model: null,
  streaming: false,
  ttsEnabled: false,
  searchGrounding: false,
  deepMode: false,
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
      streaming: Boolean(data['streaming']),
      ttsEnabled: Boolean(tts['enabled']),
      searchGrounding: Boolean(caps['searchGrounding']),
      deepMode: Boolean(caps['deepMode']),
    };
  } catch {
    return { ...INITIAL_RELAY_STATUS, checked: true };
  }
}

export async function probeGoogleIntegration(
  accessToken: string | null,
): Promise<GoogleIntegrationStatus> {
  try {
    const headers: Record<string, string> = {};
    if (accessToken) headers['Authorization'] = `Bearer ${accessToken}`;
    const res = await fetch('/v1/integrations/google/status', {
      headers,
      signal: AbortSignal.timeout(3000),
    });
    if (!res.ok) return { ...INITIAL_GOOGLE_STATUS, checked: true };
    const data = (await res.json()) as Record<string, unknown>;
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

export async function streamGlanceChat(params: {
  readonly message: string;
  readonly history: readonly GlanceMessage[];
  readonly context: string;
  readonly persona: GlancePersona;
  readonly mode: GlanceModelMode;
  readonly webSearch: GlanceWebSearchMode;
  readonly accessToken: string | null;
  readonly signal: AbortSignal;
  readonly onDelta: (accumulated: string) => void;
}): Promise<{ text: string; model?: string } | null> {
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (params.accessToken) headers['Authorization'] = `Bearer ${params.accessToken}`;
    const res = await fetch('/v1/assistant/chat/stream', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: params.message,
        history: params.history.slice(-14).map((m) => ({ role: m.role, text: m.text })),
        context: params.context,
        persona: params.persona,
        lang: 'auto',
        mode: params.mode,
        webSearch: params.webSearch,
        attachments: [],
      }),
      signal: params.signal,
    });
    if (!res.ok || !res.body) return null;

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let acc = '';
    let model: string | undefined;

    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buf += decoder.decode(chunk.value, { stream: true });
      const frames = buf.split('\n\n');
      buf = frames.pop() ?? '';
      for (const frame of frames) {
        const ev = /^event:\s*(.+)$/m.exec(frame)?.[1]?.trim();
        const dataLine = /^data:\s*(.+)$/m.exec(frame)?.[1]?.trim();
        if (!dataLine) continue;
        try {
          const payload = JSON.parse(dataLine) as Record<string, unknown>;
          if (ev === 'delta' && typeof payload['text'] === 'string') {
            acc += payload['text'];
            params.onDelta(acc);
          } else if (ev === 'done') {
            if (typeof payload['reply'] === 'string' && !acc) acc = payload['reply'];
            if (typeof payload['model'] === 'string') model = payload['model'];
          }
        } catch {
          // ignore malformed SSE frame
        }
      }
    }
    if (!acc) return null;
    return model ? { text: acc, model } : { text: acc };
  } catch {
    return null;
  }
}

export function speakBrowserText(text: string): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    const clean = text.replace(/[#*_`[\]]/g, '').slice(0, 420);
    const utter = new SpeechSynthesisUtterance(clean);
    utter.rate = 1.03;
    window.speechSynthesis.speak(utter);
  } catch {
    // speechSynthesis may be unavailable in headless browsers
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

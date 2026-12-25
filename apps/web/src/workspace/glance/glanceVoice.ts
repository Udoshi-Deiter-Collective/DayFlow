import { transcribeGlanceAudio } from './glanceApi';

export type LiveVoiceState = 'connecting' | 'listening' | 'speaking' | 'closed';

export interface LiveToolCall {
  readonly id?: string;
  readonly name: string;
  readonly args?: Record<string, unknown>;
}

/** A function the model may call, in the form Gemini expects. */
export interface LiveToolDeclaration {
  readonly name: string;
  readonly description: string;
  readonly parameters: Readonly<Record<string, unknown>>;
}

export interface GeminiLiveSessionHandle {
  readonly stop: () => void;
  readonly setMuted: (muted: boolean) => void;
  readonly isMuted: () => boolean;
  readonly setVolume: (volume: number) => void;
}

export interface StartGeminiLiveOptions {
  readonly voice: string;
  readonly volume?: number;
  readonly persona: 'crisp' | 'warm' | 'detailed';
  readonly context: string;
  readonly privacyCurtain: boolean;
  readonly accessToken: string | null;
  /** Offered to the model beside the tools the relay allows. */
  readonly tools?: readonly LiveToolDeclaration[];
  readonly onState: (state: LiveVoiceState) => void;
  readonly onLevel: (rms: number) => void;
  readonly onUserTranscript: (text: string) => void;
  readonly onModelTranscript: (text: string) => void;
  readonly onTurnComplete: (turn: {
    readonly userText: string;
    readonly modelText: string;
  }) => void;
  readonly onToolCall: (
    call: LiveToolCall,
  ) => Promise<Record<string, unknown>> | Record<string, unknown>;
  readonly onError: (msg: string) => void;
  readonly onClose: () => void;
}

function floatTo16BitPcm(float32: Float32Array): Int16Array {
  const out = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i += 1) {
    const s = Math.max(-1, Math.min(1, float32[i] ?? 0));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

function resampleLinear(input: Float32Array, inRate: number, outRate: number): Float32Array {
  if (inRate === outRate) return input;
  const ratio = inRate / outRate;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = input[idx] ?? 0;
    const b = input[Math.min(input.length - 1, idx + 1)] ?? a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function base64ToInt16(base64: string): Int16Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new Int16Array(bytes.buffer);
}

/** One piece of microphone sound. Newer Live models close the connection on `mediaChunks`. */
export const liveAudioMessage = (pcm: Int16Array): string =>
  JSON.stringify({
    realtimeInput: {
      audio: {
        mimeType: 'audio/pcm;rate=16000',
        data: arrayBufferToBase64(pcm.buffer as ArrayBuffer),
      },
    },
  });

const openMicrophone = async (): Promise<MediaStream> => {
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    throw new Error(
      name === 'NotAllowedError'
        ? 'The microphone is blocked. Allow it for DayFlow in your browser.'
        : name === 'NotFoundError'
          ? 'No microphone was found.'
          : 'The microphone could not be used.',
    );
  }
};

/**
 * Lazy-loaded full-duplex Gemini Live voice session (read-only + timers).
 * Security invariants:
 * - Refuses to start when Privacy Curtain is active.
 * - Flushes scheduled Web Audio playback immediately on barge-in (`interrupted`).
 * - Releases all microphone tracks and closes AudioContexts deterministically on `stop()`.
 * - Spoken confirmation NEVER authorizes external Hub writes. The only writes are the tools the
 *   caller passes in, which it does when somebody pressed to dictate a task or a note.
 */
export async function startGeminiLiveSession(
  opts: StartGeminiLiveOptions,
): Promise<GeminiLiveSessionHandle> {
  if (opts.privacyCurtain) {
    throw new Error('Gemini Live voice is disabled while Privacy Curtain is active.');
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.accessToken) headers['Authorization'] = `Bearer ${opts.accessToken}`;
  const tokenRes = await fetch('/v1/assistant/live/token', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      voice: opts.voice,
      persona: opts.persona,
      lang: 'auto',
      context: opts.context.slice(0, 12_000),
      privacyCurtain: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!tokenRes.ok) {
    const errData = (await tokenRes.json().catch(() => ({}))) as { error?: { message?: string } };
    throw new Error(errData.error?.message || `Live token request failed (${tokenRes.status}).`);
  }
  const sessionCfg = (await tokenRes.json()) as {
    wsUrl: string;
    model: string;
    voice?: string;
    systemInstruction: string;
    tools?: unknown[];
  };

  const AudioCtxCtor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtxCtor || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('This browser does not support live microphone audio.');
  }

  const micStream = await openMicrophone();

  const captureCtx = new AudioCtxCtor();
  const playCtx = new AudioCtxCtor({ sampleRate: 24000 });
  const playGain = playCtx.createGain();
  playGain.gain.value =
    typeof opts.volume === 'number' && Number.isFinite(opts.volume)
      ? Math.max(0, Math.min(1, opts.volume))
      : 1;
  playGain.connect(playCtx.destination);
  const sourceNode = captureCtx.createMediaStreamSource(micStream);
  const processor = captureCtx.createScriptProcessor(2048, 1, 1);
  const silentGain = captureCtx.createGain();
  silentGain.gain.value = 0;
  sourceNode.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(captureCtx.destination);

  let muted = false;
  let closed = false;
  let setupComplete = false;
  let nextPlayTime = 0;
  const activeSources = new Set<AudioBufferSourceNode>();

  const clearPlaybackQueue = (): void => {
    for (const s of activeSources) {
      try {
        s.stop();
      } catch {
        // ignore
      }
    }
    activeSources.clear();
    nextPlayTime = playCtx.currentTime;
  };

  const enqueuePcm24k = (base64Pcm: string): void => {
    if (closed) return;
    if (playCtx.state === 'suspended') void playCtx.resume().catch(() => {});
    const int16 = base64ToInt16(base64Pcm);
    if (!int16.length) return;
    const buf = playCtx.createBuffer(1, int16.length, 24000);
    const chan = buf.getChannelData(0);
    for (let i = 0; i < int16.length; i += 1) chan[i] = (int16[i] ?? 0) / 32768;
    const src = playCtx.createBufferSource();
    src.buffer = buf;
    src.connect(playGain);
    const startAt = Math.max(playCtx.currentTime + 0.02, nextPlayTime);
    nextPlayTime = startAt + buf.duration;
    activeSources.add(src);
    src.onended = () => {
      activeSources.delete(src);
      if (activeSources.size === 0 && !closed) {
        opts.onState('listening');
      }
    };
    src.start(startAt);
    opts.onState('speaking');
  };

  const ws = new WebSocket(sessionCfg.wsUrl);
  opts.onState('connecting');

  ws.onopen = () => {
    ws.send(
      JSON.stringify({
        setup: {
          model: sessionCfg.model,
          generationConfig: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: sessionCfg.voice || 'Kore',
                },
              },
            },
          },
          systemInstruction: {
            parts: [{ text: sessionCfg.systemInstruction }],
          },
          tools: [{ functionDeclarations: [...(sessionCfg.tools ?? []), ...(opts.tools ?? [])] }],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
      }),
    );
  };

  let userTurnBuf = '';
  let modelTurnBuf = '';

  ws.onmessage = async (event) => {
    if (closed) return;
    const raw = event.data instanceof Blob ? await event.data.text() : String(event.data);
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg['setupComplete']) {
      setupComplete = true;
      opts.onState('listening');
      return;
    }

    const sc = msg['serverContent'] as Record<string, unknown> | undefined;
    if (sc) {
      if (sc['interrupted']) {
        clearPlaybackQueue();
        opts.onState('listening');
      }
      const inTrans = sc['inputTranscription'] as { text?: string } | undefined;
      if (inTrans?.text) {
        userTurnBuf += inTrans.text;
        opts.onUserTranscript(userTurnBuf);
      }
      const outTrans = sc['outputTranscription'] as { text?: string } | undefined;
      if (outTrans?.text) {
        modelTurnBuf += outTrans.text;
        opts.onModelTranscript(modelTurnBuf);
      }
      const modelTurn = sc['modelTurn'] as
        | { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> }
        | undefined;
      for (const part of modelTurn?.parts ?? []) {
        if (part.inlineData?.data && String(part.inlineData.mimeType ?? '').includes('audio')) {
          enqueuePcm24k(part.inlineData.data);
        }
      }
      if (sc['turnComplete']) {
        opts.onTurnComplete({ userText: userTurnBuf.trim(), modelText: modelTurnBuf.trim() });
        userTurnBuf = '';
        modelTurnBuf = '';
      }
    }

    const tc = msg['toolCall'] as { functionCalls?: LiveToolCall[] } | undefined;
    if (tc?.functionCalls?.length) {
      const responses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];
      for (const call of tc.functionCalls) {
        try {
          const result = await opts.onToolCall(call);
          responses.push({
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: result,
          });
        } catch (err) {
          responses.push({
            ...(call.id ? { id: call.id } : {}),
            name: call.name,
            response: { error: err instanceof Error ? err.message : 'Tool failed' },
          });
        }
      }
      if (!closed && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ toolResponse: { functionResponses: responses } }));
      }
    }
  };

  processor.onaudioprocess = (ev) => {
    if (closed || muted || !setupComplete || ws.readyState !== WebSocket.OPEN) {
      opts.onLevel(0);
      return;
    }
    const input = ev.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < input.length; i += 1) {
      const v = input[i] ?? 0;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / Math.max(1, input.length));
    opts.onLevel(Math.min(1, rms * 5.5));

    const down = resampleLinear(input, captureCtx.sampleRate, 16000);
    const pcm = floatTo16BitPcm(down);
    ws.send(liveAudioMessage(pcm));
  };

  const stop = (): void => {
    if (closed) return;
    closed = true;
    clearPlaybackQueue();
    try {
      processor.disconnect();
      sourceNode.disconnect();
      silentGain.disconnect();
    } catch {
      // ignore
    }
    for (const track of micStream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
    try {
      void captureCtx.close();
      void playCtx.close();
    } catch {
      // ignore
    }
    try {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.close();
      }
    } catch {
      // ignore
    }
    opts.onLevel(0);
    opts.onState('closed');
    opts.onClose();
  };

  ws.onerror = () => {
    if (closed || !setupComplete) return; // `onclose` follows and says it.
    opts.onError('Gemini Live voice connection encountered an error.');
  };
  ws.onclose = () => {
    if (!closed && !setupComplete) opts.onError('Gemini Live ended before it could listen.');
    stop();
  };

  return {
    stop,
    setMuted(nextMuted: boolean) {
      muted = Boolean(nextMuted);
      if (muted) opts.onLevel(0);
    },
    isMuted: () => muted,
    setVolume(nextVolume: number) {
      if (closed) return;
      const clamped = Number.isFinite(nextVolume) ? Math.max(0, Math.min(1, nextVolume)) : 1;
      playGain.gain.value = clamped;
    },
  };
}

export interface GeminiDictationHandle {
  readonly stopAndTranscribe: () => Promise<string | null>;
  readonly cancel: () => void;
}

/**
 * MediaRecorder -> Relay `/v1/assistant/transcribe` Gemini Audio STT capture.
 * Guarantees microphone tracks are always stopped on completion or cancellation.
 */
export async function startGeminiDictation(params: {
  readonly accessToken: string | null;
  readonly lang?: string;
}): Promise<GeminiDictationHandle> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
    throw new Error('Audio recording is not supported in this browser.');
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : MediaRecorder.isTypeSupported('audio/webm')
      ? 'audio/webm'
      : 'audio/mp4';

  const recorder = new MediaRecorder(stream, { mimeType });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const releaseTracks = (): void => {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // ignore
      }
    }
  };

  recorder.start();

  return {
    cancel() {
      try {
        if (recorder.state !== 'inactive') recorder.stop();
      } catch {
        // ignore
      }
      releaseTracks();
    },
    async stopAndTranscribe(): Promise<string | null> {
      const blob = await new Promise<Blob>((resolve) => {
        recorder.onstop = () => {
          releaseTracks();
          resolve(new Blob(chunks, { type: mimeType }));
        };
        if (recorder.state !== 'inactive') {
          recorder.stop();
        } else {
          releaseTracks();
          resolve(new Blob(chunks, { type: mimeType }));
        }
      });
      if (blob.size < 32) return null;
      const buf = await blob.arrayBuffer();
      const base64 = arrayBufferToBase64(buf);
      return transcribeGlanceAudio({
        audioBase64: base64,
        mimeType,
        ...(params.lang ? { lang: params.lang } : {}),
        accessToken: params.accessToken,
      });
    },
  };
}

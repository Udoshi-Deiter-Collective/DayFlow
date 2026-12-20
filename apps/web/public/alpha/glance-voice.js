window.alphaGlanceVoice = (() => {
  function floatTo16BitPcm(float32) {
    const out = new Int16Array(float32.length);
    for (let i = 0; i < float32.length; i++) {
      const s = Math.max(-1, Math.min(1, float32[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  function resampleLinear(input, inRate, outRate) {
    if (inRate === outRate) return input;
    const ratio = inRate / outRate;
    const outLen = Math.max(1, Math.round(input.length / ratio));
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const a = input[idx] ?? 0;
      const b = input[Math.min(input.length - 1, idx + 1)] ?? a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < bytes.length; i += step) {
      bin += String.fromCharCode(...bytes.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function base64ToInt16(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Int16Array(bytes.buffer);
  }

  /**
   * Full-duplex real-time Gemini Live voice session using relay-minted ephemeral tokens.
   * Supports barge-in interruption, live transcripts, volume metering, and live tool execution.
   */
  async function startLiveSession(opts) {
    const {
      voice,
      persona,
      lang,
      context,
      getAuthHeaders,
      onState,
      onLevel,
      onUserTranscript,
      onModelTranscript,
      onTurnComplete,
      onToolCall,
      onError,
      onClose,
    } = opts;

    const headers = { 'Content-Type': 'application/json', ...(getAuthHeaders?.() || {}) };
    const tokenRes = await fetch('/v1/assistant/live/token', {
      method: 'POST',
      headers,
      body: JSON.stringify({ voice, persona, lang, context }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokenRes.ok) {
      const errData = await tokenRes.json().catch(() => ({}));
      throw new Error(errData?.error?.message || `Live token request failed (${tokenRes.status})`);
    }
    const sessionCfg = await tokenRes.json();

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not support live microphone audio.');
    }

    const micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    const captureCtx = new AudioCtx();
    const playCtx = new AudioCtx({ sampleRate: 24000 });
    const sourceNode = captureCtx.createMediaStreamSource(micStream);
    // ScriptProcessorNode works cleanly across all browsers without needing an external worklet file.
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
    const activeSources = new Set();

    function clearPlaybackQueue() {
      for (const s of activeSources) {
        try {
          s.stop();
        } catch {}
      }
      activeSources.clear();
      nextPlayTime = playCtx.currentTime;
    }

    function enqueuePcm24k(base64Pcm) {
      if (closed) return;
      if (playCtx.state === 'suspended') playCtx.resume().catch(() => {});
      const int16 = base64ToInt16(base64Pcm);
      if (!int16.length) return;
      const buf = playCtx.createBuffer(1, int16.length, 24000);
      const chan = buf.getChannelData(0);
      for (let i = 0; i < int16.length; i++) chan[i] = int16[i] / 32768;
      const src = playCtx.createBufferSource();
      src.buffer = buf;
      src.connect(playCtx.destination);
      const startAt = Math.max(playCtx.currentTime + 0.02, nextPlayTime);
      nextPlayTime = startAt + buf.duration;
      activeSources.add(src);
      src.onended = () => {
        activeSources.delete(src);
        if (activeSources.size === 0 && !closed) {
          onState?.('listening');
        }
      };
      src.start(startAt);
      onState?.('speaking');
    }

    const ws = new WebSocket(sessionCfg.wsUrl);
    onState?.('connecting');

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
            tools: [{ functionDeclarations: sessionCfg.tools || [] }],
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
      let raw = event.data;
      if (raw instanceof Blob) raw = await raw.text();
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }

      if (msg.setupComplete) {
        setupComplete = true;
        onState?.('listening');
        return;
      }

      const sc = msg.serverContent;
      if (sc) {
        if (sc.interrupted) {
          clearPlaybackQueue();
          onState?.('listening');
        }
        if (sc.inputTranscription?.text) {
          userTurnBuf += sc.inputTranscription.text;
          onUserTranscript?.(userTurnBuf);
        }
        if (sc.outputTranscription?.text) {
          modelTurnBuf += sc.outputTranscription.text;
          onModelTranscript?.(modelTurnBuf);
        }
        for (const part of sc.modelTurn?.parts || []) {
          if (part.inlineData?.data && String(part.inlineData.mimeType || '').includes('audio')) {
            enqueuePcm24k(part.inlineData.data);
          }
        }
        if (sc.turnComplete) {
          onTurnComplete?.({ userText: userTurnBuf.trim(), modelText: modelTurnBuf.trim() });
          userTurnBuf = '';
          modelTurnBuf = '';
        }
      }

      if (msg.toolCall?.functionCalls?.length) {
        const responses = [];
        for (const call of msg.toolCall.functionCalls) {
          try {
            const result = (await onToolCall?.(call)) ?? { ok: true };
            responses.push({
              id: call.id,
              name: call.name,
              response: typeof result === 'object' && result !== null ? result : { result },
            });
          } catch (err) {
            responses.push({
              id: call.id,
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
        onLevel?.(0);
        return;
      }
      const input = ev.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
      const rms = Math.sqrt(sum / input.length);
      onLevel?.(Math.min(1, rms * 5.5));

      const down = resampleLinear(input, captureCtx.sampleRate, 16000);
      const pcm = floatTo16BitPcm(down);
      ws.send(
        JSON.stringify({
          realtimeInput: {
            mediaChunks: [
              {
                mimeType: 'audio/pcm;rate=16000',
                data: arrayBufferToBase64(pcm.buffer),
              },
            ],
          },
        }),
      );
    };

    function stop() {
      if (closed) return;
      closed = true;
      clearPlaybackQueue();
      try {
        processor.disconnect();
        sourceNode.disconnect();
        silentGain.disconnect();
      } catch {}
      for (const track of micStream.getTracks()) {
        try {
          track.stop();
        } catch {}
      }
      try {
        captureCtx.close();
        playCtx.close();
      } catch {}
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {}
      onLevel?.(0);
      onClose?.();
    }

    ws.onerror = () => {
      onError?.('Gemini Live voice connection encountered an error.');
    };
    ws.onclose = () => {
      stop();
    };

    return {
      stop,
      setMuted(nextMuted) {
        muted = Boolean(nextMuted);
        if (muted) onLevel?.(0);
      },
      isMuted: () => muted,
      sendText(text) {
        if (closed || ws.readyState !== WebSocket.OPEN) return;
        ws.send(
          JSON.stringify({
            clientContent: {
              turns: [{ role: 'user', parts: [{ text }] }],
              turnComplete: true,
            },
          }),
        );
      },
    };
  }

  /**
   * MediaRecorder -> Gemini Audio Transcription fallback (works on Firefox, Safari, Linux, etc.).
   */
  async function startClipRecorder() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new Error('Microphone recording is not supported in this browser.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
      ? 'audio/webm;codecs=opus'
      : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : MediaRecorder.isTypeSupported('audio/mp4')
          ? 'audio/mp4'
          : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    const chunks = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };
    recorder.start(250);

    return {
      stopAndTranscribe: async ({ lang, getAuthHeaders }) => {
        const blob = await new Promise((resolve) => {
          recorder.onstop = () => {
            for (const t of stream.getTracks()) t.stop();
            resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
          };
          if (recorder.state !== 'inactive') recorder.stop();
          else {
            for (const t of stream.getTracks()) t.stop();
            resolve(new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' }));
          }
        });
        if (!blob.size) return '';
        const base64 = arrayBufferToBase64(await blob.arrayBuffer());
        const headers = { 'Content-Type': 'application/json', ...(getAuthHeaders?.() || {}) };
        const res = await fetch('/v1/assistant/transcribe', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            audioBase64: base64,
            mimeType: (blob.type || 'audio/webm').split(';')[0],
            lang,
          }),
          signal: AbortSignal.timeout(25_000),
        });
        if (!res.ok) throw new Error('Transcription failed');
        const data = await res.json();
        return String(data.text || '').trim();
      },
      cancel: () => {
        try {
          if (recorder.state !== 'inactive') recorder.stop();
        } catch {}
        for (const t of stream.getTracks()) t.stop();
      },
    };
  }

  return {
    startLiveSession,
    startClipRecorder,
  };
})();

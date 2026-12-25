/**
 * Reads text aloud: the relay's voice first, the browser's own when that fails.
 *
 * Browsers only let a page make sound soon after a press, and the relay's voice takes seconds. So the
 * one player is started, silently, inside the press itself; a player that has played may play again.
 */

import type { GlancePersona, GlanceVoiceEngine } from './glanceStore';

const SILENCE =
  'data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YRAAAACAgICAgICAgICAgICAgICA';
const RELAY_TIMEOUT_MS = 20_000;
/** A browser without any voice never says that it cannot speak. */
const BROWSER_START_MS = 3_000;
const VOICES_MS = 1_000;

export type SpeechPhase = 'preparing' | 'speaking';
/** `stopped`: somebody stopped it, or something else is read now. */
export type SpeechOutcome = 'spoken' | 'stopped' | 'failed';

export interface SpeakOptions {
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
  /** Send the text nowhere: no relay, and only voices that the device itself speaks with. */
  readonly onDeviceOnly?: boolean;
  readonly onPhase?: (phase: SpeechPhase) => void;
}

let player: HTMLAudioElement | null = null;
let current: AbortController | null = null;

const clampVolume = (v: number | undefined): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 1;
const plain = (text: string): string => text.replace(/[#*_`[\]]/g, '').trim();

/** Call this inside a press, before anything is awaited. */
export function primeGlanceSpeech(): HTMLAudioElement | null {
  if (typeof Audio === 'undefined') return null;
  player ??= new Audio();
  player.src = SILENCE;
  void player.play().catch(() => {});
  return player;
}

export function setActiveGlanceVolume(volume: number): void {
  if (player !== null) player.volume = clampVolume(volume);
}

export function stopGlanceSpeech(): void {
  current?.abort();
  current = null;
}

const fetchSpeech = async (o: SpeakOptions, stop: AbortSignal): Promise<Blob | null> => {
  try {
    const res = await fetch('/v1/assistant/tts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(o.accessToken ? { Authorization: `Bearer ${o.accessToken}` } : {}),
      },
      body: JSON.stringify({
        text: plain(o.text).slice(0, 1100),
        voice: o.voice,
        persona: o.persona,
      }),
      signal: AbortSignal.any([stop, AbortSignal.timeout(RELAY_TIMEOUT_MS)]),
    });
    const blob = res.ok ? await res.blob() : null;
    return blob !== null && blob.size > 0 ? blob : null;
  } catch {
    return null;
  }
};

const playBlob = async (
  audio: HTMLAudioElement,
  blob: Blob,
  o: SpeakOptions,
  stop: AbortSignal,
): Promise<SpeechOutcome> => {
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<SpeechOutcome>((resolve) => {
      stop.addEventListener('abort', () => {
        audio.pause();
        resolve('stopped');
      });
      audio.onended = () => resolve('spoken');
      audio.onerror = () => resolve('failed');
      audio.src = url;
      audio.volume = clampVolume(o.volume);
      audio.play().then(
        () => {
          if (!stop.aborted) o.onPhase?.('speaking');
        },
        () => resolve('failed'),
      );
    });
  } finally {
    audio.onended = null;
    audio.onerror = null;
    URL.revokeObjectURL(url);
  }
};

/** The voices of the device itself. Browsers may list them only a moment after the first question. */
const deviceVoices = async (synth: SpeechSynthesis): Promise<readonly SpeechSynthesisVoice[]> => {
  if (synth.getVoices().length === 0) {
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(late);
        synth.removeEventListener('voiceschanged', done);
        resolve();
      };
      const late = setTimeout(done, VOICES_MS);
      synth.addEventListener('voiceschanged', done);
    });
  }
  return synth.getVoices().filter((v) => v.localService);
};

const speakOnDevice = async (o: SpeakOptions, stop: AbortSignal): Promise<SpeechOutcome> => {
  const synth = globalThis.speechSynthesis;
  if (synth === undefined) return 'failed';
  const voices = await deviceVoices(synth);
  if (stop.aborted) return 'stopped';
  const voice =
    voices.find((v) => v.name === o.browserVoiceName) ??
    voices.find((v) => v.lang.slice(0, 2) === (o.lang ?? 'en').slice(0, 2));
  return voice === undefined ? 'failed' : speakInBrowser(o, stop, voice);
};

const speakInBrowser = (
  o: SpeakOptions,
  stop: AbortSignal,
  voice?: SpeechSynthesisVoice,
): Promise<SpeechOutcome> => {
  const synth = globalThis.speechSynthesis;
  if (synth === undefined || typeof SpeechSynthesisUtterance === 'undefined') {
    return Promise.resolve('failed');
  }
  return new Promise<SpeechOutcome>((resolve) => {
    const utter = new SpeechSynthesisUtterance(plain(o.text).slice(0, 520));
    utter.rate = 1.03;
    utter.volume = clampVolume(o.volume);
    if (o.lang && o.lang !== 'auto') utter.lang = o.lang;
    const named = voice ?? synth.getVoices().find((v) => v.name === o.browserVoiceName);
    if (named) utter.voice = named;
    if (voice) utter.lang = voice.lang;
    const silent = setTimeout(() => {
      synth.cancel();
      resolve('failed');
    }, BROWSER_START_MS);
    const finish = (outcome: SpeechOutcome): void => {
      clearTimeout(silent);
      resolve(outcome);
    };
    stop.addEventListener('abort', () => {
      synth.cancel();
      finish('stopped');
    });
    utter.onstart = () => {
      clearTimeout(silent);
      o.onPhase?.('speaking');
    };
    utter.onend = () => finish('spoken');
    utter.onerror = () => finish('failed');
    synth.cancel();
    synth.speak(utter);
  });
};

/** Does nothing while the Privacy Curtain is drawn or the volume is at zero. */
export async function speakGlanceText(o: SpeakOptions): Promise<SpeechOutcome> {
  stopGlanceSpeech();
  if (o.privacyCurtain || plain(o.text) === '' || clampVolume(o.volume) <= 0) return 'stopped';
  const controller = new AbortController();
  const { signal } = controller;
  current = controller;
  try {
    if (o.onDeviceOnly) {
      o.onPhase?.('preparing');
      return await speakOnDevice(o, signal);
    }
    const audio = o.relayTtsEnabled && o.voiceEngine !== 'browser' ? primeGlanceSpeech() : null;
    o.onPhase?.('preparing');
    if (audio !== null) {
      const blob = await fetchSpeech(o, signal);
      if (signal.aborted) return 'stopped';
      const outcome = blob === null ? 'failed' : await playBlob(audio, blob, o, signal);
      if (outcome !== 'failed') return outcome;
    }
    return await speakInBrowser(o, signal);
  } catch {
    return signal.aborted ? 'stopped' : 'failed';
  } finally {
    if (current === controller) current = null;
  }
}

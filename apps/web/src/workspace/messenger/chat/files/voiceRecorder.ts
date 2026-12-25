/**
 * Recording a voice note, as a state machine that always lets go of the microphone (T-04-35).
 * The browser's functions are passed in, so that every end can be tested.
 */

export const VOICE_MAX_MS = 15 * 60_000;
/** In the order of preference. Both begin in a way that `audioTypeOf` knows. */
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4'] as const;

export interface VoiceTrack {
  stop(): void;
}
export interface VoiceStream {
  getTracks(): readonly VoiceTrack[];
}
// Written as methods, so that the browser's own, narrower listeners fit.
type DataListener = { listen(event: { readonly data: Blob }): void }['listen'];
type EndListener = { listen(event?: unknown): void }['listen'];
/** The part of `MediaRecorder` that is used. */
export interface VoiceTape {
  start(): void;
  stop(): void;
  readonly state: string;
  ondataavailable: DataListener | null;
  onstop: EndListener | null;
  onerror: EndListener | null;
}
export interface VoiceBrowser<S extends VoiceStream = VoiceStream> {
  getMedia(): Promise<S>;
  newTape(stream: S, type: string): VoiceTape;
  isSupported(type: string): boolean;
  now(): number;
  setTimer(run: () => void, ms: number): unknown;
  clearTimer(timer: unknown): void;
}

export type VoiceState =
  | { readonly kind: 'idle' }
  /** The browser asks the person. */
  | { readonly kind: 'asking' }
  | { readonly kind: 'recording'; readonly startedAt: number }
  /** The person or the browser said no. */
  | { readonly kind: 'refused' }
  /** No microphone, or the recording broke. */
  | { readonly kind: 'failed' };

export interface VoiceListeners {
  onState(state: VoiceState): void;
  /** Once for each recording that was stopped, never for one that was cancelled. */
  recorded(blob: Blob, ms: number): void;
}

/** Null: this browser records nothing that DayFlow plays, so there is no button. */
export const voiceTypeOf = (isSupported: (type: string) => boolean): string | null =>
  TYPES.find(isSupported) ?? null;

export const voiceName = (type: string): string =>
  `Voice note.${type.startsWith('audio/mp4') ? 'm4a' : 'webm'}`;

export interface VoiceRecorder {
  state(): VoiceState;
  /** Asks for the microphone. Only ever after a press. */
  start(): void;
  /** Ends the recording and hands it out. */
  stop(): void;
  /** Ends everything and throws the recording away: another chat, another page, "Cancel". */
  cancel(): void;
}

export function createVoiceRecorder<S extends VoiceStream>(
  browser: VoiceBrowser<S>,
  listeners: VoiceListeners,
): VoiceRecorder {
  let state: VoiceState = { kind: 'idle' };
  /** Counts the starts, so that an answer that comes too late is known as such. */
  let turn = 0;
  let running: { readonly end: (keep: boolean) => void } | null = null;

  const set = (next: VoiceState): void => {
    state = next;
    listeners.onState(next);
  };
  const release = (stream: VoiceStream): void => {
    for (const track of stream.getTracks()) track.stop();
  };

  function record(stream: S, type: string): void {
    const startedAt = browser.now();
    const chunks: Blob[] = [];
    let isOver = false;
    let keeps = false;
    let ms = 0;
    let timer: unknown = null;
    let tape: VoiceTape;
    /** The one way out. The microphone is off before anything else happens. */
    const end = (keep: boolean): void => {
      if (isOver) return;
      isOver = true;
      keeps = keep;
      ms = Math.min(browser.now() - startedAt, VOICE_MAX_MS);
      running = null;
      browser.clearTimer(timer);
      try {
        if (tape.state !== 'inactive') tape.stop();
      } catch {
        keeps = false;
      }
      release(stream);
      if (!keep) chunks.length = 0;
    };
    try {
      tape = browser.newTape(stream, type);
    } catch {
      release(stream);
      set({ kind: 'failed' });
      return;
    }
    tape.ondataavailable = ({ data }) => {
      if (!isOver || keeps) chunks.push(data);
    };
    tape.onerror = () => {
      end(false);
      set({ kind: 'failed' });
    };
    tape.onstop = () => {
      // The browser ended it by itself, for example because the microphone was unplugged.
      const wasRunning = !isOver;
      end(wasRunning);
      const blob = new Blob(chunks, { type });
      if (!keeps) {
        if (wasRunning) set({ kind: 'failed' });
        return;
      }
      if (blob.size === 0) return set({ kind: 'failed' });
      set({ kind: 'idle' });
      listeners.recorded(blob, ms);
    };
    running = { end };
    try {
      tape.start();
    } catch {
      end(false);
      set({ kind: 'failed' });
      return;
    }
    timer = browser.setTimer(() => end(true), VOICE_MAX_MS);
    set({ kind: 'recording', startedAt });
  }

  return {
    state: () => state,
    start: () => {
      if (state.kind === 'asking' || state.kind === 'recording') return;
      turn += 1;
      const mine = turn;
      set({ kind: 'asking' });
      browser.getMedia().then(
        (stream) => {
          // The person has left meanwhile: nothing may listen.
          if (mine !== turn) return release(stream);
          const type = voiceTypeOf(browser.isSupported);
          if (type === null) {
            release(stream);
            return set({ kind: 'failed' });
          }
          record(stream, type);
        },
        (error: unknown) => {
          if (mine !== turn) return;
          const name = (error as { readonly name?: unknown } | null)?.name;
          const isRefused = name === 'NotAllowedError' || name === 'SecurityError';
          set({ kind: isRefused ? 'refused' : 'failed' });
        },
      );
    },
    stop: () => running?.end(true),
    cancel: () => {
      turn += 1;
      running?.end(false);
      if (state.kind !== 'idle') set({ kind: 'idle' });
    },
  };
}

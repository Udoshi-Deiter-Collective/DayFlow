import { describe, expect, it, vi } from 'vitest';
import {
  createVoiceRecorder,
  VOICE_MAX_MS,
  type VoiceBrowser,
  type VoiceState,
  type VoiceTape,
  voiceName,
  voiceTypeOf,
} from './voiceRecorder';

class FakeTrack {
  isLive = true;
  stop(): void {
    this.isLive = false;
  }
}
class FakeTape implements VoiceTape {
  state = 'inactive';
  ondataavailable: VoiceTape['ondataavailable'] = null;
  onstop: VoiceTape['onstop'] = null;
  onerror: VoiceTape['onerror'] = null;
  start(): void {
    this.state = 'recording';
  }
  stop(): void {
    if (this.state === 'inactive') throw new Error('not recording');
    this.state = 'inactive';
    // As a browser does: what was heard, then the end.
    queueMicrotask(() => {
      this.ondataavailable?.({ data: new Blob(['heard']) });
      this.onstop?.();
    });
  }
}

function setup(options: { readonly refuse?: string; readonly types?: readonly string[] } = {}) {
  const tracks: FakeTrack[] = [];
  const tapes: FakeTape[] = [];
  const timers: (() => void)[] = [];
  const states: VoiceState[] = [];
  const recorded = vi.fn<(blob: Blob, ms: number) => void>();
  let clock = 1_000;
  let give: (() => void) | null = null;
  const types = options.types ?? ['audio/webm;codecs=opus'];
  const browser: VoiceBrowser = {
    getMedia: () =>
      new Promise((resolve, reject) => {
        give = () => {
          if (options.refuse !== undefined) {
            return reject(Object.assign(new Error('no'), { name: options.refuse }));
          }
          const made = [new FakeTrack(), new FakeTrack()];
          tracks.push(...made);
          resolve({ getTracks: () => made });
        };
      }),
    newTape: () => {
      const tape = new FakeTape();
      tapes.push(tape);
      return tape;
    },
    isSupported: (type) => types.includes(type),
    now: () => clock,
    setTimer: (run) => timers.push(run),
    clearTimer: (timer) => {
      timers[(timer as number) - 1] = () => undefined;
    },
  };
  const recorder = createVoiceRecorder(browser, { onState: (s) => states.push(s), recorded });
  return {
    ...{ recorder, tracks, tapes, timers, states, recorded },
    /** The browser's answer to the question for the microphone. */
    answer: async (): Promise<void> => {
      give?.();
      await Promise.resolve();
      await Promise.resolve();
    },
    pass: (ms: number): void => {
      clock += ms;
    },
    isOff: (): boolean => tracks.every((track) => !track.isLive),
    kinds: (): readonly string[] => states.map((s) => s.kind),
  };
}
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('voiceTypeOf', () => {
  it('is the first format that the browser records', () => {
    expect(voiceTypeOf((type) => type.startsWith('audio/'))).toBe('audio/webm;codecs=opus');
    expect(voiceTypeOf((type) => type === 'audio/mp4')).toBe('audio/mp4');
    expect(voiceTypeOf(() => false)).toBeNull();
  });
  it('names a recording after its format', () => {
    expect(voiceName('audio/webm;codecs=opus')).toBe('Voice note.webm');
    expect(voiceName('audio/mp4')).toBe('Voice note.m4a');
  });
});

describe('a recording', () => {
  it('asks for the microphone only when started', async () => {
    const { recorder, tracks, answer, kinds } = setup();
    expect(tracks).toHaveLength(0);
    expect(recorder.state()).toEqual({ kind: 'idle' });
    recorder.start();
    expect(kinds()).toEqual(['asking']);
    await answer();
    expect(recorder.state()).toEqual({ kind: 'recording', startedAt: 1_000 });
    expect(tracks.every((track) => track.isLive)).toBe(true);
  });

  it('hands out what was heard, and the microphone is off at once', async () => {
    const { recorder, answer, pass, isOff, recorded, kinds } = setup();
    recorder.start();
    await answer();
    pass(42_000);
    recorder.stop();
    expect(isOff()).toBe(true);
    await settle();
    expect(recorded).toHaveBeenCalledTimes(1);
    const [blob, ms] = recorded.mock.calls[0] ?? [];
    expect(await blob?.text()).toBe('heard');
    expect(blob?.type).toBe('audio/webm;codecs=opus');
    expect(ms).toBe(42_000);
    expect(kinds()).toEqual(['asking', 'recording', 'idle']);
  });

  it('is thrown away when cancelled, and the microphone is off', async () => {
    const { recorder, answer, isOff, recorded } = setup();
    recorder.start();
    await answer();
    recorder.cancel();
    expect(isOff()).toBe(true);
    expect(recorder.state()).toEqual({ kind: 'idle' });
    await settle();
    expect(recorded).not.toHaveBeenCalled();
  });

  it('releases a microphone that is granted after the person has left', async () => {
    const { recorder, answer, tracks, tapes, isOff } = setup();
    recorder.start();
    recorder.cancel();
    await answer();
    expect(tracks).toHaveLength(2);
    expect(isOff()).toBe(true);
    expect(tapes).toHaveLength(0);
    expect(recorder.state()).toEqual({ kind: 'idle' });
  });

  it('ends by itself after 15 minutes, and keeps what was heard', async () => {
    const { recorder, answer, timers, pass, isOff, recorded } = setup();
    recorder.start();
    await answer();
    pass(VOICE_MAX_MS);
    expect(timers).toHaveLength(1);
    timers[0]?.();
    expect(isOff()).toBe(true);
    await settle();
    expect(recorded).toHaveBeenCalledTimes(1);
    expect(recorded.mock.calls[0]?.[1]).toBe(VOICE_MAX_MS);
    expect(VOICE_MAX_MS).toBe(15 * 60_000);
  });

  it('says that the microphone was refused', async () => {
    for (const name of ['NotAllowedError', 'SecurityError']) {
      const { recorder, answer, tracks } = setup({ refuse: name });
      recorder.start();
      await answer();
      expect(recorder.state()).toEqual({ kind: 'refused' });
      expect(tracks).toHaveLength(0);
    }
  });

  it('says that there is no microphone', async () => {
    const { recorder, answer } = setup({ refuse: 'NotFoundError' });
    recorder.start();
    await answer();
    expect(recorder.state()).toEqual({ kind: 'failed' });
    // And can be tried again.
    recorder.start();
    expect(recorder.state()).toEqual({ kind: 'asking' });
  });

  it('turns the microphone off when the recording breaks', async () => {
    const { recorder, answer, tapes, isOff, recorded } = setup();
    recorder.start();
    await answer();
    tapes[0]?.onerror?.();
    expect(isOff()).toBe(true);
    expect(recorder.state()).toEqual({ kind: 'failed' });
    await settle();
    expect(recorded).not.toHaveBeenCalled();
  });

  it('turns the microphone off when the browser cannot record after all', async () => {
    const { recorder, answer, isOff } = setup({ types: [] });
    recorder.start();
    await answer();
    expect(isOff()).toBe(true);
    expect(recorder.state()).toEqual({ kind: 'failed' });
  });

  it('never runs twice at once', async () => {
    const { recorder, answer, tracks, tapes } = setup();
    recorder.start();
    recorder.start();
    await answer();
    recorder.start();
    expect(tracks).toHaveLength(2);
    expect(tapes).toHaveLength(1);
    // Stopping twice, or with nothing running, does no harm.
    recorder.stop();
    recorder.stop();
    recorder.cancel();
    await settle();
  });

  it('gives an empty recording to nobody', async () => {
    const { recorder, answer, tapes, recorded } = setup();
    recorder.start();
    await answer();
    const [tape] = tapes;
    if (tape !== undefined) {
      tape.stop = () => {
        tape.state = 'inactive';
        queueMicrotask(() => tape.onstop?.());
      };
    }
    recorder.stop();
    await settle();
    expect(recorded).not.toHaveBeenCalled();
    expect(recorder.state()).toEqual({ kind: 'failed' });
  });
});

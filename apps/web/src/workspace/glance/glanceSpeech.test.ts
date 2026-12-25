import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type SpeakOptions, speakGlanceText, stopGlanceSpeech } from './glanceSpeech';

/** A browser that refuses to play an element which was not started during the press. */
class FakeAudio {
  static pressed = true;
  static refuse = false;
  static made: FakeAudio[] = [];
  src = '';
  volume = 1;
  unlocked = false;
  paused = false;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeAudio.made.push(this);
  }
  play(): Promise<void> {
    if (FakeAudio.pressed) this.unlocked = true;
    return this.unlocked && !FakeAudio.refuse
      ? Promise.resolve()
      : Promise.reject(new Error('NotAllowedError'));
  }
  pause(): void {
    this.paused = true;
  }
}
class FakeUtterance {
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}

const options = (over: Partial<SpeakOptions> = {}): SpeakOptions => ({
  text: 'Hello **there**',
  voice: 'Kore',
  persona: 'warm',
  relayTtsEnabled: true,
  privacyCurtain: false,
  accessToken: null,
  ...over,
});
const later = (): Promise<void> => new Promise((r) => setTimeout(r, 5));

const spoken: string[] = [];
const browserVoice = (works: boolean): void => {
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  vi.stubGlobal('speechSynthesis', {
    getVoices: () => [],
    addEventListener: (_: string, heard: () => void) => heard(),
    removeEventListener: () => {},
    cancel: () => {},
    speak: (u: FakeUtterance) => {
      spoken.push(u.text);
      if (!works) return u.onerror?.();
      u.onstart?.();
      u.onend?.();
    },
  });
};
const relay = (answer: () => Promise<Response>): void => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      FakeAudio.pressed = false; // By now the press is too long ago.
      return answer();
    }),
  );
};

beforeEach(() => {
  FakeAudio.pressed = true;
  FakeAudio.refuse = false;
  spoken.length = 0;
  vi.stubGlobal('Audio', FakeAudio);
});
afterEach(() => {
  stopGlanceSpeech();
  vi.unstubAllGlobals();
});

describe('speakGlanceText', () => {
  it('plays an answer that comes long after the press, and says what it is doing', async () => {
    relay(async () => new Response('sound'));
    const phases: string[] = [];
    const done = speakGlanceText(options({ onPhase: (p) => phases.push(p) }));
    expect(phases).toEqual(['preparing']);
    await later();
    expect(phases).toEqual(['preparing', 'speaking']);
    const [audio] = FakeAudio.made;
    expect(audio?.src).toMatch(/^blob:/);
    audio?.onended?.();
    expect(await done).toBe('spoken');
  });

  it('uses the browser voice when the relay fails, or its sound may not play', async () => {
    browserVoice(true);
    relay(async () => new Response('no', { status: 502 }));
    expect(await speakGlanceText(options())).toBe('spoken');
    FakeAudio.refuse = true;
    relay(async () => new Response('sound'));
    expect(await speakGlanceText(options())).toBe('spoken');
    expect(spoken).toEqual(['Hello there', 'Hello there']);
  });

  it('says so when neither voice works', async () => {
    relay(async () => new Response('no', { status: 502 }));
    expect(await speakGlanceText(options())).toBe('failed');
    browserVoice(false);
    expect(await speakGlanceText(options())).toBe('failed');
  });

  it('can be stopped while it is being prepared, and stays silent then', async () => {
    browserVoice(true);
    let send = (_: Response): void => {};
    relay(() => new Promise((resolve) => (send = resolve)));
    const done = speakGlanceText(options());
    stopGlanceSpeech();
    send(new Response('sound'));
    expect(await done).toBe('stopped');
    expect(spoken).toEqual([]);
  });

  it('on the device only, it asks no relay and uses no voice from the network', async () => {
    browserVoice(true);
    relay(async () => new Response('sound'));
    expect(await speakGlanceText(options({ onDeviceOnly: true }))).toBe('failed');
    const voices = [
      { name: 'Cloud', lang: 'en-US', localService: false },
      { name: 'Here', lang: 'en-GB', localService: true },
    ];
    Object.assign(globalThis.speechSynthesis, { getVoices: () => voices.slice(0, 1) });
    expect(await speakGlanceText(options({ onDeviceOnly: true }))).toBe('failed');
    expect(spoken).toEqual([]);
    Object.assign(globalThis.speechSynthesis, { getVoices: () => voices });
    expect(await speakGlanceText(options({ onDeviceOnly: true }))).toBe('spoken');
    expect(fetch).not.toHaveBeenCalled();
  });
});

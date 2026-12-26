import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWearableMic, installLocalSpeech, type MicOptions } from './wearableMic';

type Results = readonly {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}[];

class FakeRecognition {
  static install: ReturnType<typeof vi.fn> | undefined;
  static last: FakeRecognition | null = null;
  static available: ((o: unknown) => Promise<string>) | undefined;
  processLocally = false;
  onresult: ((ev: { results: Results }) => void) | null = null;
  onerror: ((ev: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  aborted = false;
  constructor() {
    FakeRecognition.last = this;
  }
  track?: MediaStreamTrack;
  start(track?: MediaStreamTrack): void {
    if (track) this.track = track;
  }
  abort(): void {
    this.aborted = true;
    this.onend?.();
  }
  hear(...finals: readonly string[]): void {
    this.onresult?.({ results: finals.map((t) => ({ isFinal: true, 0: { transcript: t } })) });
  }
}

const listen = async (patch: Partial<MicOptions> = {}) => {
  vi.stubGlobal('SpeechRecognition', FakeRecognition);
  const mic = createWearableMic();
  const onDone = vi.fn();
  const started = await mic.start({
    lang: 'en-US',
    onDeviceOnly: false,
    onCaption: () => {},
    onDone,
    ...patch,
  });
  return { mic, onDone, started, rec: FakeRecognition.last };
};

afterEach(() => {
  vi.unstubAllGlobals();
  FakeRecognition.last = null;
  FakeRecognition.install = undefined;
  FakeRecognition.available = undefined;
});

describe('the microphone of Voice & glasses', () => {
  it('uses the chosen microphone for recognition and releases it on completion', async () => {
    const track = { readyState: 'live', stop: vi.fn() };
    const getUserMedia = vi.fn(async () => ({ getAudioTracks: () => [track] }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
    const { rec, onDone } = await listen({ deviceId: 'glasses' });
    expect(getUserMedia).toHaveBeenCalledWith({ audio: { deviceId: { exact: 'glasses' } } });
    expect(rec?.track).toBe(track);
    rec?.hear('what changed');
    rec?.onend?.();
    expect(onDone).toHaveBeenCalledWith('what changed', false);
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('releases a late microphone grant after stop without starting recognition', async () => {
    const track = { readyState: 'live', stop: vi.fn() };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => stream } });
    vi.stubGlobal('SpeechRecognition', FakeRecognition);
    const mic = createWearableMic();
    const start = mic.start({
      deviceId: 'glasses',
      lang: 'en-US',
      onDeviceOnly: false,
      onCaption: vi.fn(),
      onDone: vi.fn(),
    });
    mic.cancel();
    expect(await start).toBe('cancelled');
    expect(FakeRecognition.last?.track).toBeUndefined();
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('delivers what was said once, however often the browser repeats it', async () => {
    const { rec, onDone } = await listen();
    rec?.hear('remind me');
    rec?.hear('remind me', 'to call Sam');
    rec?.onend?.();
    expect(onDone.mock.calls).toEqual([['remind me to call Sam', false]]);
  });

  it('closes on cancel and delivers nothing, not even words already final', async () => {
    const { mic, rec, onDone } = await listen();
    rec?.hear('remind me to call Sam');
    mic.cancel();
    expect(rec?.aborted).toBe(true);
    rec?.onend?.();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('without cloud speech it does not start unless the browser stays on the device', async () => {
    expect(await listen({ onDeviceOnly: true })).toMatchObject({
      started: 'not_on_device',
      rec: null,
    });
    FakeRecognition.available = async () => 'downloadable';
    expect(await listen({ onDeviceOnly: true })).toMatchObject({
      started: 'not_on_device',
      rec: null,
    });
    FakeRecognition.available = async () => 'available';
    const { started, rec } = await listen({ onDeviceOnly: true });
    expect(started).toBe('listening');
    expect(rec?.processLocally).toBe(true);
  });

  it('offers a local speech download and waits for an explicit request', async () => {
    FakeRecognition.available = async () => 'downloadable';
    FakeRecognition.install = vi.fn(async () => true);
    expect((await listen({ onDeviceOnly: true })).started).toBe('downloadable');
    expect(FakeRecognition.install).not.toHaveBeenCalled();
    expect(await installLocalSpeech('en-US')).toBe(true);
    expect(FakeRecognition.install).toHaveBeenCalledWith({
      langs: ['en-US'],
      processLocally: true,
    });
  });

  it('does not open after it was cancelled while asking the browser', async () => {
    vi.stubGlobal('SpeechRecognition', FakeRecognition);
    FakeRecognition.available = async () => 'available';
    const mic = createWearableMic();
    const start = mic.start({
      lang: 'en-US',
      onDeviceOnly: true,
      onCaption: () => {},
      onDone: () => {},
    });
    mic.cancel();
    expect(await start).toBe('cancelled');
    expect(FakeRecognition.last).toBeNull();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWearableMic, type MicOptions } from './wearableMic';

type Results = readonly {
  readonly isFinal: boolean;
  readonly 0: { readonly transcript: string };
}[];

class FakeRecognition {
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
  start(): void {}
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
  FakeRecognition.available = undefined;
});

describe('the microphone of Voice & glasses', () => {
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

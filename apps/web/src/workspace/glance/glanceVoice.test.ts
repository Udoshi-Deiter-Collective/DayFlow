import { afterEach, describe, expect, it, vi } from 'vitest';
import { type StartGeminiLiveOptions, startGeminiLiveSession } from './glanceVoice';

class FakeSocket {
  static readonly OPEN = 1;
  static last: FakeSocket;
  readonly sent: Record<string, unknown>[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => Promise<void>) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    FakeSocket.last = this;
  }
  send(text: string): void {
    this.sent.push(JSON.parse(text) as Record<string, unknown>);
  }
  close(): void {}
}
const processor = {
  connect: () => {},
  disconnect: () => {},
  onaudioprocess: null as null | ((e: object) => void),
};
class FakeContext {
  sampleRate = 16_000;
  currentTime = 0;
  destination = {};
  createGain = () => ({ gain: { value: 1 }, connect: () => {}, disconnect: () => {} });
  createMediaStreamSource = () => ({ connect: () => {}, disconnect: () => {} });
  createScriptProcessor = () => processor;
  close = async () => {};
}

const start = async (over: Partial<StartGeminiLiveOptions> = {}, mic?: Error) => {
  const track = { stop: vi.fn() };
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('window', { AudioContext: FakeContext });
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: async () => {
        if (mic) throw mic;
        return { getTracks: () => [track] };
      },
    },
  });
  vi.stubGlobal('fetch', async () =>
    Response.json({ wsUrl: 'wss://x', model: 'm', systemInstruction: 's', tools: [{ name: 'a' }] }),
  );
  const onError = vi.fn();
  const none = (): void => {};
  const handle = await startGeminiLiveSession({
    voice: 'Kore',
    persona: 'warm',
    context: '',
    privacyCurtain: false,
    accessToken: null,
    onState: none,
    onLevel: none,
    onUserTranscript: none,
    onModelTranscript: none,
    onTurnComplete: none,
    onToolCall: () => ({ ok: true }),
    onError,
    onClose: none,
    ...over,
  });
  return { handle, onError, track, socket: FakeSocket.last };
};

afterEach(() => vi.unstubAllGlobals());

describe('startGeminiLiveSession', () => {
  it('offers the caller its own tools and sends sound as realtimeInput.audio', async () => {
    const tool = { name: 'b', description: '', parameters: {} };
    const { socket } = await start({ tools: [tool] });
    socket.onopen?.();
    expect(socket.sent[0]).toMatchObject({
      setup: { tools: [{ functionDeclarations: [{ name: 'a' }, { name: 'b' }] }] },
    });
    await socket.onmessage?.({ data: '{"setupComplete":{}}' });
    processor.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4) } });
    expect(socket.sent[1]).toEqual({
      realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: 'AAAAAAAAAAA=' } },
    });
  });

  it('says so when the connection ends before it could listen, and frees the microphone', async () => {
    const { socket, onError, track } = await start();
    socket.onclose?.();
    expect(onError).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalled();
  });

  it('explains a refused microphone', async () => {
    const refused = Object.assign(new Error('x'), { name: 'NotAllowedError' });
    await expect(start({}, refused)).rejects.toThrow(/microphone is blocked/);
  });
});

import type { Page, WebSocketRoute } from '@playwright/test';

/** A relay with Glance Live, and a Gemini that says what the test tells it to. No real voice. */
export interface FakeLive {
  /** What the page sent, parsed. */
  readonly sent: Record<string, unknown>[];
  /** What the page asked the relay for a session with. */
  readonly asked: string[];
  send(message: object): void;
}

export async function fakeLive(
  page: Page,
  { microphone = 'allowed' }: { readonly microphone?: 'allowed' | 'blocked' } = {},
): Promise<FakeLive> {
  const fakeMicrophone = (mic: string): void => {
    navigator.mediaDevices.getUserMedia = async () => {
      if (mic === 'blocked') throw new DOMException('no', 'NotAllowedError');
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const out = ctx.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      Object.assign(window, { testMicrophone: out.stream });
      return out.stream;
    };
  };
  // For the page that is open, and for the next one.
  await page.evaluate(fakeMicrophone, microphone);
  await page.addInitScript(fakeMicrophone, microphone);
  await page.route('**/v1/assistant/status', (route) =>
    route.fulfill({
      json: {
        enabled: true,
        provider: 'gemini',
        streaming: true,
        tts: { enabled: true, voice: 'Kore' },
        capabilities: { liveVoice: true, searchGrounding: true, deepMode: true },
      },
    }),
  );
  const asked: string[] = [];
  await page.route('**/v1/assistant/live/token', (route) => {
    asked.push(route.request().postData() ?? '');
    return route.fulfill({
      json: {
        wsUrl: 'ws://live.test/session',
        model: 'models/test',
        systemInstruction: 'test',
        tools: [{ name: 'control_dayflow' }],
      },
    });
  });
  const sent: Record<string, unknown>[] = [];
  let socket: WebSocketRoute | null = null;
  await page.routeWebSocket('ws://live.test/session', (ws) => {
    socket = ws;
    ws.onMessage((data) => {
      const message = JSON.parse(String(data)) as Record<string, unknown>;
      sent.push(message);
      if (message['setup']) ws.send(JSON.stringify({ setupComplete: {} }));
    });
  });
  return {
    sent,
    asked,
    send: (message) => {
      if (socket === null) throw new Error('Live has not connected');
      socket.send(JSON.stringify(message));
    },
  };
}

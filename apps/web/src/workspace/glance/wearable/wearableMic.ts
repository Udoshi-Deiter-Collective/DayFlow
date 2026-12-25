/**
 * One spoken request through the browser's speech recognition. Cancelling closes the microphone and
 * throws away what was heard; the browser's own `stop()` would still deliver it.
 */

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onresult:
    | ((ev: {
        readonly results: ArrayLike<{
          readonly isFinal?: boolean;
          readonly 0?: { readonly transcript: string };
        }>;
      }) => void)
    | null;
  onerror: ((ev?: { readonly error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

interface RecognitionCtor {
  new (): RecognitionLike;
  /** Newer browsers say whether they can recognise a language without sending the sound away. */
  available?(options: {
    readonly langs: readonly string[];
    readonly processLocally: boolean;
  }): Promise<string>;
}

export type MicStart = 'listening' | 'unsupported' | 'not_on_device' | 'failed' | 'cancelled';

export interface MicOptions {
  readonly lang: string;
  readonly onDeviceOnly: boolean;
  readonly onCaption: (text: string) => void;
  /** Called once when the person has finished; `text` is empty when nothing was understood. */
  readonly onDone: (text: string, blocked: boolean) => void;
}

export interface WearableMic {
  start(options: MicOptions): Promise<MicStart>;
  cancel(): void;
}

const recognition = (): RecognitionCtor | null => {
  const scope = globalThis as unknown as Readonly<Record<string, unknown>>;
  const ctor = scope['SpeechRecognition'] ?? scope['webkitSpeechRecognition'];
  return typeof ctor === 'function' ? (ctor as RecognitionCtor) : null;
};

const canStayOnDevice = async (ctor: RecognitionCtor, lang: string): Promise<boolean> => {
  try {
    return (await ctor.available?.({ langs: [lang], processLocally: true })) === 'available';
  } catch {
    return false;
  }
};

export const createWearableMic = (): WearableMic => {
  let current: RecognitionLike | null = null;
  let attempt = 0;

  const release = (): void => {
    const rec = current;
    current = null;
    if (rec === null) return;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
    rec.abort();
  };

  const cancel = (): void => {
    attempt += 1;
    release();
  };

  return {
    cancel,
    start: async ({ lang, onDeviceOnly, onCaption, onDone }) => {
      cancel();
      const mine = attempt;
      const Ctor = recognition();
      if (Ctor === null) return 'unsupported';
      if (onDeviceOnly && !(await canStayOnDevice(Ctor, lang))) {
        return mine === attempt ? 'not_on_device' : 'cancelled';
      }
      if (mine !== attempt) return 'cancelled';

      const rec = new Ctor();
      rec.lang = lang;
      rec.continuous = false;
      rec.interimResults = true;
      if (onDeviceOnly) rec.processLocally = true;
      let heard = '';
      rec.onresult = (ev) => {
        const parts = Array.from(ev.results, (r) => ({
          final: r.isFinal === true,
          text: r[0]?.transcript ?? '',
        }));
        heard = parts
          .filter((p) => p.final)
          .map((p) => p.text.trim())
          .join(' ');
        onCaption(parts.map((p) => p.text).join(' '));
      };
      const finish = (blocked: boolean): void => {
        const text = blocked ? '' : heard.trim();
        release();
        onDone(text, blocked);
      };
      rec.onerror = (ev) => {
        // Without words an error only means that nobody spoke; `onend` follows by itself.
        if (ev?.error === 'no-speech') return;
        heard = '';
        finish(ev?.error === 'not-allowed' || ev?.error === 'service-not-allowed');
      };
      rec.onend = () => finish(false);
      current = rec;
      try {
        rec.start();
        return 'listening';
      } catch {
        release();
        return 'failed';
      }
    },
  };
};

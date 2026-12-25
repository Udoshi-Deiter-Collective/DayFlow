import type { TimelineBody } from '@dayflow/messenger';

/** Files as the package would hand them out, made in this page. */

type FileBody = Extract<TimelineBody, { readonly kind: 'file' }>;
const DAY = 24 * 60 * 60 * 1000;

export const fileBody = (
  name: string,
  shows: FileBody['shows'],
  sentAt: number,
  more: Partial<FileBody> = {},
): FileBody => ({
  ...{ kind: 'file', name, size: 4_404_019, shows, mayRun: false, text: '' },
  until: sentAt + 90 * DAY,
  ...more,
});

/** One red pixel. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
const bytes = (base64: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
/** A page that would change the title if it ever ran. */
export const PAGE_THAT_RUNS = '<!doctype html><script>document.title = "ran"</script>';

export const coded = (code: string): Error => Object.assign(new Error(code), { code });

/** What `openFile` answers for a file of this name: the type says what its content is. */
export function fakeContent(name: string): Blob {
  if (name === 'damaged.jpg') throw coded('damaged');
  if (name === 'gone.pdf') throw coded('expired');
  if (name === 'offline.pdf') throw coded('no_answer');
  // Named and stated as a picture, but its content is a page.
  if (name === 'page.png' || name === 'voice.webm.html') {
    return new Blob([PAGE_THAT_RUNS], { type: 'application/octet-stream' });
  }
  if (/\.(jpg|png)$/.test(name)) return new Blob([bytes(PNG)], { type: 'image/png' });
  if (name.endsWith('.webm')) return new Blob([silence()], { type: 'audio/wav' });
  return new Blob([`Content of ${name}`], { type: 'application/octet-stream' });
}

/** A second of silence that every browser plays. */
function silence(): Uint8Array<ArrayBuffer> {
  const [rate, seconds] = [8000, 1];
  const data = new Uint8Array(44 + rate * seconds).fill(128);
  const view = new DataView(data.buffer);
  const text = (at: number, value: string): void =>
    [...value].forEach((c, i) => void view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + rate * seconds, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);
  view.setUint16(32, 1, true);
  view.setUint16(34, 8, true);
  text(36, 'data');
  view.setUint32(40, rate * seconds, true);
  return data;
}

export const pause = (ms: number, stop: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    stop.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(coded('stopped'));
    });
    if (stop.aborted) reject(coded('stopped'));
  });

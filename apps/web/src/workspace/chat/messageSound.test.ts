import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Message } from './api';
import { createMessageSound } from './messageSound';

const heard: [string, number][] = [];
const message: Message = {
  id: 42,
  roomId: 'room',
  senderId: 'bob',
  kind: 'text',
  text: 'Hello',
  at: new Date().toISOString(),
  reactions: [],
  file: null,
  noPreview: false,
  clientId: null,
};

beforeEach(() => {
  heard.length = 0;
  vi.stubGlobal('document', { hidden: false });
  vi.stubGlobal('navigator', {});
  vi.stubGlobal(
    'Audio',
    class {
      volume = 1;
      constructor(readonly src: string) {}
      async play() {
        heard.push([this.src, this.volume]);
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('plays either clip at original volume with a 5% cutoff, once per message', () => {
  const sound = createMessageSound();
  const random = vi.spyOn(Math, 'random').mockReturnValueOnce(0.04999).mockReturnValue(0.05);
  sound(message, 'alice');
  sound(message, 'alice');
  sound({ ...message, id: 43, kind: 'file' }, 'alice');
  expect(random).toHaveBeenCalledTimes(2);
  expect(heard).toEqual([
    ['/sounds/dayflow-alert.mp3', 1],
    ['/sounds/message.mp3', 1],
  ]);
});

it('ignores self, call records, stale deliveries and missing accounts', () => {
  const sound = createMessageSound();
  sound(message, 'bob');
  sound({ ...message, kind: 'call' }, 'alice');
  sound({ ...message, at: new Date(0).toISOString() }, 'alice');
  sound(message, undefined);
  expect(heard).toEqual([]);
});

it('stays silent when another tab has the playback lock', async () => {
  const request = vi.fn(async (_key, _options, callback) => callback(null));
  vi.stubGlobal('navigator', { locks: { request } });
  createMessageSound()(message, 'alice');
  expect(request).toHaveBeenCalledOnce();
  expect(heard).toEqual([]);
});

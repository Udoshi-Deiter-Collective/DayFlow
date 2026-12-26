import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MessageTransport } from '../transport';
import { shareAcrossTabs, type TabLocks } from './shared-tabs';

/** Web Locks as far as they are used: one holder, the others wait their turn. */
function fakeLocks(): TabLocks {
  let isHeld = false;
  const queue: (() => void)[] = [];
  const grant = async (work: () => Promise<void>): Promise<void> => {
    isHeld = true;
    try {
      await work();
    } finally {
      isHeld = false;
      queue.shift()?.();
    }
  };
  return {
    ifFree: (work) =>
      new Promise((resolve) => {
        if (isHeld) return resolve(false);
        void grant(work);
        resolve(true);
      }),
    wait: (work) => {
      if (isHeld) queue.push(() => void grant(work));
      else void grant(work);
    },
  };
}

const listeners = () => ({
  message: vi.fn(),
  changed: vi.fn(),
  rooms: vi.fn(),
  health: vi.fn(),
  approval: vi.fn(),
});
const message = { id: 1, text: 'hello' } as never;

function world() {
  const locks = fakeLocks();
  const made: {
    send: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    tell: ReturnType<typeof listeners>;
  }[] = [];
  const name = `test-${Math.random()}`;
  const open: MessageTransport[] = [];
  const tab = async () => {
    const own = listeners();
    const transport = await shareAcrossTabs({
      name,
      locks,
      listeners: own,
      fromRelay: (m) => m,
      create: async (tell) => {
        const real = { send: vi.fn(async () => message), dispose: vi.fn(), tell: tell as never };
        made.push(real);
        return real as unknown as MessageTransport;
      },
    });
    open.push(transport);
    return { transport, listeners: own };
  };
  return { tab, made, open };
}

let current: ReturnType<typeof world> | undefined;
afterEach(() => {
  for (const t of current?.open ?? []) t.dispose();
});
const settle = () => new Promise((r) => setTimeout(r, 20));

describe('Matrix shared by the tabs of a browser', () => {
  it('runs in one tab only, and the others send through it', async () => {
    current = world();
    const first = await current.tab();
    const second = await current.tab();
    expect(current.made).toHaveLength(1);
    await expect(second.transport.send('room', 'hello', 'c1', false)).resolves.toEqual(message);
    expect(current.made[0]?.send).toHaveBeenCalledWith('room', 'hello', 'c1', false);
    await first.transport.send('room', 'hello', 'c2', false);
    expect(current.made[0]?.send).toHaveBeenCalledTimes(2);
  });

  it('tells every tab what arrives', async () => {
    current = world();
    const first = await current.tab();
    const second = await current.tab();
    current.made[0]?.tell.message(message);
    current.made[0]?.tell.health(false);
    await settle();
    for (const t of [first, second]) {
      expect(t.listeners.message).toHaveBeenCalledWith(message);
      expect(t.listeners.health).toHaveBeenCalledWith(false);
    }
  });

  it('passes a refusal back with its code', async () => {
    current = world();
    await current.tab();
    const second = await current.tab();
    current.made[0]?.send.mockRejectedValueOnce(Object.assign(new Error('no'), { code: 'NOPE' }));
    await expect(second.transport.send('room', 'x', 'c', false)).rejects.toMatchObject({
      message: 'no',
      code: 'NOPE',
    });
  });

  it('moves to another tab when the running one closes, which is asked to load again', async () => {
    current = world();
    const first = await current.tab();
    const second = await current.tab();
    first.transport.dispose();
    await settle();
    expect(current.made).toHaveLength(2);
    expect(current.made[0]?.dispose).toHaveBeenCalled();
    expect(second.listeners.rooms).toHaveBeenCalled();
    await second.transport.send('room', 'after', 'c3', false);
    expect(current.made[1]?.send).toHaveBeenCalledWith('room', 'after', 'c3', false);
  });
});

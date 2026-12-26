import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Room } from './api';
import { asKnown, isMarked, mayBeSealed } from './sealedRooms';

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const room = (patch: Partial<Room> = {}): Room => ({
  id: 'r1',
  isGroup: false,
  title: null,
  members: ['ann', 'ben'],
  unread: 0,
  lastAt: '2026-01-01T00:00:00.000Z',
  last: null,
  ...patch,
});

describe('a chat once seen encrypted', () => {
  it('stays encrypted, in its own Matrix room, whatever the server says later', () => {
    asKnown('ann', room({ encrypted: true, matrixRoomId: '!a:x' }));
    for (const told of [room({ matrixRoomId: '!other:x' }), room()]) {
      expect(asKnown('ann', told)).toMatchObject({ encrypted: true, matrixRoomId: '!a:x' });
    }
  });

  it('is remembered per account, and nothing else is marked', () => {
    asKnown('ann', room({ encrypted: true, matrixRoomId: '!a:x' }));
    expect(isMarked('ann', 'r1')).toBe(true);
    expect(isMarked('ben', 'r1')).toBe(false);
    const other = room({ id: 'r2', matrixRoomId: '!b:x' });
    expect(asKnown('ann', other)).toBe(other);
  });

  it('is still known on this page when nothing can be stored', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
    });
    asKnown('cat', room({ encrypted: true }));
    expect(isMarked('cat', 'r1')).toBe(true);
  });
});

describe('asking the server about a link', () => {
  it('is left alone where the chat is or is about to be encrypted', () => {
    expect(mayBeSealed(room({ encrypted: true, matrixRoomId: '!a:x' }), false)).toBe(true);
    expect(mayBeSealed(room(), true)).toBe(true);
    expect(mayBeSealed(room({ matrixRoomId: '!a:x' }), true)).toBe(false);
    expect(mayBeSealed(room(), false)).toBe(false);
  });
});

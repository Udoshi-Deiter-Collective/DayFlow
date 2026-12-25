import { afterEach, describe, expect, it, vi } from 'vitest';
import { asksBeforeSignOut, hasMark, signOutRequest } from './signOutRequest';

const REQUEST = { kind: 'sign_out' } as const;
const NOTE = 'dayflow-messenger-note';

const storage = (entries: Readonly<Record<string, string>>): object =>
  Object.assign(Object.create({ getItem: (key: string) => entries[key] ?? null }), entries);

/** Site data blocked: already naming the storage throws. */
const blockStorage = (name: 'localStorage' | 'indexedDB'): void => {
  Object.defineProperty(globalThis, name, {
    configurable: true,
    get: () => {
      throw new DOMException('Access is denied for this document.', 'SecurityError');
    },
  });
};
const databases = (...names: string[]): void => {
  vi.stubGlobal('indexedDB', { databases: async () => names.map((name) => ({ name })) });
};

afterEach(() => {
  signOutRequest.set(null);
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, 'localStorage');
  Reflect.deleteProperty(globalThis, 'indexedDB');
});

describe('marks of the messenger in this browser', () => {
  it('finds them by their name', () => {
    vi.stubGlobal('localStorage', storage({ [NOTE]: 'on' }));
    expect(hasMark()).toBe(true);
    vi.stubGlobal('localStorage', storage({ 'df-alpha-v1': '{}' }));
    expect(hasMark()).toBe(false);
  });

  it('does not throw where the browser blocks or lacks the storage', () => {
    blockStorage('localStorage');
    expect(hasMark()).toBeNull();
    Reflect.deleteProperty(globalThis, 'localStorage');
    vi.stubGlobal('localStorage', null);
    expect(hasMark()).toBeNull();
  });
});

describe('the question before a sign-out', () => {
  it('is asked only with messages in this browser', async () => {
    vi.stubGlobal('localStorage', storage({ 'dayflow-messenger-unsent': '1' }));
    expect(await asksBeforeSignOut(REQUEST)).toBe(false);
    expect(signOutRequest.getSnapshot()).toBeNull();
    vi.stubGlobal('localStorage', storage({ [NOTE]: 'on' }));
    expect(await asksBeforeSignOut(REQUEST)).toBe(true);
    expect(signOutRequest.getSnapshot()).toBe(REQUEST);
  });

  it('is still asked if the note cannot be read but messages are there', async () => {
    blockStorage('localStorage');
    databases('other', 'dayflow-messenger-ABC-chat');
    expect(await asksBeforeSignOut(REQUEST)).toBe(true);
    expect(signOutRequest.getSnapshot()).toBe(REQUEST);
  });

  it('does not stand in the way where nothing can be read or nothing is there', async () => {
    blockStorage('localStorage');
    databases('other');
    expect(await asksBeforeSignOut(REQUEST)).toBe(false);
    Reflect.deleteProperty(globalThis, 'indexedDB');
    blockStorage('indexedDB');
    expect(await asksBeforeSignOut(REQUEST)).toBe(false);
  });
});

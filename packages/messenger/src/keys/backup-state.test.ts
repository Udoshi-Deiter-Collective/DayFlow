import { EventEmitter } from 'node:events';
import { ClientEvent, type MatrixClient, MatrixError, SyncState } from 'matrix-js-sdk';
import { type CryptoApi, CryptoEvent } from 'matrix-js-sdk/lib/crypto-api/index.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BackupFacts, backupState, createBackupWatch } from './backup-state.js';

const FACTS: BackupFacts = {
  ...{ isOnline: true, hasCaughtUp: true, onServer: '2', inUse: '2' },
  ...{ hasNothingLeft: true, waiting: 0, isFailing: false },
};

describe('the state of the backup', () => {
  it.each<[string, Partial<BackupFacts>]>([
    ['complete', {}],
    ['running', { waiting: 1 }],
    ['running', { hasNothingLeft: false }],
    ['paused', { isOnline: false }],
    ['paused', { isFailing: true }],
    ['none', { onServer: null, inUse: null }],
    ['unknown', { onServer: undefined }],
    ['unknown', { hasCaughtUp: false }],
    ['unknown', { inUse: '1' }],
    ['unknown', { inUse: null }],
  ])('%s: %o', (state, over) => {
    expect(backupState({ ...FACTS, ...over })).toBe(state);
  });
});

describe('the watch', () => {
  const HOME = 'https://matrix.test/_matrix/client/v3/room_keys/keys?version=2';
  const body = JSON.stringify({ rooms: { '!r': { sessions: { s1: {} } } } });
  const upload = { method: 'PUT', body };
  let onServer: string | null = '2';
  let inBackup: readonly string[] = [];
  let events = new EventEmitter();
  let stop = new AbortController();
  let watch = createBackupWatch();
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const state = () => watch.state.getSnapshot();

  const notFound = () => new MatrixError({ errcode: 'M_NOT_FOUND' }, 404);
  beforeEach(async () => {
    vi.useFakeTimers();
    onServer = '2';
    inBackup = [];
    events = new EventEmitter();
    stop = new AbortController();
    watch = createBackupWatch();
    const matrix = Object.assign(events, {
      http: {
        authedRequest: async (_method: string, path: string): Promise<unknown> => {
          const key = /keys\/.+\/(.+)$/.exec(path)?.[1];
          if (key !== undefined) {
            if (inBackup.includes(key)) return {};
            throw notFound();
          }
          if (onServer === null) throw notFound();
          return { version: onServer };
        },
      },
    }) as unknown as MatrixClient;
    const crypto = { getActiveSessionBackupVersion: async () => onServer } as unknown as CryptoApi;
    watch.start(matrix, crypto, stop.signal);
  });
  afterEach(() => {
    stop.abort();
    vi.useRealTimers();
  });

  const sync = async (catchingUp = false): Promise<void> => {
    events.emit(ClientEvent.Sync, SyncState.Syncing, null, { catchingUp });
    await settle();
  };
  const nothingLeft = async (): Promise<void> => {
    events.emit(CryptoEvent.KeyBackupSessionsRemaining, 0);
    await settle();
  };
  const keyArrives = async (): Promise<void> => {
    const content = { room_id: '!r', session_id: 's1' };
    events.emit(ClientEvent.ReceivedToDeviceMessage, { message: { type: 'm.room_key', content } });
    await settle();
  };

  it('is complete only after the sync has caught up and nothing is left', async () => {
    expect(state()).toBe('unknown');
    await sync(true);
    await nothingLeft();
    expect(state()).toBe('unknown');
    await sync();
    expect(state()).toBe('complete');
  });

  it('runs from a new key to its upload, and pauses in between if that fails', async () => {
    await sync();
    await nothingLeft();
    await keyArrives();
    expect(state()).toBe('running');
    const answers = [new Response(null, { status: 503 }), Response.json({})];
    const send = watch.watch(async () => answers.shift() ?? Promise.reject(new Error('offline')));
    await send(HOME, upload);
    expect(state()).toBe('paused');
    await send(HOME, upload);
    expect(state()).toBe('complete');
    await expect(send(HOME, upload)).rejects.toThrow('offline');
    expect(state()).toBe('paused');
  });

  it('sees a key that was in the backup before', async () => {
    await sync();
    await nothingLeft();
    await keyArrives();
    inBackup = ['s1'];
    await vi.advanceTimersByTimeAsync(16_000);
    expect(state()).toBe('complete');
  });

  it('does not take "nothing left" as an answer for keys that are being added', async () => {
    await sync();
    await nothingLeft();
    let added = (): void => undefined;
    const adding = watch.whileAdding([['!r', 's1']], () => new Promise<void>((r) => (added = r)));
    await nothingLeft();
    expect(state()).toBe('running');
    added();
    await adding;
    expect(state()).toBe('running');
    await nothingLeft();
    expect(state()).toBe('complete');
  });

  it('says none if the server certainly has none', async () => {
    onServer = null;
    await sync();
    expect(state()).toBe('none');
  });
});

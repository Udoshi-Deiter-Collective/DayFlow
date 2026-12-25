import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMessengerClient } from './client.js';
import type { OpenResult, SessionResult } from './contract.js';

const PACKAGE = join(import.meta.dirname, '..');
const ROOT = join(PACKAGE, '..', '..');

interface Manifest {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
}
const manifest = (path: string): Manifest => JSON.parse(readFileSync(path, 'utf8')) as Manifest;

describe('the interface', () => {
  it.each(['contract', 'index', 'client'])('%s.d.ts names nothing of the SDK', (name) => {
    const types = readFileSync(join(PACKAGE, 'dist', `${name}.d.ts`), 'utf8');
    expect(types).not.toMatch(/matrix-js-sdk|@matrix-org/);
  });

  it('keeps a certain and an unclear end apart, and a switch cannot forget one', () => {
    const session = (kind: Exclude<SessionResult['kind'], 'session' | 'unreachable'>): string => {
      switch (kind) {
        case 'ended':
          return 'wipe';
        case 'signed_out':
        case 'mismatch':
        case 'replaced':
        case 'refused':
          return 'keep';
      }
    };
    // @ts-expect-error 'signed_out' is missing
    const open = (kind: OpenResult['kind']): string => {
      switch (kind) {
        case 'open':
        case 'other_tab':
        case 'unsupported':
        case 'unavailable':
        case 'ended':
          return kind;
      }
    };
    expect(session('ended')).not.toBe(session('signed_out'));
    expect(open('ended')).toBe('ended');
  });
});

describe('the SDK version', () => {
  it('is exact, here and for the one live test that uses the SDK itself', () => {
    expect(manifest(join(PACKAGE, 'package.json')).dependencies?.['matrix-js-sdk']).toBe('45.4.0');
    expect(manifest(join(ROOT, 'package.json')).devDependencies?.['matrix-js-sdk']).toBe('45.4.0');
  });

  it('stands in no other manifest', () => {
    const others = ['packages', 'apps', 'services'].flatMap((group) =>
      readdirSync(join(ROOT, group))
        .filter((name) => name !== 'messenger')
        .map((name) => join(ROOT, group, name, 'package.json'))
        .filter((path) => existsSync(path)),
    );
    expect(others.length).toBeGreaterThan(5);
    for (const path of others) expect(readFileSync(path, 'utf8')).not.toContain('matrix-js-sdk');
  });
});

describe('createMessengerClient', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['locks', 'indexedDB', 'WebAssembly'])('is unsupported without %s', async (missing) => {
    vi.stubGlobal('navigator', missing === 'locks' ? {} : { locks: {} });
    vi.stubGlobal('indexedDB', missing === 'indexedDB' ? undefined : {});
    if (missing === 'WebAssembly') vi.stubGlobal('WebAssembly', undefined);
    const result = await createMessengerClient({
      accountScope: 'a',
      relay: {
        openSession: () => Promise.reject(new Error('must not be asked')),
        bindIdentityReset: () => Promise.reject(new Error('must not be asked')),
      },
      now: () => 0,
    });
    expect(result).toEqual({ kind: 'unsupported' });
  });
});

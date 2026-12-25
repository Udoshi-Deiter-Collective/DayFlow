import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, expect, it } from 'vitest';

/** The live web server, on a small site and without the relay. */

const SERVER = fileURLToPath(new URL('./server.mjs', import.meta.url));
let dist: string;
let origin: string;
let server: ChildProcess;

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const probe = createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => done(port));
    });
  });

beforeAll(async () => {
  dist = mkdtempSync(join(tmpdir(), 'dayflow-web-server-'));
  mkdirSync(join(dist, 'alpha'));
  mkdirSync(join(dist, 'discover'));
  writeFileSync(join(dist, 'discover/index.html'), 'product tour');
  writeFileSync(join(dist, 'index.html'), 'the app');
  writeFileSync(join(dist, 'alpha/publishers.json'), '[]');
  const port = await freePort();
  origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [SERVER], {
    env: {
      DAYFLOW_WEB_DIST: dist,
      DAYFLOW_WEB_PORT: String(port),
      // A closed port, because the default is the live relay.
      DAYFLOW_RELAY_INTERNAL_URL: 'http://127.0.0.1:9',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((done, fail) => {
    server.stdout?.once('data', () => done());
    server.once('exit', () => fail(new Error('The server did not start')));
  });
});
afterAll(() => {
  server.kill();
  rmSync(dist, { recursive: true, force: true });
});

it('serves the public product tour separately from the workspace', async () => {
  for (const path of ['/discover', '/discover/', '/discover?source=demo']) {
    const response = await fetch(origin + path);
    expect(await response.text()).toBe('product tour');
    expect(response.headers.get('content-type')).toContain('text/html');
  }
  expect(await (await fetch(origin + '/')).text()).toBe('the app');
});

it('answers every page of the app with the app, and lets browsers ask again', async () => {
  // Not a plain import, because the types of this folder know no browser.
  const router = './src/workspace/router.ts';
  const { WORKSPACE_ROUTES } = (await import(router)) as {
    readonly WORKSPACE_ROUTES: readonly string[];
  };
  expect(WORKSPACE_ROUTES).toContain('messages');
  for (const route of WORKSPACE_ROUTES) {
    for (const path of [`/${route}`, `/${route}/`, `/${route}?a=1`, `/next/${route}`]) {
      const response = await fetch(origin + path, { redirect: 'manual' });
      expect([path, response.status, await response.text()]).toEqual([path, 200, 'the app']);
      expect(response.headers.get('cache-control')).toBe('no-cache');
      expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    }
  }
  expect((await fetch(`${origin}/messages/other`)).status).toBe(404);
});

it('serves the stop page as itself, never the app, and tells nobody where the reader came from', async () => {
  writeFileSync(join(dist, 'stop-start-again.html'), 'the stop page');
  for (const path of ['/stop-start-again.html', '/stop-start-again.html?a=1']) {
    const response = await fetch(origin + path, { redirect: 'manual' });
    expect([path, response.status, await response.text()]).toEqual([path, 200, 'the stop page']);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('cache-control')).toBe('no-cache');
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  }
});

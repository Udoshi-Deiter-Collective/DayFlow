import { randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { connectPeople, say, startRoom, turnOn, useBrowsers } from './browser.js';
import {
  type Examined,
  examine,
  formsOf,
  formsOfKey,
  formsOfRecoveryKey,
  foundIn,
  newControl,
  PLACES,
  storedIn,
  type World,
} from './canary.js';
import { useRealRelay } from './real-relay.js';
import { compose, composeBytes } from './support.js';

/**
 * The search itself: every form is found when the control is written in that form, and every place
 * holds a control that got there the way real data does. Nothing here looks for a secret.
 */

const relay = useRealRelay();
const browsers = useBrowsers(relay);

describe('the forms', () => {
  const value = 'control-81c2f0-ä';
  const written: Readonly<Record<string, (text: string) => string>> = {
    'as written': (text) => text,
    'JSON-escaped': (text) => JSON.stringify({ text }),
    'URL-encoded': (text) => `/path?name=${encodeURIComponent(text)}`,
    hex: (text) => `\\x${Buffer.from(`xx${text}yy`).toString('hex')}`,
    'UTF-16': (text) => Buffer.from(`xx${text}yy`, 'utf16le').toString('latin1'),
    'bytes of a file': (text) => Buffer.from(`\0\0${text}\0`).toString('latin1'),
  };
  it.each(Object.keys(written))('finds a text that is %s', (name) => {
    const place = `before ${written[name]?.(value)} after`;
    expect(foundIn(place, value)).not.toEqual([]);
    expect(foundIn(place, 'control-never-written-0e41')).toEqual([]);
  });

  it.each(['base64', 'base64url'] as const)('finds it in %s at every offset', (alphabet) => {
    // With bytes around it that put `-`, `_`, `+` and `/` into the two alphabets.
    for (const offset of [0, 1, 2, 3]) {
      const wrapped = Buffer.concat([
        Buffer.alloc(offset, 0xfb),
        Buffer.from(value),
        Buffer.alloc(3, 0xff),
      ]);
      expect(foundIn(wrapped.toString(alphabet), value), `offset ${offset}`).not.toEqual([]);
    }
  });

  it('finds a recovery key without its spaces, and any two neighboring groups of it', () => {
    const key = 'EsTc 9Qw2 Lm4K xYz7 AbCd 3fGh JkLm NpQr StUv WxYz 2345 6789';
    const groups = key.split(' ');
    expect(foundIn(`saved: ${groups.join('')}.`, key, 'recovery_key')).not.toEqual([]);
    expect(foundIn(`saved: ${groups.slice(4, 6).join(' ')}.`, key, 'recovery_key')).not.toEqual([]);
    expect(foundIn(`saved: ${groups.slice(9, 11).join('')}.`, key, 'recovery_key')).not.toEqual([]);
    // One group alone is four characters, which are everywhere.
    expect(foundIn(`saved: ${groups[3]}.`, key, 'recovery_key')).toEqual([]);
    expect(formsOfRecoveryKey(key).length).toBeGreaterThan(formsOf(key).length);
  });

  it('finds the bytes that a key in base64 stands for', () => {
    const bytes = randomBytes(32);
    const key = bytes.toString('base64').replace(/=+$/, '');
    for (const place of [
      bytes.toString('latin1'),
      bytes.toString('hex'),
      bytes.toString('base64url'),
      Buffer.concat([Buffer.from('ab'), bytes, Buffer.from('cd')]).toString('base64'),
      JSON.stringify([...bytes]),
      String([...bytes]),
    ]) {
      expect(foundIn(`.. ${place} ..`, key, 'key')).not.toEqual([]);
    }
    expect(foundIn(randomBytes(4096).toString('latin1'), key, 'key')).toEqual([]);
    expect(formsOfKey(key).every((form) => form.length >= 8)).toBe(true);
  });

  it('finds a short code only where it stands alone', () => {
    expect(foundIn('Your code: 482913\nIt ends soon.', '482913', 'short')).toEqual(['482913']);
    expect(foundIn('{"code":"482-913"}', '482-913', 'short')).toEqual(['482-913']);
    // Part of a longer number, and the fraction of a second in a time.
    expect(foundIn('id 1766482913004', '482913', 'short')).toEqual([]);
    expect(foundIn('2026-12-25 10:11:12.482913+00', '482913', 'short')).toEqual([]);
  });

  it('never looks for a form so short that it is found by chance', () => {
    for (const forms of [formsOf('abcdef'), formsOf('a longer text of words')]) {
      expect(forms.slice(1).every((form) => form.length >= 8)).toBe(true);
    }
  });
});

describe('the places', () => {
  let examined: readonly Examined[] = [];
  const serverOnly: World = { relay, browsers: [], deviceInRecords: 'none' };

  // First, and in one test: the browsers of a test are closed when it ends.
  it('are examined with two browsers that wrote to each other, and the browsers hold every kind of control', async () => {
    const [ann, ben] = [await browsers.newDevice(), await browsers.newDevice()];
    await connectPeople(relay, ann.person, ben.person);
    await turnOn(ann);
    await turnOn(ben);
    await say(ann, ben, await startRoom(ann, ben), 'a message, so that there is ciphertext');
    const world: World = {
      relay,
      browsers: [ann, ben].map(({ browser }) => ({ browser, kept: [] })),
      deviceInRecords: (await ann.browser.lab.ids()).deviceId,
    };

    // The console: also what a worker writes, at every level, and what a page throws.
    const control = newControl();
    // As text, because the types of this folder know neither a worker nor IndexedDB.
    await ann.browser.page.evaluate(`(async () => {
      const line = ${JSON.stringify(control)};
      const source = 'console.debug("worker ' + line + '"); postMessage(1);';
      const worker = new Worker(URL.createObjectURL(new Blob([source])));
      await new Promise((resolve) => { worker.onmessage = resolve; });
      for (const level of ['debug', 'info', 'warn', 'error', 'trace']) console[level](level + ' ' + line);
      setTimeout(() => { throw new Error('thrown ' + line); });
    })()`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    const lines = ann.browser.everyLine();
    for (const from of ['worker', 'debug', 'info', 'warn', 'error', 'trace', 'thrown']) {
      expect(lines, from).toContain(`${from} ${control}`);
    }

    // Storage: every kind of store, and the address.
    await ann.browser.page.evaluate(`(async () => {
      const control = ${JSON.stringify(control)};
      localStorage.setItem('canary-local', 'local ' + control);
      sessionStorage.setItem('canary-session', 'session ' + control);
      const cache = await caches.open('canary');
      await cache.put('/cached-' + control, new Response('cache ' + control));
      const db = await new Promise((resolve, reject) => {
        const request = indexedDB.open('canary');
        request.onupgradeneeded = () => request.result.createObjectStore('store');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const put = db.transaction('store', 'readwrite');
      put.objectStore('store').put({ deep: [new TextEncoder().encode('bytes ' + control)] }, 'key ' + control);
      await new Promise((resolve) => { put.oncomplete = resolve; });
      db.close();
      history.replaceState(null, '', '?address=' + control);
    })()`);
    const stored = await storedIn(ann.browser);
    for (const from of ['local ', 'session ', 'cache ', 'bytes ', 'key ', 'cached-', 'address=']) {
      expect(stored, from).toContain(`${from}${control}`);
    }
    expect(ann.browser.addresses().length).toBeGreaterThan(0);

    examined = await examine(world);
  }, 600_000);

  it('are at least twelve, each with a name of its own', () => {
    expect(PLACES.length).toBeGreaterThanOrEqual(12);
    expect(new Set(PLACES.map(({ name }) => name)).size).toBe(PLACES.length);
    expect(examined.map(({ name }) => name)).toEqual(PLACES.map(({ name }) => name));
  });

  it.each(PLACES.map(({ name }) => name))(
    '%s: the control is found, a text never used is not',
    (name) => {
      const place = examined.find((candidate) => candidate.name === name);
      expect(place?.control ?? '').not.toBe('');
      expect(place?.controlFound, `the control in: ${name}`).not.toEqual([]);
      expect(foundIn(place?.text ?? '', newControl())).toEqual([]);
    },
  );

  it('a gzip file in a container is unpacked before the search', async () => {
    const control = newControl();
    const packed = gzipSync(Buffer.from(`inside ${control}`)).toString('base64');
    const write = `mkdir -p /usr/local/apache2/logs && echo ${packed} | base64 -d > /usr/local/apache2/logs/old.log.gz`;
    await compose('exec', '-T', 'matrix-proxy', 'sh', '-c', write);
    const raw = await composeBytes(
      ...['exec', '-T', 'matrix-proxy', 'cat', '/usr/local/apache2/logs/old.log.gz'],
    );
    expect(raw.toString('latin1')).not.toContain(control);
    const proxy = PLACES.find(({ name }) => name === 'proxy log');
    expect(foundIn((await proxy?.read(serverOnly)) ?? '', control)).not.toEqual([]);
  });

  it('a place that cannot be read or holds nothing is an error, not "not found"', async () => {
    const consoleOf = PLACES.find(({ name }) => name === 'browser console');
    await expect(consoleOf?.putControl(serverOnly)).rejects.toThrow('No browser to look at');
    const requests = PLACES.find(({ name }) => name === 'requests of the browsers');
    await expect(requests?.putControl(serverOnly)).rejects.toThrow('sent no message');
    await expect(examine(serverOnly)).rejects.toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import {
  audioTypeOf,
  FILE_MAX_BYTES,
  fileUntil,
  fileView,
  isFileExpired,
  pictureTypeOf,
  safeFileName,
  shownTypeOf,
  statedTypeOf,
} from './files.js';

const bytes = (...parts: readonly (string | number)[]): Uint8Array =>
  new Uint8Array(
    parts.flatMap((part) =>
      typeof part === 'number' ? [part] : [...part].map((c) => c.charCodeAt(0)),
    ),
  );
const JPEG = bytes(0xff, 0xd8, 0xff, 0xe0, 'JFIF');
const PNG = bytes(0x89, 'PNG\r\n', 0x1a, 0x0a, 'rest');
const GIF = bytes('GIF89a', 1, 2);
const WEBP = bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 ');
const WEBM = bytes(0x1a, 0x45, 0xdf, 0xa3, 1);
const OGG = bytes('OggS', 0);
const MP4 = bytes(0, 0, 0, 0x18, 'ftypmp42');
const HTML = bytes('<!doctype html><script>alert(1)</script>');
const SVG = bytes('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>');
const PDF = bytes('%PDF-1.7');
const DAY = 24 * 60 * 60 * 1_000;

describe('what a file is shown as', () => {
  it('is 100 MB at most', () => {
    expect(FILE_MAX_BYTES).toBe(100 * 1024 * 1024);
  });

  it.each([
    [JPEG, 'image/jpeg'],
    [PNG, 'image/png'],
    [GIF, 'image/gif'],
    [WEBP, 'image/webp'],
  ])('knows a picture by how its content begins', (content, type) => {
    expect(pictureTypeOf(content)).toBe(type);
    // Whatever was stated about it.
    expect(shownTypeOf(content, 'text/html')).toBe(type);
  });

  it.each([HTML, SVG, PDF, bytes(), bytes('RIFF', 0, 0, 0, 0, 'WAVE'), bytes(0xff, 0xd8)])(
    'hands out everything else as a download, whatever was stated',
    (content) => {
      expect(pictureTypeOf(content)).toBeNull();
      for (const stated of ['image/png', 'image/svg+xml', 'text/html', 'audio/webm', '']) {
        expect(shownTypeOf(content, stated)).toBe('application/octet-stream');
      }
    },
  );

  it.each([
    [WEBM, 'audio/webm'],
    [OGG, 'audio/ogg'],
    [MP4, 'audio/mp4'],
  ])('plays sound only if it was sent as sound and begins like it', (content, type) => {
    expect(audioTypeOf(content)).toBe(type);
    expect(shownTypeOf(content, type)).toBe(type);
    expect(shownTypeOf(content, 'application/octet-stream')).toBe('application/octet-stream');
    expect(shownTypeOf(content, 'video/mp4')).toBe('application/octet-stream');
    expect(shownTypeOf(HTML, type)).toBe('application/octet-stream');
  });

  it('states only what the content of the own file shows', () => {
    expect(statedTypeOf(PNG, 'text/html')).toBe('image/png');
    expect(statedTypeOf(HTML, 'image/png')).toBe('application/octet-stream');
    expect(statedTypeOf(SVG, 'image/svg+xml')).toBe('application/octet-stream');
    expect(statedTypeOf(WEBM, 'audio/webm;codecs=opus')).toBe('audio/webm');
    expect(statedTypeOf(WEBM, 'video/webm')).toBe('application/octet-stream');
  });
});

describe('the name of a file', () => {
  it.each([
    ['photo.jpg', 'photo.jpg'],
    ['/etc/passwd', 'passwd'],
    ['..\\..\\boot.ini', 'boot.ini'],
    ['a/b/../c.txt', 'c.txt'],
    ['line\nbreak\u0000.txt', 'linebreak.txt'],
    // Right-to-left override: would show as "photoexe.jpg".
    ['photo\u202Egpj.exe', 'photogpj.exe'],
    ['\u2066hidden\u2069.txt', 'hidden.txt'],
    ['...hidden', 'hidden'],
    ['', 'file'],
    ['/', 'file'],
    ['  \u200B ', 'file'],
  ])('%j becomes %j', (given, shown) => {
    expect(safeFileName(given)).toBe(shown);
  });

  it('is cut to 255 characters without breaking one', () => {
    expect([...safeFileName(`${'ä😀'.repeat(200)}.txt`)]).toHaveLength(255);
  });
});

describe('fileView', () => {
  const view = (name: string, statedType: string) => fileView({ name, statedType, sentAt: 0 });

  it('follows the stated type until the file was opened', () => {
    expect(view('photo.jpg', 'image/jpeg')).toMatchObject({ shows: 'picture', mayRun: false });
    expect(view('note.webm', 'audio/webm')).toMatchObject({ shows: 'audio', mayRun: false });
    expect(view('plan.pdf', 'application/pdf')).toMatchObject({ shows: 'download' });
    expect(view('page.png', 'image/svg+xml')).toMatchObject({ shows: 'download' });
    expect(view('page.png', 'text/html')).toMatchObject({ shows: 'download' });
  });

  it.each([
    'setup.exe',
    'Setup.EXE',
    'page.html',
    'drawing.svg',
    'run.sh',
    'tool.jar',
    'photo.jpg.scr',
  ])('warns about %s, and never shows it', (name) => {
    expect(view(name, 'image/png')).toMatchObject({ shows: 'download', mayRun: true });
  });

  it('does not warn about a name without an ending', () => {
    expect(view('exe', 'application/octet-stream').mayRun).toBe(false);
  });

  it('can be opened for 90 days', () => {
    expect(fileUntil(1_000)).toBe(1_000 + 90 * DAY);
    expect(isFileExpired(0, 90 * DAY)).toBe(false);
    expect(isFileExpired(0, 90 * DAY + 1)).toBe(true);
  });
});

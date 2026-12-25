/**
 * What may be shown of a file, what only downloads, and until when it can be opened. Nothing here
 * knows the Matrix SDK, so the app can use it before the messenger is loaded.
 */

/** 100 MB. A file of exactly this size is accepted. */
export const FILE_MAX_BYTES = 104_857_600;
export const FILE_DAYS = 90;
const FILE_LIFETIME_MS = FILE_DAYS * 24 * 60 * 60 * 1_000;
const NAME_MAX = 255;

export type FileShows = 'picture' | 'audio' | 'download';
export type PictureType = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';
export type AudioType = 'audio/webm' | 'audio/ogg' | 'audio/mp4';
/** The only types a file is ever handed out with. */
export type ShownType = PictureType | AudioType | 'application/octet-stream';

export const DOWNLOAD_TYPE = 'application/octet-stream';
const PICTURES: readonly string[] = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const AUDIO: readonly string[] = ['audio/webm', 'audio/ogg', 'audio/mp4'];

/** The last moment at which a file sent at `sentAt` is asked for. */
export const fileUntil = (sentAt: number): number => sentAt + FILE_LIFETIME_MS;
export const isFileExpired = (sentAt: number, now: number): boolean => now > fileUntil(sentAt);

const starts = (bytes: Uint8Array, at: number, ...expected: readonly number[]): boolean =>
  bytes.length >= at + expected.length && expected.every((byte, i) => bytes[at + i] === byte);
const ascii = (text: string): readonly number[] => [...text].map((c) => c.charCodeAt(0));

/** Decided by how the content begins, never by a name or a stated type. Null: anything else. */
export function pictureTypeOf(bytes: Uint8Array): PictureType | null {
  if (starts(bytes, 0, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(bytes, 0, 0x89, ...ascii('PNG\r\n'), 0x1a, 0x0a)) return 'image/png';
  if (starts(bytes, 0, ...ascii('GIF87a')) || starts(bytes, 0, ...ascii('GIF89a'))) {
    return 'image/gif';
  }
  const isWebp = starts(bytes, 0, ...ascii('RIFF')) && starts(bytes, 8, ...ascii('WEBP'));
  return isWebp ? 'image/webp' : null;
}

/** The containers a voice note comes in. A film begins the same way, so the sender must say so too. */
export function audioTypeOf(bytes: Uint8Array): AudioType | null {
  if (starts(bytes, 0, 0x1a, 0x45, 0xdf, 0xa3)) return 'audio/webm';
  if (starts(bytes, 0, ...ascii('OggS'))) return 'audio/ogg';
  return starts(bytes, 4, ...ascii('ftyp')) ? 'audio/mp4' : null;
}

/** What the sender states about a file: only what its own content shows. */
export function statedTypeOf(bytes: Uint8Array, givenType: string): ShownType {
  const picture = pictureTypeOf(bytes);
  if (picture !== null) return picture;
  return (givenType.startsWith('audio/') ? audioTypeOf(bytes) : null) ?? DOWNLOAD_TYPE;
}

/**
 * The type a received file is handed out with. A picture is one by its content alone. Sound must
 * also have been sent as sound. Everything else, HTML, SVG and PDF included, only downloads.
 */
export function shownTypeOf(bytes: Uint8Array, statedType: string): ShownType {
  const picture = pictureTypeOf(bytes);
  if (picture !== null) return picture;
  return (AUDIO.includes(statedType) ? audioTypeOf(bytes) : null) ?? DOWNLOAD_TYPE;
}

export const showsOfType = (type: string): FileShows => {
  if (PICTURES.includes(type)) return 'picture';
  return AUDIO.includes(type) ? 'audio' : 'download';
};

// Control characters, and those that change the direction of text: with them `exe.jpg` can hide
// an ending.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** A name without a path and without characters that could disguise it. Never empty. */
export function safeFileName(name: string): string {
  const last = name.split(/[/\\]/).at(-1) ?? '';
  const clean = last.replace(UNSAFE, '').trim().replace(/^\.+/, '');
  const short = [...clean].slice(0, NAME_MAX).join('').trim();
  return short === '' ? 'file' : short;
}

/** Endings that an operating system runs, or that open as a page with scripts. */
const RUNS = new Set(
  (
    'apk app appimage bat bin cmd com command cpl deb dll dmg docm elf exe gadget hta htm html ' +
    'iso jar js jse lnk mjs msi msp pif pkg ps1 py rb reg rpm run scr sh svg svgz url vb vbe vbs ' +
    'wasm wsf xhtml xlsm xht'
  ).split(' '),
);
const endingOf = (name: string): string => name.split('.').at(-1)?.toLowerCase().trim() ?? '';

export interface FileView {
  readonly shows: FileShows;
  /** Its name says that opening it can run a program. */
  readonly mayRun: boolean;
  /** Until when it can be opened. */
  readonly until: number;
}

/** Before a file was opened: by what its sender stated. Opening it decides by its content. */
export function fileView(file: {
  readonly name: string;
  readonly statedType: string;
  readonly sentAt: number;
}): FileView {
  const mayRun = file.name.includes('.') && RUNS.has(endingOf(file.name));
  return {
    shows: mayRun ? 'download' : showsOfType(file.statedType),
    mayRun,
    until: fileUntil(file.sentAt),
  };
}

/** Where the locked file lies, and what opens it. It stands only inside an encrypted message. */
export interface FileSource {
  /** `mxc://server/id` */
  readonly url: string;
  /** The AES-256 key, as in a JWK. */
  readonly key: string;
  readonly iv: string;
  /** Of the locked bytes. */
  readonly sha256: string;
}

/** A file whose upload is complete, on its way as a message. */
export interface SentFile {
  readonly kind: 'file';
  readonly name: string;
  /** What the person wrote to go with it. May be empty. */
  readonly text: string;
  readonly size: number;
  readonly type: ShownType;
  readonly source: FileSource;
  readonly replyTo?: string;
}

const isShape = (value: unknown, shape: RegExp): value is string =>
  typeof value === 'string' && shape.test(value);
const SHOWN: readonly string[] = [...PICTURES, ...AUDIO];

export function readFileSource(value: unknown): FileSource | null {
  if (typeof value !== 'object' || value === null) return null;
  const { url, key, iv, sha256 } = value as Partial<Record<keyof FileSource, unknown>>;
  const isSource =
    isShape(url, /^mxc:\/\/[A-Za-z0-9.:-]{1,255}\/[A-Za-z0-9_-]{1,255}$/) &&
    isShape(key, /^[A-Za-z0-9_-]{43}$/) &&
    isShape(iv, /^[A-Za-z0-9+/]{22}$/) &&
    isShape(sha256, /^[A-Za-z0-9+/]{43}$/);
  return isSource ? { url, key, iv, sha256 } : null;
}

export const readFileType = (value: unknown): ShownType =>
  typeof value === 'string' && SHOWN.includes(value) ? (value as ShownType) : DOWNLOAD_TYPE;
export const isFileSize = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= FILE_MAX_BYTES;

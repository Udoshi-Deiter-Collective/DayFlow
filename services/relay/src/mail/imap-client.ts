import { lookup as dnsLookup } from 'node:dns/promises';
import net from 'node:net';
import tls from 'node:tls';

export interface ImapServerConfig {
  readonly host: string;
  readonly port: number;
  readonly secure: boolean;
  readonly username: string;
  readonly password: string;
}

export interface ImapMessageSummary {
  readonly uid: string;
  readonly folder: string;
  readonly from: string;
  readonly to: string;
  readonly cc: string;
  readonly subject: string;
  readonly date: string;
  readonly messageIdHeader: string;
  readonly snippet: string;
  readonly unread: boolean;
  readonly starred: boolean;
  readonly hasUnsubscribe: boolean;
}

export interface ParsedMimeAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly content: Buffer;
  readonly contentId?: string;
  readonly isInline: boolean;
}

export interface ParsedMimeMessage {
  readonly subject: string;
  readonly from: string;
  readonly to: string;
  readonly cc: string;
  readonly date: string;
  readonly messageIdHeader: string;
  readonly html: string;
  readonly text: string;
  readonly snippet: string;
  readonly attachments: readonly ParsedMimeAttachment[];
}

export type ImapFolderKind = 'inbox' | 'unread' | 'starred' | 'sent';
export type ImapActionKind = 'markRead' | 'markUnread' | 'star' | 'unstar' | 'archive' | 'trash';

const ALLOWED_IMAP_PORTS = new Set([993, 143]);
const ALLOWED_SMTP_PORTS = new Set([465, 587, 2525]);

function isPrivateIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;
  if (ip.startsWith('::ffff:')) {
    return isPrivateIp(ip.slice(7));
  }
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const a = parts[0] ?? 0;
    const b = parts[1] ?? 0;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (/^f[cd][0-9a-f]{2}:/.test(ip)) return true; // ULA
    if (/^fe[89ab][0-9a-f]:/.test(ip)) return true; // Link-local
    if (/^ff[0-9a-f]{2}:/.test(ip)) return true; // Multicast
    return false;
  }
  return true;
}

export function validateMailHostSyntax(
  rawHost: string,
  port: number,
  kind: 'imap' | 'smtp',
): { ok: true; host: string; port: number } | { ok: false; error: string } {
  const host = rawHost
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '');
  const allowedPorts = kind === 'imap' ? ALLOWED_IMAP_PORTS : ALLOWED_SMTP_PORTS;
  if (!allowedPorts.has(port)) {
    return {
      ok: false,
      error:
        kind === 'imap'
          ? 'IMAP port must be 993 (TLS) or 143 (STARTTLS).'
          : 'SMTP port must be 465 (TLS), 587 (STARTTLS), or 2525.',
    };
  }
  if (
    !host ||
    host.length > 253 ||
    !host.includes('.') ||
    /[^a-z0-9.-]/.test(host) ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return { ok: false, error: `Invalid ${kind.toUpperCase()} server hostname.` };
  }
  if (net.isIP(host) && isPrivateIp(host)) {
    return { ok: false, error: 'Private or loopback mail server IPs are blocked.' };
  }
  return { ok: true, host, port };
}

/**
 * Resolves DNS and guarantees every resolved address is a public IP before opening any socket.
 */
export async function assertPublicMailHost(
  rawHost: string,
  port: number,
  kind: 'imap' | 'smtp',
): Promise<{ host: string; port: number; address: string }> {
  const syntax = validateMailHostSyntax(rawHost, port, kind);
  if (!syntax.ok) {
    throw new Error(syntax.error);
  }
  if (net.isIP(syntax.host)) {
    if (isPrivateIp(syntax.host)) {
      throw new Error('Private or loopback mail server IPs are blocked.');
    }
    return { host: syntax.host, port: syntax.port, address: syntax.host };
  }
  let records: Array<{ address: string; family: number }>;
  try {
    records = await dnsLookup(syntax.host, { all: true });
  } catch {
    throw new Error(`Could not resolve ${kind.toUpperCase()} host "${syntax.host}".`);
  }
  if (records.length === 0) {
    throw new Error(`No DNS records found for "${syntax.host}".`);
  }
  for (const rec of records) {
    if (isPrivateIp(rec.address)) {
      throw new Error(`Mail host "${syntax.host}" resolves to a blocked private IP.`);
    }
  }
  return {
    host: syntax.host,
    port: syntax.port,
    address: records[0]?.address ?? syntax.host,
  };
}

// ---------------------------------------------------------------------------
// RFC 2047 Header Decoding & RFC 2045 MIME Body Parser
// ---------------------------------------------------------------------------

function decodeCharsetBuffer(buf: Buffer, charsetRaw = 'utf-8'): string {
  const charset = charsetRaw
    .trim()
    .toLowerCase()
    .replace(/^["']|["']$/g, '');
  const normalized =
    charset === 'utf8' || charset === 'us-ascii' || charset === 'ascii'
      ? 'utf-8'
      : charset === 'latin1' || charset === 'iso8859-1'
        ? 'iso-8859-1'
        : charset || 'utf-8';
  try {
    return new TextDecoder(normalized, { fatal: false }).decode(buf);
  } catch {
    return buf.toString('utf8');
  }
}

export function decodeQuotedPrintableToBuffer(input: string): Buffer {
  const softUnwrapped = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < softUnwrapped.length; i += 1) {
    const ch = softUnwrapped[i];
    if (ch === '=' && i + 2 < softUnwrapped.length) {
      const hex = softUnwrapped.slice(i + 1, i + 3);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(softUnwrapped.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes);
}

/** Decodes RFC 2047 encoded words (`=?UTF-8?B?...?=` and `=?UTF-8?Q?...?=`). */
export function decodeMimeHeaderValue(raw: string): string {
  if (!raw) return '';
  // Collapse whitespace between adjacent encoded words per RFC 2047 §6.2
  const collapsed = raw.replace(/\?=\s+=\?/g, '?==?');
  return collapsed.replace(
    /=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g,
    (_full, charset: string, enc: string, text: string) => {
      try {
        if (enc.toUpperCase() === 'B') {
          const buf = Buffer.from(text, 'base64');
          return decodeCharsetBuffer(buf, charset);
        }
        const qText = text.replace(/_/g, ' ');
        const buf = decodeQuotedPrintableToBuffer(qText);
        return decodeCharsetBuffer(buf, charset);
      } catch {
        return text;
      }
    },
  );
}

export function parseHeaderBlock(rawHeaders: string): Map<string, string> {
  const unfolded = rawHeaders.replace(/\r?\n([ \t]+)/g, ' ');
  const map = new Map<string, string>();
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(':');
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = decodeMimeHeaderValue(line.slice(colon + 1).trim());
    if (!map.has(key)) {
      map.set(key, val);
    }
  }
  return map;
}

function extractHeaderParam(headerVal: string, paramName: string): string {
  const re = new RegExp(`(?:^|;)\\s*${paramName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^;\\s]+))`, 'i');
  const m = re.exec(headerVal);
  return decodeMimeHeaderValue((m?.[1] ?? m?.[2] ?? m?.[3] ?? '').trim());
}

function splitHeaderAndBody(raw: string): { headersRaw: string; bodyRaw: string } {
  const crlf = raw.indexOf('\r\n\r\n');
  if (crlf >= 0) {
    return { headersRaw: raw.slice(0, crlf), bodyRaw: raw.slice(crlf + 4) };
  }
  const lf = raw.indexOf('\n\n');
  if (lf >= 0) {
    return { headersRaw: raw.slice(0, lf), bodyRaw: raw.slice(lf + 2) };
  }
  return { headersRaw: raw, bodyRaw: '' };
}

function decodePartBody(rawBody: string, encoding: string): Buffer {
  const enc = encoding.trim().toLowerCase();
  if (enc === 'base64') {
    return Buffer.from(rawBody.replace(/\s+/g, ''), 'base64');
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintableToBuffer(rawBody);
  }
  return Buffer.from(rawBody, 'binary');
}

function stripHtmlTagsForSnippet(raw: string): string {
  return raw
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts a clean human-readable preview snippet from a partial `BODY.PEEK[TEXT]<0.1200>`
 * chunk that may start with MIME multipart boundaries, part headers, quoted-printable, or base64.
 */
export function extractCleanPreviewSnippet(rawPreview: string): string {
  if (!rawPreview) return '';
  let chunk = rawPreview;
  let partEncoding = '';

  // Strip leading MIME preamble & first boundary + part headers if multipart
  const boundaryMatch = /^[\s\S]{0,180}?--([^\r\n]{2,120})\r?\n/.exec(chunk);
  if (boundaryMatch) {
    const boundary = boundaryMatch[1] ?? '';
    const afterDelim = chunk.slice(boundaryMatch[0].length);
    const split = splitHeaderAndBody(afterDelim);
    if (/content-type:/i.test(split.headersRaw)) {
      const pHeaders = parseHeaderBlock(split.headersRaw);
      partEncoding = (pHeaders.get('content-transfer-encoding') ?? '').toLowerCase();
      chunk = split.bodyRaw;
      if (boundary) {
        const nextIdx = chunk.indexOf(`--${boundary}`);
        if (nextIdx >= 0) chunk = chunk.slice(0, nextIdx);
      }
    }
  }

  if (partEncoding === 'base64') {
    const cleaned = chunk.replace(/[^A-Za-z0-9+/=]/g, '');
    const aligned = cleaned.slice(0, Math.floor(cleaned.length / 4) * 4);
    chunk = aligned ? Buffer.from(aligned, 'base64').toString('utf8') : '';
  } else if (partEncoding === 'quoted-printable' || /=(?:20|3D|09|\r?\n)/.test(chunk)) {
    chunk = decodeQuotedPrintableToBuffer(chunk).toString('utf8');
  }

  return stripHtmlTagsForSnippet(chunk).slice(0, 260);
}

/**
 * Full RFC 2045 recursive MIME parser producing HTML, plain text, resolved `cid:` inline images,
 * and downloadable attachments.
 */
export function parseRawMimeMessage(rawBytes: Buffer | string): ParsedMimeMessage {
  const rawStr = typeof rawBytes === 'string' ? rawBytes : rawBytes.toString('binary');
  const { headersRaw, bodyRaw } = splitHeaderAndBody(rawStr);
  const topHeaders = parseHeaderBlock(headersRaw);

  let html = '';
  let text = '';
  const attachments: ParsedMimeAttachment[] = [];
  let attCounter = 0;

  const walkPart = (partHeaders: Map<string, string>, partBodyRaw: string, depth: number): void => {
    if (depth > 8) return;
    const contentTypeRaw = partHeaders.get('content-type') ?? 'text/plain; charset=utf-8';
    const mimeType = (contentTypeRaw.split(';')[0] ?? 'text/plain').trim().toLowerCase();
    const boundary = extractHeaderParam(contentTypeRaw, 'boundary');

    if (mimeType.startsWith('multipart/') && boundary) {
      const delim = `--${boundary}`;
      const segments = partBodyRaw.split(delim);
      // Skip preamble (index 0) and epilogue (starts with --)
      for (let i = 1; i < segments.length; i += 1) {
        const seg = segments[i] ?? '';
        if (seg.startsWith('--')) break;
        const trimmedSeg = seg.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
        if (!trimmedSeg) continue;
        const split = splitHeaderAndBody(trimmedSeg);
        walkPart(parseHeaderBlock(split.headersRaw), split.bodyRaw, depth + 1);
      }
      return;
    }

    const transferEnc = partHeaders.get('content-transfer-encoding') ?? '7bit';
    const disposition = partHeaders.get('content-disposition') ?? '';
    const contentId = (partHeaders.get('content-id') ?? '').replace(/^<|>$/g, '').trim();
    const filename =
      extractHeaderParam(disposition, 'filename') || extractHeaderParam(contentTypeRaw, 'name');
    const isExplicitAttachment = /^attachment\b/i.test(disposition.trim());
    const charset = extractHeaderParam(contentTypeRaw, 'charset') || 'utf-8';
    const decodedBuf = decodePartBody(partBodyRaw, transferEnc);

    if (!isExplicitAttachment && mimeType === 'text/html' && !html) {
      html = decodeCharsetBuffer(decodedBuf, charset);
      return;
    }
    if (!isExplicitAttachment && mimeType === 'text/plain' && !text) {
      text = decodeCharsetBuffer(decodedBuf, charset);
      return;
    }

    if (filename || isExplicitAttachment || (contentId && mimeType.startsWith('image/'))) {
      attCounter += 1;
      attachments.push({
        id: `part-${attCounter}`,
        name: (filename || (contentId ? `${contentId}.img` : `attachment-${attCounter}`)).slice(
          0,
          160,
        ),
        mimeType: mimeType || 'application/octet-stream',
        size: decodedBuf.byteLength,
        content: decodedBuf,
        ...(contentId ? { contentId } : {}),
        isInline: Boolean(contentId && mimeType.startsWith('image/') && !isExplicitAttachment),
      });
    }
  };

  walkPart(topHeaders, bodyRaw, 0);

  // Resolve inline cid: images right into data: URIs (capped at 220 KB per image, max 8)
  if (html) {
    let inlined = 0;
    for (const att of attachments) {
      if (inlined >= 8) break;
      if (att.isInline && att.contentId && att.size <= 220_000) {
        const escaped = att.contentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const dataUri = `data:${att.mimeType};base64,${att.content.toString('base64')}`;
        html = html.replace(new RegExp(`cid:${escaped}`, 'gi'), dataUri);
        inlined += 1;
      }
    }
  }

  const snippetSource = text || stripHtmlTagsForSnippet(html);
  const snippet = snippetSource.replace(/\s+/g, ' ').trim().slice(0, 300);

  return {
    subject: (topHeaders.get('subject') || '(No subject)').slice(0, 200),
    from: (topHeaders.get('from') || 'Unknown sender').slice(0, 180),
    to: (topHeaders.get('to') || '').slice(0, 240),
    cc: (topHeaders.get('cc') || '').slice(0, 240),
    date: (topHeaders.get('date') || '').slice(0, 64),
    messageIdHeader: (topHeaders.get('message-id') || '').slice(0, 256),
    html: html.slice(0, 260_000),
    text: text.slice(0, 80_000),
    snippet,
    attachments,
  };
}

// ---------------------------------------------------------------------------
// Pure Node TLS/STARTTLS IMAP4rev1 Wire Client
// ---------------------------------------------------------------------------

interface ImapResponseSegment {
  readonly line: string;
  readonly literals: readonly Buffer[];
}

function imapQuote(str: string): string {
  if (/[\r\n\0]/.test(str)) {
    throw new Error('Invalid control characters in IMAP argument.');
  }
  const escaped = str.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `"${escaped}"`;
}

class ImapConnection {
  private socket: net.Socket | tls.TLSSocket;
  private buffer: Buffer = Buffer.alloc(0);
  private tagCounter = 0;
  private pendingLineWaiter: ((seg: ImapResponseSegment) => void) | null = null;
  private pendingErrorWaiter: ((err: Error) => void) | null = null;
  private queuedSegments: ImapResponseSegment[] = [];
  private closed = false;
  private lastError: Error | null = null;

  // Incremental parser state for lines with `{N}\r\n` literals
  private currentLineParts: string[] = [];
  private currentLiterals: Buffer[] = [];
  private expectedLiteralBytes = 0;

  private constructor(socket: net.Socket | tls.TLSSocket) {
    this.socket = socket;
    this.attachSocketListeners(socket);
  }

  static async connect(cfg: ImapServerConfig, timeoutMs = 15_000): Promise<ImapConnection> {
    const verified = await assertPublicMailHost(cfg.host, cfg.port, 'imap');

    const socket = await new Promise<net.Socket | tls.TLSSocket>((resolve, reject) => {
      const timer = setTimeout(() => {
        sock.destroy();
        reject(new Error(`IMAP connection to ${verified.host}:${verified.port} timed out.`));
      }, timeoutMs);

      const sock = cfg.secure
        ? tls.connect({
            host: verified.address,
            port: verified.port,
            servername: verified.host,
            minVersion: 'TLSv1.2',
          })
        : net.connect({ host: verified.address, port: verified.port });

      const readyEvent = cfg.secure ? 'secureConnect' : 'connect';
      sock.once(readyEvent, () => {
        clearTimeout(timer);
        resolve(sock);
      });
      sock.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`IMAP connection failed: ${err.message}`));
      });
    });

    const conn = new ImapConnection(socket);
    // Read initial untagged server greeting (* OK ...)
    const greeting = await conn.nextSegment(timeoutMs);
    if (!greeting.line.toUpperCase().startsWith('* OK')) {
      conn.close();
      throw new Error(`Unexpected IMAP greeting: ${greeting.line.slice(0, 120)}`);
    }

    // Upgrade plaintext port 143 connections via STARTTLS before sending any credentials!
    if (!cfg.secure) {
      const startRes = await conn.command('STARTTLS', timeoutMs);
      if (!startRes.ok) {
        conn.close();
        throw new Error('IMAP server does not support STARTTLS encryption.');
      }
      await conn.upgradeToTls(verified.host, timeoutMs);
    }

    return conn;
  }

  private attachSocketListeners(sock: net.Socket | tls.TLSSocket): void {
    sock.on('data', (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.drainBuffer();
    });
    sock.on('error', (err) => {
      this.lastError = err instanceof Error ? err : new Error(String(err));
      this.closed = true;
      const errWaiter = this.pendingErrorWaiter;
      this.pendingLineWaiter = null;
      this.pendingErrorWaiter = null;
      errWaiter?.(this.lastError);
    });
    sock.on('close', () => {
      this.closed = true;
      const errWaiter = this.pendingErrorWaiter;
      this.pendingLineWaiter = null;
      this.pendingErrorWaiter = null;
      errWaiter?.(this.lastError ?? new Error('IMAP connection closed unexpectedly.'));
    });
  }

  private async upgradeToTls(servername: string, timeoutMs: number): Promise<void> {
    const rawSock = this.socket;
    rawSock.removeAllListeners('data');
    rawSock.removeAllListeners('error');
    rawSock.removeAllListeners('close');

    const tlsSock = await new Promise<tls.TLSSocket>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('IMAP STARTTLS handshake timed out.'));
      }, timeoutMs);
      const upgraded = tls.connect({
        socket: rawSock,
        servername,
        minVersion: 'TLSv1.2',
      });
      upgraded.once('secureConnect', () => {
        clearTimeout(timer);
        resolve(upgraded);
      });
      upgraded.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`IMAP STARTTLS failed: ${err.message}`));
      });
    });
    this.socket = tlsSock;
    this.attachSocketListeners(tlsSock);
  }

  private drainBuffer(): void {
    for (;;) {
      if (this.expectedLiteralBytes > 0) {
        if (this.buffer.length < this.expectedLiteralBytes) return;
        const lit = this.buffer.subarray(0, this.expectedLiteralBytes);
        this.buffer = this.buffer.subarray(this.expectedLiteralBytes);
        this.currentLiterals.push(Buffer.from(lit));
        this.expectedLiteralBytes = 0;
        continue;
      }

      const crlfIdx = this.buffer.indexOf('\r\n');
      if (crlfIdx < 0) return;
      const lineStr = this.buffer.subarray(0, crlfIdx).toString('binary');
      this.buffer = this.buffer.subarray(crlfIdx + 2);

      // Check if line ends with a literal length `{1234}`
      const litMatch = /\{(\d+)\}$/.exec(lineStr);
      if (litMatch) {
        const litLen = Number.parseInt(litMatch[1] ?? '0', 10);
        if (litLen > 25 * 1024 * 1024) {
          this.socket.destroy(new Error('IMAP message exceeded 25 MB safety limit.'));
          return;
        }
        this.currentLineParts.push(lineStr);
        this.expectedLiteralBytes = litLen;
        continue;
      }

      this.currentLineParts.push(lineStr);
      const seg: ImapResponseSegment = {
        line: this.currentLineParts.join('\r\n'),
        literals: this.currentLiterals,
      };
      this.currentLineParts = [];
      this.currentLiterals = [];

      if (this.pendingLineWaiter) {
        const resolve = this.pendingLineWaiter;
        this.pendingLineWaiter = null;
        this.pendingErrorWaiter = null;
        resolve(seg);
      } else {
        this.queuedSegments.push(seg);
      }
    }
  }

  private nextSegment(timeoutMs: number): Promise<ImapResponseSegment> {
    const queued = this.queuedSegments.shift();
    if (queued) return Promise.resolve(queued);
    if (this.closed) {
      return Promise.reject(this.lastError ?? new Error('IMAP connection closed.'));
    }
    return new Promise<ImapResponseSegment>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingLineWaiter = null;
        this.pendingErrorWaiter = null;
        reject(new Error('IMAP server response timed out.'));
      }, timeoutMs);
      this.pendingLineWaiter = (seg) => {
        clearTimeout(timer);
        resolve(seg);
      };
      this.pendingErrorWaiter = (err) => {
        clearTimeout(timer);
        reject(err);
      };
    });
  }

  async command(
    cmd: string,
    timeoutMs = 15_000,
  ): Promise<{ ok: boolean; statusLine: string; lines: ImapResponseSegment[] }> {
    this.tagCounter += 1;
    const tag = `DF${this.tagCounter}`;
    this.socket.write(`${tag} ${cmd}\r\n`, 'utf8');

    const lines: ImapResponseSegment[] = [];
    for (;;) {
      const seg = await this.nextSegment(timeoutMs);
      if (seg.line.startsWith(`${tag} `)) {
        const rest = seg.line.slice(tag.length + 1);
        return {
          ok: /^OK\b/i.test(rest),
          statusLine: rest,
          lines,
        };
      }
      lines.push(seg);
    }
  }

  async login(username: string, password: string, timeoutMs = 15_000): Promise<void> {
    const res = await this.command(
      `LOGIN ${imapQuote(username)} ${imapQuote(password)}`,
      timeoutMs,
    );
    if (!res.ok) {
      throw new Error(
        `IMAP login rejected (${res.statusLine.slice(0, 120)}). Check your email/username and password (Apple iCloud requires an App-Specific Password).`,
      );
    }
  }

  async logout(): Promise<void> {
    try {
      await this.command('LOGOUT', 3_000);
    } catch {
      // Ignore disconnect errors on logout
    } finally {
      this.close();
    }
  }

  close(): void {
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {
      // ignore
    }
  }
}

interface DiscoveredMailboxes {
  readonly inbox: string;
  readonly sent: string | null;
  readonly archive: string | null;
  readonly trash: string | null;
  readonly hasMove: boolean;
}

async function discoverMailboxes(conn: ImapConnection): Promise<DiscoveredMailboxes> {
  const capRes = await conn.command('CAPABILITY', 8_000).catch(() => ({
    ok: false,
    statusLine: '',
    lines: [] as ImapResponseSegment[],
  }));
  const capText = capRes.lines
    .map((l) => l.line)
    .join(' ')
    .toUpperCase();
  const hasMove = /\bMOVE\b/.test(capText);

  const listRes = await conn.command('LIST "" "*"', 10_000).catch(() => ({
    ok: false,
    statusLine: '',
    lines: [] as ImapResponseSegment[],
  }));

  let sent: string | null = null;
  let archive: string | null = null;
  let trash: string | null = null;
  const allNames: string[] = [];

  for (const seg of listRes.lines) {
    // Example: * LIST (\HasNoChildren \Sent) "/" "Sent Messages"
    const m = /^\* LIST \(([^)]*)\)\s+(?:"[^"]*"|NIL)\s+(?:"([^"]+)"|(\S+))/i.exec(seg.line);
    if (!m) continue;
    const attrs = (m[1] ?? '').toLowerCase();
    const rawName = m[2] ?? m[3] ?? '';
    if (!rawName) continue;
    allNames.push(rawName);
    if (!sent && attrs.includes('\\sent')) sent = rawName;
    if (!archive && attrs.includes('\\archive')) archive = rawName;
    if (!trash && attrs.includes('\\trash')) trash = rawName;
  }

  const findByPattern = (re: RegExp): string | null =>
    allNames.find((n) => re.test(n.toLowerCase())) ?? null;

  if (!sent) sent = findByPattern(/(?:^|[./])(sent|sent messages|sent items|sent mail)$/);
  if (!archive) archive = findByPattern(/(?:^|[./])(archive|all mail)$/);
  if (!trash)
    trash = findByPattern(/(?:^|[./])(trash|deleted|deleted messages|deleted items|bin)$/);

  return { inbox: 'INBOX', sent, archive, trash, hasMove };
}

export async function verifyImapConnection(
  cfg: ImapServerConfig,
): Promise<{ foldersCount: number }> {
  const conn = await ImapConnection.connect(cfg, 15_000);
  try {
    await conn.login(cfg.username, cfg.password, 15_000);
    const listRes = await conn.command('LIST "" "*"', 10_000);
    const selectRes = await conn.command('SELECT INBOX', 10_000);
    if (!selectRes.ok) {
      throw new Error('Could not open INBOX on IMAP server.');
    }
    return { foldersCount: listRes.lines.length };
  } finally {
    await conn.logout();
  }
}

export async function fetchImapFolderSummary(
  cfg: ImapServerConfig,
  folder: ImapFolderKind = 'inbox',
  max = 20,
): Promise<{
  unreadEstimate: number;
  messages: readonly ImapMessageSummary[];
  folderName: string;
}> {
  const conn = await ImapConnection.connect(cfg, 15_000);
  try {
    await conn.login(cfg.username, cfg.password, 15_000);
    const boxes = await discoverMailboxes(conn);
    const targetFolder = folder === 'sent' ? (boxes.sent ?? 'INBOX') : 'INBOX';

    const sel = await conn.command(`EXAMINE ${imapQuote(targetFolder)}`, 10_000);
    if (!sel.ok) {
      return { unreadEstimate: 0, messages: [], folderName: targetFolder };
    }

    // Count unread in INBOX when fetching inbox/unread
    let unreadEstimate = 0;
    const unseenSearch = await conn.command('UID SEARCH UNSEEN', 10_000);
    const unseenUids = parseUidSearchResponse(unseenSearch.lines);
    unreadEstimate = unseenUids.length;

    let targetUids: number[];
    if (folder === 'unread') {
      targetUids = unseenUids;
    } else if (folder === 'starred') {
      const flaggedSearch = await conn.command('UID SEARCH FLAGGED', 10_000);
      targetUids = parseUidSearchResponse(flaggedSearch.lines);
    } else {
      const allSearch = await conn.command('UID SEARCH ALL', 10_000);
      targetUids = parseUidSearchResponse(allSearch.lines);
    }

    if (targetUids.length === 0) {
      return { unreadEstimate, messages: [], folderName: targetFolder };
    }

    const capped = targetUids.slice(-Math.min(25, Math.max(1, max))).reverse();
    const uidSet = capped.join(',');
    const fetchRes = await conn.command(
      `UID FETCH ${uidSet} (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (FROM TO CC SUBJECT DATE MESSAGE-ID LIST-UNSUBSCRIBE)] BODY.PEEK[TEXT]<0.1200>)`,
      20_000,
    );

    const parsedMap = new Map<string, ImapMessageSummary>();
    for (const seg of fetchRes.lines) {
      if (!/^\* \d+ FETCH /i.test(seg.line)) continue;
      const uidMatch = /\bUID\s+(\d+)/i.exec(seg.line);
      if (!uidMatch) continue;
      const uid = uidMatch[1] ?? '';
      const flagsMatch = /\bFLAGS\s+\(([^)]*)\)/i.exec(seg.line);
      const flagsText = (flagsMatch?.[1] ?? '').toLowerCase();
      const unread = !flagsText.includes('\\seen');
      const starred = flagsText.includes('\\flagged');

      // Match each literal to HEADER.FIELDS vs TEXT regardless of server return order
      let headerBuf: Buffer = Buffer.alloc(0);
      let previewBuf: Buffer = Buffer.alloc(0);
      const literalMarkers = Array.from(seg.line.matchAll(/([A-Z0-9.[\]() <>-]+)\s+\{\d+\}/gi));
      if (literalMarkers.length > 0 && literalMarkers.length === seg.literals.length) {
        literalMarkers.forEach((m, idx) => {
          const token = (m[1] ?? '').toUpperCase();
          const lit = seg.literals[idx];
          if (!lit) return;
          if (token.includes('HEADER')) {
            headerBuf = lit;
          } else if (token.includes('TEXT')) {
            previewBuf = lit;
          }
        });
      } else {
        headerBuf = seg.literals[0] ?? Buffer.alloc(0);
        previewBuf = seg.literals[1] ?? Buffer.alloc(0);
      }
      const headers = parseHeaderBlock(headerBuf.toString('binary'));

      const internalDateMatch = /\bINTERNALDATE\s+"([^"]+)"/i.exec(seg.line);
      const dateStr = headers.get('date') || internalDateMatch?.[1] || '';
      const rawPreview = previewBuf.toString('utf8');
      const snippet = extractCleanPreviewSnippet(rawPreview);

      parsedMap.set(uid, {
        uid,
        folder: targetFolder,
        from: (headers.get('from') || 'Unknown sender').slice(0, 140),
        to: (headers.get('to') || '').slice(0, 200),
        cc: (headers.get('cc') || '').slice(0, 200),
        subject: (headers.get('subject') || '(No subject)').slice(0, 200),
        date: dateStr.slice(0, 64),
        messageIdHeader: (headers.get('message-id') || '').slice(0, 256),
        snippet,
        unread,
        starred,
        hasUnsubscribe: Boolean(headers.get('list-unsubscribe')),
      });
    }

    const ordered = capped
      .map((u) => parsedMap.get(String(u)))
      .filter((m): m is ImapMessageSummary => m !== undefined);

    return {
      unreadEstimate,
      messages: ordered,
      folderName: targetFolder,
    };
  } finally {
    await conn.logout();
  }
}

function parseUidSearchResponse(lines: readonly ImapResponseSegment[]): number[] {
  const uids: number[] = [];
  for (const seg of lines) {
    if (!seg.line.toUpperCase().startsWith('* SEARCH')) continue;
    const nums = seg.line
      .slice('* SEARCH'.length)
      .trim()
      .split(/\s+/)
      .map((s) => Number.parseInt(s, 10))
      .filter((n) => Number.isFinite(n) && n > 0);
    uids.push(...nums);
  }
  return uids;
}

export async function fetchImapFullMessage(
  cfg: ImapServerConfig,
  uid: string,
  folder = 'INBOX',
): Promise<ParsedMimeMessage | null> {
  if (!/^\d+$/.test(uid)) {
    throw new Error('Invalid IMAP message UID.');
  }
  const conn = await ImapConnection.connect(cfg, 15_000);
  try {
    await conn.login(cfg.username, cfg.password, 15_000);
    const sel = await conn.command(`EXAMINE ${imapQuote(folder || 'INBOX')}`, 10_000);
    if (!sel.ok) return null;

    const fetchRes = await conn.command(`UID FETCH ${uid} (UID BODY.PEEK[])`, 25_000);
    for (const seg of fetchRes.lines) {
      if (/^\* \d+ FETCH /i.test(seg.line) && seg.literals[0]) {
        return parseRawMimeMessage(seg.literals[0]);
      }
    }
    return null;
  } finally {
    await conn.logout();
  }
}

export async function performImapMessageAction(
  cfg: ImapServerConfig,
  uid: string,
  action: ImapActionKind,
  folder = 'INBOX',
): Promise<void> {
  if (!/^\d+$/.test(uid)) {
    throw new Error('Invalid IMAP message UID.');
  }
  const conn = await ImapConnection.connect(cfg, 15_000);
  try {
    await conn.login(cfg.username, cfg.password, 15_000);
    const boxes = await discoverMailboxes(conn);
    const sel = await conn.command(`SELECT ${imapQuote(folder || 'INBOX')}`, 10_000);
    if (!sel.ok) {
      throw new Error(`Could not open folder "${folder}".`);
    }

    if (action === 'markRead') {
      await conn.command(`UID STORE ${uid} +FLAGS.SILENT (\\Seen)`, 10_000);
    } else if (action === 'markUnread') {
      await conn.command(`UID STORE ${uid} -FLAGS.SILENT (\\Seen)`, 10_000);
    } else if (action === 'star') {
      await conn.command(`UID STORE ${uid} +FLAGS.SILENT (\\Flagged)`, 10_000);
    } else if (action === 'unstar') {
      await conn.command(`UID STORE ${uid} -FLAGS.SILENT (\\Flagged)`, 10_000);
    } else if (action === 'archive' || action === 'trash') {
      const dest = action === 'archive' ? boxes.archive : boxes.trash;
      if (dest && dest.toLowerCase() !== (folder || 'INBOX').toLowerCase()) {
        if (boxes.hasMove) {
          const mv = await conn.command(`UID MOVE ${uid} ${imapQuote(dest)}`, 12_000);
          if (mv.ok) return;
        }
        const cp = await conn.command(`UID COPY ${uid} ${imapQuote(dest)}`, 12_000);
        if (!cp.ok) {
          throw new Error(`Could not move message to ${dest}.`);
        }
      }
      await conn.command(`UID STORE ${uid} +FLAGS.SILENT (\\Deleted)`, 10_000);
      await conn.command('EXPUNGE', 10_000);
    }
  } finally {
    await conn.logout();
  }
}

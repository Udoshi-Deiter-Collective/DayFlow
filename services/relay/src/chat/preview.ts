/**
 * The title and summary of a page someone linked to. The relay fetches it, so it must never be a way
 * to reach this machine or its network: every address is checked at the moment of connecting.
 */

import { lookup } from 'node:dns';
import { lookup as resolveAll } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { networkInterfaces } from 'node:os';

export interface LinkPreview {
  readonly url: string;
  readonly domain: string;
  readonly title: string | null;
  readonly description: string | null;
}

const PRIVATE = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  PRIVATE.addSubnet(address, bits, 'ipv4');
}

/** Of IPv6 only the public range, without the parts of it that wrap an IPv4 address. */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
const WRAPPED_V6 = new BlockList();
WRAPPED_V6.addSubnet('2001::', 32, 'ipv6');
WRAPPED_V6.addSubnet('2002::', 16, 'ipv6');

/** Public addresses that are this machine all the same: its own, and those of its own site. */
const OWN = new Set<string>();

export async function refuseOwn(siteHost: string): Promise<void> {
  for (const all of Object.values(networkInterfaces())) {
    for (const { address } of all ?? []) OWN.add(address);
  }
  const found = await resolveAll(siteHost, { all: true }).catch(() => []);
  for (const { address } of found) OWN.add(address);
}

export function isPublicAddress(address: string): boolean {
  if (OWN.has(address)) return false;
  if (isIP(address) === 4) return !PRIVATE.check(address, 'ipv4');
  if (isIP(address) !== 6) return false;
  return GLOBAL_V6.check(address, 'ipv6') && !WRAPPED_V6.check(address, 'ipv6');
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (error, found) => {
    if (error) return callback(error, '', 4);
    const [first] = found;
    if (!first || !found.every((a) => isPublicAddress(a.address))) {
      return callback(new Error('Not a public address'), '', 4);
    }
    if (options.all) return (callback as (e: null, a: typeof found) => void)(null, found);
    callback(null, first.address, first.family);
  });
};

const MAX_BYTES = 256 * 1024;
const TIMEOUT_MS = 5000;
const REDIRECTS = 3;

/** A web address on a usual port, without a password, and not a private number. */
export function allowedUrl(text: string): URL | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const isWeb = url.protocol === 'http:' || url.protocol === 'https:';
  if (!isWeb || url.port !== '' || url.username !== '' || url.password !== '') return null;
  if (isIP(host) !== 0 && !isPublicAddress(host)) return null;
  return url;
}

function get(url: URL): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const request = send(
      url,
      {
        lookup: publicLookup,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { accept: 'text/html', 'user-agent': 'DayFlow-LinkPreview' },
      },
      resolve,
    );
    request.on('error', reject);
    request.end();
  });
}

async function text(response: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    chunks.push(chunk as Buffer);
    size += (chunk as Buffer).length;
    if (size >= MAX_BYTES) break;
  }
  response.destroy();
  return Buffer.concat(chunks).toString('utf8');
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  '#x27': "'",
};
const plain = (value: string, max: number): string | null =>
  value
    .replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, name: string) => ENTITIES[name] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max) || null;

/** The `content` of the meta tag with this name or property, in either order of attributes. */
function meta(html: string, name: string): string {
  for (const [tag] of html.matchAll(/<meta\s[^>]{0,2000}>/gi)) {
    if (!new RegExp(`(?:property|name)\\s*=\\s*["']${name}["']`, 'i').test(tag)) continue;
    const content = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    return content?.[1] ?? content?.[2] ?? '';
  }
  return '';
}

export function readPreview(url: URL, html: string): LinkPreview {
  const title = meta(html, 'og:title') || /<title[^>]*>([^<]{0,400})/i.exec(html)?.[1] || '';
  return {
    url: url.href,
    domain: url.hostname,
    title: plain(title, 160),
    description: plain(meta(html, 'og:description') || meta(html, 'description'), 240),
  };
}

export async function fetchPreview(address: string): Promise<LinkPreview | null> {
  let url = allowedUrl(address);
  for (let hop = 0; url && hop <= REDIRECTS; hop++) {
    const response = await get(url);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location) {
      response.destroy();
      url = allowedUrl(new URL(location, url).href);
      continue;
    }
    const isPage = status === 200 && /text\/html/i.test(response.headers['content-type'] ?? '');
    if (!isPage) {
      response.destroy();
      return null;
    }
    return readPreview(url, await text(response));
  }
  return null;
}

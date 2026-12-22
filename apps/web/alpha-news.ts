import { XMLParser } from 'fast-xml-parser';
import type { Connect, Plugin } from 'vite';
import publishers from './public/alpha/publishers.json' with { type: 'json' };

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => name === 'item' || name === 'entry',
});

async function readFeed(url: string) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'DayFlow demo feed reader/1.0' },
    signal: AbortSignal.timeout(6500),
  });
  if (!response.ok) throw new Error(`Feed returned ${response.status}`);
  if (!response.body) throw new Error('Empty feed response');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let xml = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2_000_000) throw new Error('Feed exceeds size limit');
      xml += decoder.decode(chunk.value, { stream: true });
    }
    xml += decoder.decode();
  } finally {
    await reader.cancel();
  }
  if (/<!DOCTYPE/i.test(xml)) throw new Error('Unsupported RSS document type');
  return parser.parse(xml);
}

interface FeedItem {
  title?: string | { '#text'?: string };
  description?: unknown;
  summary?: unknown;
  encoded?: unknown;
  content?: unknown;
  thumbnail?: unknown;
  enclosure?: unknown;
  link?: unknown;
  pubDate?: string;
  published?: string;
  updated?: string;
  date?: string;
}

function editorialMedia(item: FeedItem) {
  const candidates = [item.content, item.thumbnail, item.enclosure].flat();
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const attributes = candidate as Record<string, unknown>;
    const url = attributes['@_url'];
    const type = attributes['@_type'];
    if (typeof url !== 'string' || !url.startsWith('https://')) continue;
    if (typeof type === 'string' && !type.startsWith('image/')) continue;
    if (attributes['@_medium'] === 'video') continue;
    return url;
  }
  for (const fragment of [item.description, item.encoded, item.content, item.summary]) {
    if (typeof fragment !== 'string') continue;
    const url = fragment.match(/<img\b[^>]*?\ssrc=["'](https:\/\/[^"']+)["']/i)?.[1];
    if (url) return url.replaceAll('&amp;', '&');
  }
  return undefined;
}

function excerpt(item: FeedItem) {
  const value = item.description ?? item.summary;
  if (typeof value !== 'string') return undefined;
  const plain = value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#x0*27|#0*39|apos);/gi, "'")
    .replace(/&(?:#x0*22|#0*34|quot);/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 210 ? plain.slice(0, 207).replace(/\s+\S*$/, '') + '…' : plain;
}

async function entries(url: string) {
  const xml = await readFeed(url);
  const items = (xml.rss?.channel?.item ?? xml.feed?.entry ?? []) as FeedItem[];
  return items
    .slice(0, 10)
    .flatMap((item) => {
      const title = typeof item.title === 'object' ? item.title['#text'] : item.title;
      const links: unknown[] = Array.isArray(item.link) ? item.link : [item.link];
      const link = links.find((candidate) => {
        if (typeof candidate === 'string') return true;
        if (!candidate || typeof candidate !== 'object') return false;
        const attributes = candidate as Record<string, unknown>;
        return (
          attributes['@_href'] && (!attributes['@_rel'] || attributes['@_rel'] === 'alternate')
        );
      });
      const href =
        typeof link === 'object' && link ? (link as Record<string, unknown>)['@_href'] : link;
      const date = Date.parse(
        String(item.pubDate ?? item.published ?? item.updated ?? item.date ?? ''),
      );
      if (typeof title !== 'string' || typeof href !== 'string' || !/^https:\/\//i.test(href))
        return [];
      return [
        {
          image: editorialMedia(item),
          excerpt: excerpt(item),
          title: title.trim().slice(0, 320),
          url: href,
          date: Number.isFinite(date) ? date : null,
        },
      ];
    })
    .slice(0, 4);
}

const feedCache = new Map<
  string,
  { expires: number; value: Promise<Awaited<ReturnType<typeof entries>>> }
>();
const MAX_FEED_CACHE = 200;

function cachedEntries(url: string) {
  const cached = feedCache.get(url);
  if (cached && cached.expires > Date.now()) return cached.value;
  if (feedCache.size >= MAX_FEED_CACHE) {
    const oldest = feedCache.keys().next().value;
    if (oldest) feedCache.delete(oldest);
  }
  const value = entries(url).catch((error) => {
    feedCache.delete(url);
    throw error;
  });
  feedCache.set(url, { expires: Date.now() + 10 * 60_000, value });
  return value;
}

function dynamicLocalFeed(
  rawQuery: string | null,
  rawCc: string | null,
): [string, string, string, string] | null {
  const cleanQ = String(rawQuery ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!cleanQ) return null;
  const cc = /^[A-Za-z]{2}$/.test(String(rawCc ?? '').trim())
    ? String(rawCc).trim().toUpperCase()
    : 'US';
  const cityLabel = cleanQ.split(',')[0]?.trim() || cleanQ;
  const url = `https://news.google.com/rss/headlines/section/geo/${encodeURIComponent(cleanQ)}?hl=en-${cc}&gl=${cc}&ceid=${cc}:en`;
  return ['local', `${cityLabel} Local News`, `Local headlines · ${cleanQ}`, url];
}

async function fetchLivePolymarketDev() {
  try {
    const resp = await fetch(
      'https://gamma-api.polymarket.com/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=5',
      { headers: { 'User-Agent': 'DayFlow Live Markets/1.0' }, signal: AbortSignal.timeout(6000) },
    );
    if (!resp.ok) return null;
    const list = (await resp.json()) as Array<Record<string, unknown>>;
    if (!Array.isArray(list)) return null;
    const now = Date.now();
    const items = list.flatMap((m) => {
      const question = typeof m['question'] === 'string' ? m['question'].trim() : '';
      const events = m['events'] as Array<{ slug?: string }> | undefined;
      const slug = String(events?.[0]?.slug ?? m['slug'] ?? '').trim();
      if (!question || !slug) return [];
      const ts = Date.parse(String(m['updatedAt'] ?? ''));
      return [
        {
          image: undefined,
          excerpt: 'Live Polymarket contract',
          title: question,
          url: `https://polymarket.com/event/${encodeURIComponent(slug)}`,
          date: Number.isFinite(ts) ? ts : now,
        },
      ];
    });
    return {
      topic: 'markets',
      source: 'Polymarket · Live',
      beat: 'Active 24h prediction markets',
      entries: items,
    };
  } catch {
    return null;
  }
}

function publisherMiddleware(): Connect.NextHandleFunction {
  return async (request, response, next) => {
    const input = new URL(request.url ?? '/', 'http://localhost');
    if (request.method !== 'GET' && request.method !== 'HEAD') return next();
    const legacyAlpha = process.env['DAYFLOW_LEGACY_ALPHA'] === '1';
    if (legacyAlpha && (input.pathname === '/login' || input.pathname === '/request-account')) {
      response.writeHead(302, {
        Location: `/alpha/index.html${input.search}#${input.pathname.slice(1)}`,
        'Cache-Control': 'no-store',
      });
      response.end();
      return;
    }
    if (input.pathname === '/alpha' || input.pathname === '/alpha/') {
      response.writeHead(302, { Location: '/alpha/index.html' + input.search });
      response.end();
      return;
    }
    if (input.pathname !== '/alpha/news') return next();
    const city = input.searchParams.get('city') ?? 'nyc';
    const selected: Array<(typeof publishers)[number] | [string, string, string, string]> =
      publishers.filter(([, , , , local]) => !local || local === city);
    const hasCuratedLocal = selected.some((entry) => entry[0] === 'local' && entry[4] === city);
    if (!hasCuratedLocal) {
      const dynamic = dynamicLocalFeed(input.searchParams.get('q'), input.searchParams.get('cc'));
      if (dynamic) selected.unshift(dynamic);
    }
    const rawCustom = input.searchParams.get('custom');
    if (rawCustom) {
      for (const pair of rawCustom.split('|').slice(0, 6)) {
        const sep = pair.indexOf(':');
        if (sep <= 0) continue;
        const id = pair
          .slice(0, sep)
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 48);
        const q = pair
          .slice(sep + 1)
          .trim()
          .slice(0, 80);
        if (!id || !q) continue;
        selected.push([
          id,
          `${q} · Live`,
          `Live search · ${q}`,
          `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`,
        ]);
      }
    }
    const [feeds, polyGroup] = await Promise.all([
      Promise.all(
        selected.map(async ([topic, source, beat, url]) => {
          try {
            return { topic, source, beat, entries: await cachedEntries(String(url)) };
          } catch {
            return { topic, source, beat, entries: [] };
          }
        }),
      ),
      fetchLivePolymarketDev(),
    ]);
    if (polyGroup && polyGroup.entries.length > 0) feeds.unshift(polyGroup);
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(feeds));
  };
}

export function alphaNews(): Plugin {
  return {
    name: 'dayflow-alpha-news',
    configureServer(server) {
      server.middlewares.use(publisherMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(publisherMiddleware());
    },
  };
}

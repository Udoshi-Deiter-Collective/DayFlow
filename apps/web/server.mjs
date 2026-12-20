import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DIST_DIR = resolve(HERE, 'dist');
const BIND_HOST = process.env['DAYFLOW_WEB_BIND'] ?? '127.0.0.1';
const PORT = Number(process.env['DAYFLOW_WEB_PORT'] ?? '4180');
const RELAY_INTERNAL_URL = (
  process.env['DAYFLOW_RELAY_INTERNAL_URL'] ?? 'http://127.0.0.1:8787'
).replace(/\/$/, '');

const publishersPath = join(DIST_DIR, 'alpha', 'publishers.json');
const publishers = JSON.parse(readFileSync(publishersPath, 'utf8'));

// Per-publisher live health tracking & non-blocking telemetry forwarder to relay.
const feedHealthMap = new Map();
const pendingWebRequests = [];
const pendingFeedLogs = [];

function hostOf(rawUrl) {
  try {
    return new URL(String(rawUrl)).host;
  } catch {
    return 'unknown';
  }
}

async function flushTelemetryToRelay() {
  if (pendingWebRequests.length === 0 && pendingFeedLogs.length === 0) return;
  const requests = pendingWebRequests.splice(0, 80);
  const feeds = pendingFeedLogs.splice(0, 80);
  try {
    await fetch(`${RELAY_INTERNAL_URL}/v1/telemetry/web`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests, feeds }),
      signal: AbortSignal.timeout(2500),
    });
  } catch {
    // Non-blocking: drop silently if relay is restarting or unavailable
  }
}

const telemetryTimer = setInterval(() => {
  void flushTelemetryToRelay();
}, 10_000);
telemetryTimer.unref();

function recordFeedOutcome(topic, source, url, status, durationMs, entryCount, errorMessage) {
  const checkedAt = new Date().toISOString();
  const urlHost = hostOf(url);
  const roundedMs = Math.round(durationMs * 100) / 100;
  feedHealthMap.set(source, {
    topic,
    source,
    urlHost,
    lastStatus: status,
    lastDurationMs: roundedMs,
    lastEntryCount: entryCount,
    lastCheckedAt: checkedAt,
    lastError: errorMessage,
  });
  pendingFeedLogs.push({
    topic,
    source,
    urlHost,
    status,
    durationMs: roundedMs,
    entryCount,
    errorMessage,
  });
  if (pendingFeedLogs.length > 200) pendingFeedLogs.splice(0, pendingFeedLogs.length - 200);
}

function isLoopbackReq(req) {
  const addr = req.socket?.remoteAddress ?? '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const parser = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  processEntities: true,
  htmlEntities: true,
  isArray: (name) => name === 'item' || name === 'entry',
});

async function readFeed(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'DayFlow feed reader/1.0' },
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

function editorialMedia(item) {
  const candidates = [item.content, item.thumbnail, item.enclosure].flat();
  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object') continue;
    const url = candidate['@_url'];
    const type = candidate['@_type'];
    if (typeof url !== 'string' || !url.startsWith('https://')) continue;
    if (typeof type === 'string' && !type.startsWith('image/')) continue;
    if (candidate['@_medium'] === 'video') continue;
    return url;
  }
  for (const fragment of [item.description, item.encoded, item.content, item.summary]) {
    if (typeof fragment !== 'string') continue;
    const url = fragment.match(/<img\b[^>]*?\ssrc=["'](https:\/\/[^"']+)["']/i)?.[1];
    if (url) return url.replaceAll('&amp;', '&');
  }
  return undefined;
}

function excerpt(item) {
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
  return plain.length > 210 ? `${plain.slice(0, 207).replace(/\s+\S*$/, '')}…` : plain;
}

async function entries(url) {
  const xml = await readFeed(url);
  const items = xml.rss?.channel?.item ?? xml.feed?.entry ?? [];
  return items
    .slice(0, 10)
    .flatMap((item) => {
      const title = typeof item.title === 'object' ? item.title['#text'] : item.title;
      const links = Array.isArray(item.link) ? item.link : [item.link];
      const link = links.find((candidate) => {
        if (typeof candidate === 'string') return true;
        if (!candidate || typeof candidate !== 'object') return false;
        return candidate['@_href'] && (!candidate['@_rel'] || candidate['@_rel'] === 'alternate');
      });
      const href = typeof link === 'object' && link ? link['@_href'] : link;
      const date = Date.parse(
        String(item.pubDate ?? item.published ?? item.updated ?? item.date ?? ''),
      );
      if (typeof title !== 'string' || typeof href !== 'string' || !/^https:\/\//i.test(href)) {
        return [];
      }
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

const feedCache = new Map();
const MAX_FEED_CACHE = 200;

function cachedEntries(url) {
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

function dynamicLocalFeed(rawQuery, rawCc) {
  const cleanQ = String(rawQuery ?? '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  if (!cleanQ) return null;
  const cc = /^[A-Za-z]{2}$/.test(String(rawCc ?? '').trim())
    ? String(rawCc).trim().toUpperCase()
    : 'US';
  const cityLabel = cleanQ.split(',')[0].trim() || cleanQ;
  const url = `https://news.google.com/rss/headlines/section/geo/${encodeURIComponent(cleanQ)}?hl=en-${cc}&gl=${cc}&ceid=${cc}:en`;
  return ['local', `${cityLabel} Local News`, `Local headlines · ${cleanQ}`, url];
}

const etagCache = new Map();
const MAX_ETAG_CACHE = 400;

function computeFileEtag(filePath, stat, preloadedBuffer) {
  const cached = etagCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.etag;
  }
  const tag = preloadedBuffer
    ? `"${createHash('sha256').update(preloadedBuffer).digest('base64url').slice(0, 22)}"`
    : `"${stat.size.toString(36)}-${Math.trunc(stat.mtimeMs).toString(36)}"`;
  if (etagCache.size >= MAX_ETAG_CACHE) {
    const oldest = etagCache.keys().next().value;
    if (oldest) etagCache.delete(oldest);
  }
  etagCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, etag: tag });
  return tag;
}

function etagMatches(ifNoneMatch, etag) {
  if (!ifNoneMatch) return false;
  const raw = String(ifNoneMatch).trim();
  if (raw === '*') return true;
  const target = etag.replace(/^W\//, '');
  return raw
    .split(',')
    .map((part) => part.trim().replace(/^W\//, ''))
    .includes(target);
}

function sendFile(res, filePath, method, cacheControl, reqHeaders = {}) {
  let stat;
  try {
    stat = statSync(filePath);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const ext = extname(filePath).toLowerCase();
  const rangeHeader = reqHeaders['if-range'] ? undefined : reqHeaders.range;
  const lastModified = stat.mtime.toUTCString();
  const baseHeaders = {
    'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
    'Cache-Control': cacheControl,
    'Last-Modified': lastModified,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };

  if (ext === '.mp4') {
    const etag = computeFileEtag(filePath, stat, null);
    const headers = {
      ...baseHeaders,
      ETag: etag,
      'Content-Length': stat.size,
      'Accept-Ranges': 'bytes',
    };
    if (!rangeHeader && etagMatches(reqHeaders['if-none-match'], etag)) {
      res.writeHead(304, {
        ETag: etag,
        'Cache-Control': cacheControl,
        'Last-Modified': lastModified,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end();
      return true;
    }
    // Video players request an initial byte range and more ranges when seeking.
    const range = method === 'GET' && /^bytes=(\d*)-(\d*)$/.exec(rangeHeader ?? '');
    let slice;
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
      if (!Number.isSafeInteger(start) || start > end) {
        res.writeHead(416, {
          ...headers,
          'Content-Range': `bytes */${stat.size}`,
          'Content-Length': 0,
        });
        res.end();
        return true;
      }
      slice = { start, end };
      headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
      headers['Content-Length'] = end - start + 1;
    }
    res.writeHead(slice ? 206 : 200, headers);
    if (method === 'HEAD') res.end();
    else pipeline(createReadStream(filePath, slice), res, () => {});
    return true;
  }

  // Fast 304 path when ETag is already cached for this exact file mtime + size.
  const cached = etagCache.get(filePath);
  if (
    cached &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size &&
    etagMatches(reqHeaders['if-none-match'], cached.etag)
  ) {
    res.writeHead(304, {
      ETag: cached.etag,
      'Cache-Control': cacheControl,
      'Last-Modified': lastModified,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end();
    return true;
  }

  const body = readFileSync(filePath);
  const etag = computeFileEtag(filePath, stat, body);
  if (etagMatches(reqHeaders['if-none-match'], etag)) {
    res.writeHead(304, {
      ETag: etag,
      'Cache-Control': cacheControl,
      'Last-Modified': lastModified,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end();
    return true;
  }

  res.writeHead(200, {
    ...baseHeaders,
    ETag: etag,
    'Content-Length': body.byteLength,
  });
  if (method === 'HEAD') {
    res.end();
    return true;
  }
  res.end(body);
  return true;
}

const server = createServer(async (req, res) => {
  const reqStart = performance.now();
  const method = req.method ?? 'GET';

  let parsed;
  try {
    parsed = new URL(req.url ?? '/', 'http://127.0.0.1');
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  const pathname = parsed.pathname;

  // Proxy /v1/* directly to local dayflow-relay when accessed without Apache in front.
  if (pathname.startsWith('/v1/')) {
    const relayUrl = new URL(req.url ?? '/', RELAY_INTERNAL_URL);
    const proxyReq = httpRequest(
      relayUrl,
      {
        method,
        headers: {
          ...req.headers,
          host: relayUrl.host,
        },
      },
      (proxyRes) => {
        res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
      }
      res.end(
        JSON.stringify({ error: { code: 'RELAY_UNREACHABLE', message: 'Relay unreachable.' } }),
      );
    });
    req.pipe(proxyReq);
    return;
  }

  // Loopback-only internal admin diagnostics & RSS controls (used by dayflow-relay Admin Console).
  if (pathname.startsWith('/internal/')) {
    if (!isLoopbackReq(req)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Forbidden' }));
      return;
    }
    if (pathname === '/internal/rss-status' && method === 'GET') {
      const now = Date.now();
      const list = publishers.map(([topic, source, beat, url, local]) => {
        const cached = feedCache.get(String(url));
        const isCached = Boolean(cached && cached.expires > now);
        const health = feedHealthMap.get(String(source));
        return {
          topic: String(topic),
          source: String(source),
          beat: String(beat),
          urlHost: hostOf(url),
          local: local ? String(local) : null,
          cached: isCached,
          lastStatus: health?.lastStatus ?? (isCached ? 'cached' : 'idle'),
          lastDurationMs: health?.lastDurationMs ?? 0,
          lastEntryCount: health?.lastEntryCount ?? 0,
          lastCheckedAt: health?.lastCheckedAt ?? null,
          lastError: health?.lastError ?? null,
        };
      });
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(
        JSON.stringify({
          cacheSize: feedCache.size,
          totalPublishers: publishers.length,
          publishers: list,
        }),
      );
      return;
    }
    if (pathname === '/internal/rss-flush' && method === 'POST') {
      const cleared = feedCache.size;
      feedCache.clear();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, cleared }));
      return;
    }
    if (pathname === '/internal/rss-probe' && method === 'POST') {
      const results = await Promise.all(
        publishers.map(async ([topic, source, , url]) => {
          const t0 = performance.now();
          const urlStr = String(url);
          try {
            const items = await entries(urlStr);
            const dur = performance.now() - t0;
            feedCache.set(urlStr, {
              expires: Date.now() + 10 * 60_000,
              value: Promise.resolve(items),
            });
            recordFeedOutcome(String(topic), String(source), urlStr, 'ok', dur, items.length, null);
            return {
              topic: String(topic),
              source: String(source),
              urlHost: hostOf(urlStr),
              status: 'ok',
              durationMs: Math.round(dur * 100) / 100,
              entryCount: items.length,
              errorMessage: null,
            };
          } catch (err) {
            const dur = performance.now() - t0;
            const msg = err instanceof Error ? err.message : 'Fetch failed';
            recordFeedOutcome(String(topic), String(source), urlStr, 'error', dur, 0, msg);
            return {
              topic: String(topic),
              source: String(source),
              urlHost: hostOf(urlStr),
              status: 'error',
              durationMs: Math.round(dur * 100) / 100,
              entryCount: 0,
              errorMessage: msg,
            };
          }
        }),
      );
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify({ ok: true, results }));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: 'Not Found' }));
    return;
  }

  if (method !== 'GET' && method !== 'HEAD') {
    res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  res.on('finish', () => {
    if (pathname === '/healthz') return;
    // Skip noisy static asset chunks so logs focus on page & API traffic
    if (
      pathname.startsWith('/assets/') ||
      /\.(?:mp4|png|webp|ico|woff2?|css|js|svg|jpe?g|map)$/i.test(pathname)
    ) {
      return;
    }
    pendingWebRequests.push({
      method,
      route: pathname.slice(0, 160),
      statusCode: res.statusCode,
      durationMs: Math.round((performance.now() - reqStart) * 100) / 100,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 240),
      resBytes: Number(res.getHeader('content-length') ?? 0) || 0,
    });
    if (pendingWebRequests.length > 200)
      pendingWebRequests.splice(0, pendingWebRequests.length - 200);
  });

  if (pathname === '/healthz') {
    const body = JSON.stringify({ status: 'ok', service: 'dayflow-web' });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return;
  }

  const legacyAlpha = process.env['DAYFLOW_LEGACY_ALPHA'] === '1';

  if (legacyAlpha && pathname === '/') {
    parsed.searchParams.set('entry', 'home');
    res.writeHead(302, {
      Location: `/alpha/index.html${parsed.search}#login`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }

  if (legacyAlpha && (pathname === '/login' || pathname === '/request-account')) {
    res.writeHead(302, {
      Location: `/alpha/index.html${parsed.search}#${pathname.slice(1)}`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }

  if (pathname === '/alpha' || pathname === '/alpha/') {
    res.writeHead(302, {
      Location: `/alpha/index.html${parsed.search}`,
      'Cache-Control': 'no-store',
    });
    res.end();
    return;
  }

  // Canonical React 19 SPA routes: production workspace (/ + workspace paths), compatibility
  // /next/* prefix during Wave 8A soak, System Administration Console (/admin/*), and
  // Design System Sentinel/Gallery/Inspector (/sentinel).
  const canonicalPath = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  const isSpaRoute =
    canonicalPath === '/' ||
    canonicalPath === '/overview' ||
    canonicalPath === '/orbit' ||
    canonicalPath === '/watches' ||
    canonicalPath === '/saved' ||
    canonicalPath === '/hub' ||
    canonicalPath === '/login' ||
    canonicalPath === '/request-account' ||
    canonicalPath === '/sentinel' ||
    canonicalPath === '/admin' ||
    canonicalPath.startsWith('/admin/') ||
    canonicalPath === '/next' ||
    canonicalPath.startsWith('/next/');

  if (isSpaRoute) {
    if (!sendFile(res, join(DIST_DIR, 'index.html'), method, 'no-cache', req.headers)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    }
    return;
  }

  // Live RSS feed aggregator for Alpha Orbit.
  if (pathname === '/alpha/news') {
    const city = parsed.searchParams.get('city') ?? 'nyc';
    const selected = publishers.filter(([, , , , local]) => !local || local === city);
    const hasCuratedLocal = selected.some(
      ([topic, , , , local]) => topic === 'local' && local === city,
    );
    if (!hasCuratedLocal) {
      const dynamic = dynamicLocalFeed(parsed.searchParams.get('q'), parsed.searchParams.get('cc'));
      if (dynamic) selected.unshift(dynamic);
    }
    const feeds = await Promise.all(
      selected.map(async ([topic, source, beat, url]) => {
        const urlStr = String(url);
        const wasCached = Boolean(feedCache.get(urlStr)?.expires > Date.now());
        const t0 = performance.now();
        try {
          const items = await cachedEntries(urlStr);
          recordFeedOutcome(
            String(topic),
            String(source),
            urlStr,
            wasCached ? 'cached' : 'ok',
            performance.now() - t0,
            items.length,
            null,
          );
          return { topic, source, beat, entries: items };
        } catch (err) {
          recordFeedOutcome(
            String(topic),
            String(source),
            urlStr,
            'error',
            performance.now() - t0,
            0,
            err instanceof Error ? err.message : 'Fetch error',
          );
          return { topic, source, beat, entries: [] };
        }
      }),
    );
    const body = JSON.stringify(feeds);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return;
  }

  // Serve static files strictly within DIST_DIR (no path traversal or dotfiles).
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }

  if (decodedPath.includes('\0') || decodedPath.split('/').some((seg) => seg.startsWith('.'))) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const candidate = resolve(DIST_DIR, `.${decodedPath}`);
  if (candidate !== DIST_DIR && !candidate.startsWith(`${DIST_DIR}/`)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const isHashedAsset = decodedPath.startsWith('/assets/');
  const isLoginClip = decodedPath.startsWith('/alpha/media/login/') && decodedPath.endsWith('.mp4');
  const cacheControl = isHashedAsset
    ? 'public, max-age=31536000, immutable'
    : isLoginClip
      ? 'public, max-age=86400'
      : 'no-cache';

  if (sendFile(res, candidate, method, cacheControl, req.headers)) return;

  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not Found');
});

const shutdown = (signal) => {
  console.log(`Shutting down dayflow-web (${signal})`);
  server.close(() => process.exit(0));
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

server.listen(PORT, BIND_HOST, () => {
  console.log(`dayflow-web listening on http://${BIND_HOST}:${PORT}`);
});

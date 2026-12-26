import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
// Another folder is for tests, which must not depend on the last build.
const DIST_DIR = resolve(process.env['DAYFLOW_WEB_DIST'] ?? join(HERE, 'dist'));

function readRootEnvKey(keys) {
  for (const key of keys) {
    const val = (process.env[key] ?? '').trim();
    if (val) return val;
  }
  try {
    const raw = readFileSync(join(REPO_ROOT, '.env'), 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const name = trimmed.slice(0, eq).trim();
      if (!keys.includes(name)) continue;
      const value = trimmed
        .slice(eq + 1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (value) return value;
    }
  } catch {
    // No .env file present
  }
  return '';
}

const BIND_HOST = process.env['DAYFLOW_WEB_BIND'] ?? '127.0.0.1';
const PORT = Number(process.env['DAYFLOW_WEB_PORT'] ?? '4180');
const RELAY_INTERNAL_URL = (
  process.env['DAYFLOW_RELAY_INTERNAL_URL'] ?? 'http://127.0.0.1:8787'
).replace(/\/$/, '');
const MAPBOX_ACCESS_TOKEN = readRootEnvKey(['MAPBOX_ACCESS_TOKEN', 'DAYFLOW_MAPBOX_TOKEN']);

function getEarthConfig() {
  if (MAPBOX_ACCESS_TOKEN) {
    return {
      imageryProvider: 'mapbox',
      tileSize: 512,
      maxZoom: 20,
      attribution: 'Mapbox @2x · Maxar',
    };
  }
  return {
    imageryProvider: 'esri-clarity',
    tileSize: 256,
    maxZoom: 18,
    attribution: 'Esri World Imagery Clarity',
  };
}

const publishersPath = join(DIST_DIR, 'alpha', 'publishers.json');
const publishers = JSON.parse(readFileSync(publishersPath, 'utf8'));

// Per-publisher live health tracking & non-blocking telemetry forwarder to relay.
const feedHealthMap = new Map();
const pendingWebRequests = [];
const pendingFeedLogs = [];

// Live global geostationary weather satellite cloud composite cache (15-min TTL)
const CLOUDS_TTL_MS = 15 * 60 * 1000;
let cloudsCache = null;

// Live Coinbase Exchange spot quotes + 24h/7d candles + FRED US 2Y Treasury Yield cache (60s TTL)
const MARKET_QUOTES_TTL_MS = 60 * 1000;
let marketQuotesCache = null;

function formatUsdLive(price) {
  return price.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatPctLive(pct) {
  const sign = pct >= 0 ? '+' : '';
  return `${sign}${pct.toFixed(2)}%`;
}

function sampleSeries(values, maxPoints = 16) {
  if (values.length <= maxPoints) return values;
  const out = [];
  for (let i = 0; i < maxPoints; i += 1) {
    const idx = Math.round((i * (values.length - 1)) / (maxPoints - 1));
    out.push(values[idx]);
  }
  return out;
}

async function fetchCoinbaseAsset(asset, displayName) {
  const headers = { 'User-Agent': 'DayFlow Market Pulse/1.0' };
  const [statsResp, candles24Resp, candles7dResp] = await Promise.all([
    fetch(`https://api.exchange.coinbase.com/products/${asset}-USD/stats`, {
      headers,
      signal: AbortSignal.timeout(5_000),
    }),
    fetch(`https://api.exchange.coinbase.com/products/${asset}-USD/candles?granularity=3600`, {
      headers,
      signal: AbortSignal.timeout(5_000),
    }),
    fetch(`https://api.exchange.coinbase.com/products/${asset}-USD/candles?granularity=21600`, {
      headers,
      signal: AbortSignal.timeout(5_000),
    }),
  ]);
  if (!statsResp.ok) throw new Error('Coinbase stats failed');
  const stats = await statsResp.json();
  const price = Number(stats?.last);
  const open24 = Number(stats?.open);
  if (!Number.isFinite(price) || !Number.isFinite(open24) || price <= 0 || open24 <= 0) {
    throw new Error('Invalid stats');
  }
  const change24hPct = ((price - open24) / open24) * 100;

  let points24h = [];
  if (candles24Resp.ok) {
    const raw = await candles24Resp.json();
    if (Array.isArray(raw)) {
      points24h = raw
        .slice(0, 24)
        .reverse()
        .map((c) => Number(c?.[4]))
        .filter((n) => Number.isFinite(n) && n > 0);
    }
  }
  if (points24h.length < 2) points24h = [open24, price];
  else points24h = sampleSeries([...points24h.slice(0, -1), price], 16);

  let points7d = [];
  if (candles7dResp.ok) {
    const raw = await candles7dResp.json();
    if (Array.isArray(raw)) {
      points7d = raw
        .slice(0, 28)
        .reverse()
        .map((c) => Number(c?.[4]))
        .filter((n) => Number.isFinite(n) && n > 0);
    }
  }
  if (points7d.length < 2) points7d = points24h;
  else points7d = sampleSeries([...points7d.slice(0, -1), price], 16);

  const open7d = points7d[0] || open24;
  const change7dPct = open7d > 0 ? ((price - open7d) / open7d) * 100 : change24hPct;

  return {
    spot: { asset, price, changePct: change24hPct },
    series: {
      ticker: `${asset} / USD`,
      name: displayName,
      value: formatUsdLive(price),
      change24h: formatPctLive(change24hPct),
      change7d: formatPctLive(change7dPct),
      change24hPct,
      change7dPct,
      points24h,
      points7d,
      source: 'Coinbase',
    },
  };
}

async function fetchFredUs2y() {
  const resp = await fetch('https://fred.stlouisfed.org/graph/fredgraph.csv?id=DGS2', {
    headers: { 'User-Agent': 'DayFlow Market Pulse/1.0' },
    signal: AbortSignal.timeout(6_000),
  });
  if (!resp.ok) throw new Error('FRED DGS2 failed');
  const csv = await resp.text();
  const rows = csv
    .trim()
    .split(/\r?\n/)
    .slice(-45)
    .map((line) => {
      const [date, rawVal] = line.split(',');
      const val = Number(rawVal);
      return date && Number.isFinite(val) ? { date, val } : null;
    })
    .filter((r) => r !== null);
  if (rows.length < 2) throw new Error('Insufficient FRED points');
  const latest = rows[rows.length - 1].val;
  const prev1d = rows[rows.length - 2].val;
  const prev7d = rows[Math.max(0, rows.length - 6)].val;
  const delta1d = latest - prev1d;
  const delta7dBp = Math.round((latest - prev7d) * 100);
  const points24h = rows.slice(-8).map((r) => r.val);
  const points7d = rows.slice(-16).map((r) => r.val);
  return {
    ticker: 'US 2Y',
    name: 'Treasury yield',
    value: `${latest.toFixed(2)}%`,
    change24h: `${delta1d >= 0 ? '+' : ''}${delta1d.toFixed(2)}%`,
    change7d: `${delta7dBp >= 0 ? '+' : ''}${delta7dBp} bp`,
    change24hPct: delta1d,
    change7dPct: delta7dBp,
    points24h,
    points7d,
    source: 'FRED (Federal Reserve)',
  };
}

async function getLiveMarketQuotes() {
  const now = Date.now();
  if (marketQuotesCache && marketQuotesCache.expires > now) {
    return marketQuotesCache;
  }
  const assetDefs = [
    ['BTC', 'Bitcoin'],
    ['ETH', 'Ethereum'],
    ['SOL', 'Solana'],
  ];
  const [assetResults, us2yResult] = await Promise.all([
    Promise.allSettled(assetDefs.map(([sym, name]) => fetchCoinbaseAsset(sym, name))),
    fetchFredUs2y().then(
      (value) => ({ status: 'fulfilled', value }),
      (reason) => ({ status: 'rejected', reason }),
    ),
  ]);
  const fulfilledAssets = assetResults.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  const quotes = fulfilledAssets.map((a) => a.spot);
  const series = fulfilledAssets
    .filter((a) => a.spot.asset === 'ETH' || a.spot.asset === 'SOL')
    .map((a) => a.series);
  if (us2yResult.status === 'fulfilled') {
    series.push(us2yResult.value);
  }
  if (quotes.length > 0 || series.length > 0) {
    marketQuotesCache = {
      quotes,
      series,
      source: 'live',
      updatedAt: new Date(now).toISOString(),
      expires: now + MARKET_QUOTES_TTL_MS,
    };
    return marketQuotesCache;
  }
  if (marketQuotesCache) {
    marketQuotesCache = { ...marketQuotesCache, expires: now + 30_000 };
    return marketQuotesCache;
  }
  return null;
}

// Live Polymarket active 24h markets cache (5-min TTL) for the Prediction markets watch
const POLYMARKET_TTL_MS = 5 * 60 * 1000;
let polymarketCache = null;

async function getLivePolymarketFeed() {
  const now = Date.now();
  if (polymarketCache && polymarketCache.expires > now) {
    return polymarketCache.group;
  }
  try {
    const resp = await fetch(
      'https://gamma-api.polymarket.com/markets?active=true&closed=false&order=volume24hr&ascending=false&limit=6',
      {
        headers: { 'User-Agent': 'DayFlow Live Markets/1.0' },
        signal: AbortSignal.timeout(6_000),
      },
    );
    if (!resp.ok) throw new Error(`Polymarket HTTP ${resp.status}`);
    const list = await resp.json();
    if (!Array.isArray(list)) throw new Error('Invalid Polymarket payload');
    const items = list.slice(0, 5).flatMap((m) => {
      const question = typeof m?.question === 'string' ? m.question.trim() : '';
      const slug = String(m?.events?.[0]?.slug || m?.slug || '').trim();
      if (!question || !slug) return [];
      let oddsSummary = '';
      try {
        const outcomes = JSON.parse(String(m?.outcomes ?? '[]'));
        const prices = JSON.parse(String(m?.outcomePrices ?? '[]'));
        if (Array.isArray(outcomes) && Array.isArray(prices) && outcomes.length >= 2) {
          const p0 = Math.round(Number(prices[0]) * 100);
          const p1 = Math.round(Number(prices[1]) * 100);
          if (Number.isFinite(p0) && Number.isFinite(p1)) {
            oddsSummary = `${outcomes[0]} ${p0}% · ${outcomes[1]} ${p1}%`;
          }
        }
      } catch {
        /* Ignore malformed odds */
      }
      const vol = Number(m?.volume24hr ?? 0);
      const volStr =
        Number.isFinite(vol) && vol >= 1_000_000
          ? `$${(vol / 1_000_000).toFixed(2)}M 24h vol`
          : Number.isFinite(vol) && vol >= 1_000
            ? `$${Math.round(vol / 1_000)}K 24h vol`
            : '';
      const excerptText =
        [oddsSummary, volStr].filter(Boolean).join(' · ') || 'Live Polymarket contract';
      const ts = Date.parse(String(m?.updatedAt ?? ''));
      return [
        {
          title: oddsSummary ? `${question} (${oddsSummary})` : question,
          excerpt: excerptText,
          url: `https://polymarket.com/event/${encodeURIComponent(slug)}`,
          date: Number.isFinite(ts) ? ts : now,
        },
      ];
    });
    const group = {
      topic: 'markets',
      source: 'Polymarket · Live',
      beat: 'Active 24h prediction markets',
      entries: items,
    };
    polymarketCache = { group, expires: now + POLYMARKET_TTL_MS };
    return group;
  } catch {
    return polymarketCache?.group ?? null;
  }
}

// Live RainViewer Doppler weather radar frame metadata cache (5-min TTL)
const RADAR_META_TTL_MS = 5 * 60 * 1000;
let radarMetaCache = null;

// Bounded LRU cache for photorealistic satellite, translucent labels & live weather radar tiles
const MAX_EARTH_TILE_CACHE = 1400;
const MAX_EARTH_TILE_BYTES = 72 * 1024 * 1024;
const earthTileCache = new Map();
const earthTileInFlight = new Map();
let earthTileCacheBytes = 0;

function evictEarthTileCache() {
  while (earthTileCache.size > MAX_EARTH_TILE_CACHE || earthTileCacheBytes > MAX_EARTH_TILE_BYTES) {
    const oldestKey = earthTileCache.keys().next().value;
    if (oldestKey === undefined) break;
    const old = earthTileCache.get(oldestKey);
    earthTileCache.delete(oldestKey);
    if (old?.buffer) earthTileCacheBytes -= old.buffer.length;
  }
}

async function getRainViewerRadarMeta() {
  const now = Date.now();
  if (radarMetaCache && radarMetaCache.expires > now) {
    return radarMetaCache;
  }
  try {
    const resp = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
      headers: { 'User-Agent': 'DayFlow Weather Satellite/1.0' },
      signal: AbortSignal.timeout(8_000),
    });
    if (!resp.ok) throw new Error('RainViewer meta failed');
    const json = await resp.json();
    const host =
      typeof json?.host === 'string' && json.host.startsWith('https://')
        ? json.host.replace(/\/$/, '')
        : 'https://tilecache.rainviewer.com';
    const past = Array.isArray(json?.radar?.past) ? json.radar.past : [];
    const latest = past[past.length - 1];
    if (
      !latest ||
      typeof latest.path !== 'string' ||
      !/^\/v2\/radar\/[a-zA-Z0-9_-]+$/.test(latest.path)
    ) {
      throw new Error('RainViewer missing latest radar path');
    }
    radarMetaCache = {
      host,
      path: latest.path,
      time: Number(latest.time) || Math.floor(now / 1000),
      expires: now + RADAR_META_TTL_MS,
    };
    return radarMetaCache;
  } catch {
    if (radarMetaCache) {
      radarMetaCache = { ...radarMetaCache, expires: now + 60_000 };
      return radarMetaCache;
    }
    return null;
  }
}

async function fetchTileFromUrl(url) {
  const resp = await fetch(url, {
    headers: { 'User-Agent': 'DayFlow Earth/1.0' },
    signal: AbortSignal.timeout(8_000),
  });
  if (resp.status === 404 || resp.status === 204) {
    return { status: 404, buffer: null };
  }
  if (!resp.ok) {
    return { status: resp.status, buffer: null };
  }
  return { status: 200, buffer: Buffer.from(await resp.arrayBuffer()) };
}

async function getEarthTile(layer, z, x, y) {
  const now = Date.now();
  const earthCfg = getEarthConfig();
  let cacheKey = `${layer}:${earthCfg.imageryProvider}:${z}:${x}:${y}`;
  let contentType = 'image/jpeg';
  let ttlMs = 60 * 60 * 1000;
  let radarTime = null;
  let providerName = earthCfg.imageryProvider;

  if (layer === 'sat') {
    if (z < 2 || z > earthCfg.maxZoom) return { status: 404 };
    contentType = 'image/jpeg';
    ttlMs = 60 * 60 * 1000;
  } else if (layer === 'labels') {
    if (z < 1 || z > 18) return { status: 404 };
    cacheKey = `labels:${z}:${x}:${y}`;
    contentType = 'image/png';
    ttlMs = 60 * 60 * 1000;
    providerName = 'esri-reference';
  } else if (layer === 'radar') {
    if (z < 1 || z > 7) return { status: 404 };
    const meta = await getRainViewerRadarMeta();
    if (!meta) return null;
    radarTime = meta.time;
    cacheKey = `radar:${meta.time}:${z}:${x}:${y}`;
    contentType = 'image/png';
    ttlMs = 5 * 60 * 1000;
    providerName = 'rainviewer';
  } else {
    return null;
  }

  const cached = earthTileCache.get(cacheKey);
  if (cached && cached.expires > now) {
    earthTileCache.delete(cacheKey);
    earthTileCache.set(cacheKey, cached);
    return cached;
  }

  const existing = earthTileInFlight.get(cacheKey);
  if (existing) return existing;

  const pending = (async () => {
    try {
      let result = null;

      if (layer === 'sat') {
        if (MAPBOX_ACCESS_TOKEN) {
          const mapboxUrl = `https://api.mapbox.com/v4/mapbox.satellite/${z}/${x}/${y}@2x.jpg90?access_token=${encodeURIComponent(MAPBOX_ACCESS_TOKEN)}`;
          try {
            const mb = await fetchTileFromUrl(mapboxUrl);
            if (mb.status === 200 || mb.status === 404) {
              result = mb;
              providerName = 'mapbox';
            }
          } catch {
            // Fall through gracefully to Esri Clarity if Mapbox is unreachable
          }
        }

        if (!result && z <= 18) {
          const clarityUrl = `https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`;
          const cl = await fetchTileFromUrl(clarityUrl);
          if (cl.status === 200) {
            result = cl;
            providerName = 'esri-clarity';
          } else if (cl.status === 404 && z >= 16) {
            // Fall back once to latest Esri World Imagery for brand-new z=16-18 urban areas
            const latestUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`;
            const latest = await fetchTileFromUrl(latestUrl);
            result = latest;
            providerName = 'esri-latest';
          } else {
            result = cl;
            providerName = 'esri-clarity';
          }
        }
      } else if (layer === 'labels') {
        const labelsUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}?blankTile=false`;
        result = await fetchTileFromUrl(labelsUrl);
      } else if (layer === 'radar') {
        const meta = await getRainViewerRadarMeta();
        if (!meta) return null;
        const radarUrl = `${meta.host}${meta.path}/256/${z}/${x}/${y}/6/1_1.png`;
        result = await fetchTileFromUrl(radarUrl);
      }

      if (!result) return null;
      if (result.status === 404) {
        const missEntry = {
          status: 404,
          buffer: null,
          contentType: 'text/plain; charset=utf-8',
          radarTime,
          providerName,
          expires: now + 15 * 60 * 1000,
        };
        earthTileCache.set(cacheKey, missEntry);
        evictEarthTileCache();
        return missEntry;
      }
      if (result.status !== 200 || !result.buffer) {
        // Never cache transient errors (429 / 5xx) as permanent missing tiles
        return null;
      }

      const entry = {
        status: 200,
        buffer: result.buffer,
        contentType,
        radarTime,
        providerName,
        expires: now + ttlMs,
      };
      const prev = earthTileCache.get(cacheKey);
      if (prev?.buffer) earthTileCacheBytes -= prev.buffer.length;
      earthTileCache.set(cacheKey, entry);
      earthTileCacheBytes += result.buffer.length;
      evictEarthTileCache();
      return entry;
    } catch {
      return null;
    } finally {
      earthTileInFlight.delete(cacheKey);
    }
  })();

  earthTileInFlight.set(cacheKey, pending);
  return pending;
}

async function getLiveWeatherClouds() {
  const now = Date.now();
  if (cloudsCache && cloudsCache.expires > now) {
    return cloudsCache;
  }
  const upstreamUrls = [
    'https://clouds.matteason.co.uk/images/4096x2048/clouds.jpg',
    'https://clouds.matteason.co.uk/images/2048x1024/clouds.jpg',
  ];
  for (const url of upstreamUrls) {
    try {
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'DayFlow Weather Satellite/1.0' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!resp.ok) continue;
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length < 50_000) continue;
      cloudsCache = {
        buffer: buf,
        source: 'live-global-wx-sat',
        updatedAt: new Date(now).toISOString(),
        expires: now + CLOUDS_TTL_MS,
      };
      return cloudsCache;
    } catch {
      /* Try next mirror or fallback */
    }
  }
  if (cloudsCache) {
    cloudsCache = { ...cloudsCache, expires: now + 3 * 60 * 1000 };
    return cloudsCache;
  }
  try {
    const fallbackPath = join(DIST_DIR, 'textures', 'earth-clouds-fallback.jpg');
    const buf = readFileSync(fallbackPath);
    return {
      buffer: buf,
      source: 'bundled-fallback',
      updatedAt: new Date(now).toISOString(),
      expires: now + 60_000,
    };
  } catch {
    return null;
  }
}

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
  '.mp3': 'audio/mpeg',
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

  if (ext === '.mp4' || ext === '.mp3') {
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
    if (pathname === '/healthz' || pathname === '/version.json') return;
    // Skip noisy static asset & tile chunks so logs focus on page & API traffic
    if (
      pathname.startsWith('/assets/') ||
      pathname.startsWith('/api/earth/tile/') ||
      /\.(?:mp3|mp4|png|webp|ico|woff2?|css|js|svg|jpe?g|map)$/i.test(pathname)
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
    canonicalPath === '/messages' ||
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

  // Live Coinbase Exchange spot quotes + candles + FRED US 2Y yield for Market Pulse & Ticker
  if (pathname === '/api/market/quotes') {
    const snap = await getLiveMarketQuotes();
    const payload = snap
      ? { quotes: snap.quotes, series: snap.series, source: snap.source, updatedAt: snap.updatedAt }
      : { quotes: [], series: [], source: 'unavailable', updatedAt: new Date().toISOString() };
    const body = JSON.stringify(payload);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(body)),
      'Cache-Control': 'public, max-age=60',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return;
  }

  // Live global geostationary weather satellite cloud layer (15-min server cache, same-origin)
  if (pathname === '/api/earth/clouds') {
    const clouds = await getLiveWeatherClouds();
    if (!clouds) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Weather satellite unavailable');
      return;
    }
    res.writeHead(200, {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(clouds.buffer.length),
      'Cache-Control': 'public, max-age=900',
      'X-Content-Type-Options': 'nosniff',
      'X-DayFlow-Clouds-Source': clouds.source,
      'X-DayFlow-Clouds-Updated': clouds.updatedAt,
    });
    res.end(method === 'HEAD' ? undefined : clouds.buffer);
    return;
  }

  // Active Earth satellite imagery capabilities (Mapbox @2x 512px when token configured, else Esri Clarity 256px)
  if (pathname === '/api/earth/config') {
    const body = JSON.stringify(getEarthConfig());
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': String(Buffer.byteLength(body)),
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return;
  }

  // Deep-zoom photorealistic satellite imagery (Mapbox @2x / Esri Clarity), translucent labels/borders (Esri), & live Doppler radar (RainViewer) tile proxy
  const tileMatch =
    /^\/api\/earth\/tile\/(sat|radar|labels)\/(\d{1,2})\/(\d{1,6})\/(\d{1,6})$/.exec(pathname);
  if (tileMatch) {
    const layer = tileMatch[1];
    const z = Number(tileMatch[2]);
    const x = Number(tileMatch[3]);
    const y = Number(tileMatch[4]);
    const maxAllowedZ = layer === 'sat' ? getEarthConfig().maxZoom : 18;
    const maxCoord = 2 ** z;
    if (
      !Number.isInteger(z) ||
      z < 1 ||
      z > maxAllowedZ ||
      x < 0 ||
      x >= maxCoord ||
      y < 0 ||
      y >= maxCoord
    ) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid tile coordinates');
      return;
    }
    const tile = await getEarthTile(layer, z, x, y);
    if (!tile) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Tile unavailable');
      return;
    }
    if (tile.status === 404 || !tile.buffer) {
      res.writeHead(404, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'public, max-age=900',
      });
      res.end('Tile coverage unavailable');
      return;
    }
    const headers = {
      'Content-Type': tile.contentType,
      'Content-Length': String(tile.buffer.length),
      'Cache-Control':
        layer === 'sat' || layer === 'labels' ? 'public, max-age=86400' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    };
    if (tile.providerName) {
      headers['X-DayFlow-Earth-Provider'] = tile.providerName;
    }
    if (tile.radarTime) {
      headers['X-DayFlow-Radar-Time'] = new Date(tile.radarTime * 1000).toISOString();
    }
    res.writeHead(200, headers);
    res.end(method === 'HEAD' ? undefined : tile.buffer);
    return;
  }

  // Live RSS feed aggregator + Polymarket + custom topic feeds for DayFlow Workspace.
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
    const rawCustom = parsed.searchParams.get('custom');
    if (rawCustom) {
      const customPairs = rawCustom
        .split('|')
        .map((pair) => pair.trim())
        .filter(Boolean)
        .slice(0, 6);
      for (const pair of customPairs) {
        const sep = pair.indexOf(':');
        if (sep <= 0) continue;
        const id = pair
          .slice(0, sep)
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '')
          .slice(0, 48);
        const queryText = pair
          .slice(sep + 1)
          .replace(/\p{Cc}/gu, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80);
        if (!id || !queryText) continue;
        const searchUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(queryText)}&hl=en-US&gl=US&ceid=US:en`;
        selected.push([id, `${queryText} · Live`, `Live search · ${queryText}`, searchUrl]);
      }
    }
    const [feeds, polyGroup] = await Promise.all([
      Promise.all(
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
      ),
      getLivePolymarketFeed(),
    ]);
    if (polyGroup && polyGroup.entries.length > 0) {
      feeds.unshift(polyGroup);
    }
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

  const candidate =
    canonicalPath === '/discover'
      ? join(DIST_DIR, 'discover', 'index.html')
      : resolve(DIST_DIR, `.${decodedPath}`);
  if (candidate !== DIST_DIR && !candidate.startsWith(`${DIST_DIR}/`)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  const isHashedAsset = decodedPath.startsWith('/assets/');
  const isTexture = decodedPath.startsWith('/textures/') && decodedPath.endsWith('.jpg');
  const isLoginClip = decodedPath.startsWith('/alpha/media/login/') && decodedPath.endsWith('.mp4');
  const cacheControl = isHashedAsset
    ? 'public, max-age=31536000, immutable'
    : isTexture
      ? 'public, max-age=604800'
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

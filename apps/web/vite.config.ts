import react from '@vitejs/plugin-react';
import { defineConfig, type PreviewServer, type ViteDevServer } from 'vite';
import { alphaNews } from './alpha-news.ts';
import { alphaQr } from './alpha-qr.ts';
import { alphaVersion } from './alpha-version.ts';
import { buildId } from './build-id.ts';
import { englishOnly } from './english-only.ts';

const relayTarget = process.env['VITE_RELAY_URL'] ?? 'http://127.0.0.1:8787';

function serveDiscover(server: ViteDevServer | PreviewServer) {
  server.middlewares.use((req, _res, next) => {
    if (req.url) req.url = req.url.replace(/^\/discover\/?(?=\?|$)/, '/discover/index.html');
    next();
  });
}

export default defineConfig({
  plugins: [
    { name: 'discover', configureServer: serveDiscover, configurePreviewServer: serveDiscover },
    englishOnly(),
    react(),
    alphaNews(),
    alphaQr(),
    alphaVersion(),
    buildId(),
  ],
  // The DB worker (src/store-host/db-worker.ts) is spawned as `new Worker(new URL('./db-worker.ts',
  // import.meta.url), { type: 'module' })`. Vite handles that form natively and bundles the worker
  // as its own ES-module chunk; `worker.format: 'es'` is set explicitly so the worker chunk is an ES
  // module (opfs-sahpool uses ESM import of the wasm module) and never falls back to IIFE, which
  // would break the dynamic sqlite-wasm import. opfs-sahpool needs NO COOP/COEP headers (ADR-0012).
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    sourcemap: true,
    // Deterministic chunk names so scripts/check-perf-budgets.mjs can identify the main chunk
    // without a manifest lookup, and so a bundle-size diff is readable in a PR.
    rollupOptions: {
      output: {
        entryFileNames: 'assets/main-[hash].js',
        chunkFileNames: 'assets/chunk-[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/v1': { target: relayTarget, changeOrigin: false },
    },
  },
  // Bind preview to IPv4 127.0.0.1 explicitly. Vite's default `localhost` resolves to IPv6 ::1 only
  // inside the pinned Playwright container (mcr.microsoft.com/playwright:v1.66.0-noble), while the
  // playwright.config webServer health check and every surface baseURL use http://127.0.0.1:4173 —
  // the mismatch makes the visual and a11y jobs time out waiting for a server that is up but on the
  // wrong stack. Binding to 127.0.0.1 makes the host the config already targets the host the server
  // actually serves.
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    proxy: {
      '/v1': { target: relayTarget, changeOrigin: false },
    },
  },
});

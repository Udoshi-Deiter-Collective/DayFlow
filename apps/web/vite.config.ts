import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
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
  server: { port: 5173, strictPort: true },
  // Bind preview to IPv4 127.0.0.1 explicitly. Vite's default `localhost` resolves to IPv6 ::1 only
  // inside the pinned Playwright container (mcr.microsoft.com/playwright:v1.66.0-noble), while the
  // playwright.config webServer health check and every surface baseURL use http://127.0.0.1:4173 —
  // the mismatch makes the visual and a11y jobs time out waiting for a server that is up but on the
  // wrong stack. Binding to 127.0.0.1 makes the host the config already targets the host the server
  // actually serves.
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
});

import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * A page for the browser tests that shows the messenger's real components with prepared data. It is
 * outside `src`, so no build of the product can take it in.
 */
// A browser run in another test slot (DAYFLOW_TEST_SLOT, checked by playwright.config.ts) builds
// into its own folder and passes its own port, so that it leaves the files of slot 0 alone.
const slot = process.env['DAYFLOW_TEST_SLOT'] ?? '0';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', outDir: slot === '0' ? 'dist' : `dist-s${slot}`, emptyOutDir: true },
  preview: { host: '127.0.0.1', port: 4174, strictPort: true },
});

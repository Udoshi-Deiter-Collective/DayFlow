import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/**
 * The page that the live tests drive (`services/relay/integration/browser.ts`). It is in no build of
 * the web app. The target is that of `apps/web`.
 */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  build: { target: 'es2022', emptyOutDir: true },
});

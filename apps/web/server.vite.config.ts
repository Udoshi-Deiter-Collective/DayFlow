import { defineConfig } from 'vite';

/** `server.mjs` with its dependency in one file, for the folder of the live site (release-web.sh). */
// biome-ignore lint/style/noDefaultExport: Vite reads only a default export
export default defineConfig({
  publicDir: false,
  ssr: { noExternal: true },
  build: {
    ssr: 'server.mjs',
    target: 'node22',
    minify: false,
    rolldownOptions: { output: { entryFileNames: 'server.mjs' } },
  },
});

import { defineConfig } from 'vite';

/** `server.mjs` with its dependency in one file, for the folder of the live site (release-web.sh). */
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

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

const FILE = 'alpha/generated/lean-qr.mjs';

/** The library as published, under its license, which has to stay with a copy. */
function library(): string {
  const entry = fileURLToPath(import.meta.resolve('lean-qr'));
  const license = readFileSync(join(dirname(entry), 'LICENSE'), 'utf8');
  return `/*! lean-qr\n${license}*/\n${readFileSync(entry, 'utf8')}`;
}

/**
 * The Alpha page has no bundler, so it gets the QR library as a file of its own. Taken from
 * node_modules, it is always the version in the lockfile, the same one the workspace uses.
 */
export function alphaQr(): Plugin {
  return {
    name: 'dayflow-alpha-qr',
    configureServer(server) {
      server.middlewares.use(`/${FILE}`, (_request, response) => {
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.end(library());
      });
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: FILE, source: library() });
    },
  };
}

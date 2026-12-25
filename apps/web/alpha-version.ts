import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';

const SOURCE = new URL('./src/version/', import.meta.url);
const SCRIPT = 'alpha/generated/version.js';
const STYLE = 'alpha/generated/version.css';

/** The workspace's own check and notice as one plain script, because the Alpha page has no bundler. */
async function script(): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    build: {
      write: false,
      target: 'es2022',
      lib: {
        entry: fileURLToPath(new URL('alpha.ts', SOURCE)),
        formats: ['iife'],
        name: 'dayflowVersion',
      },
    },
  });
  const chunks = (Array.isArray(result) ? result : [result]).flatMap((r) =>
    'output' in r ? r.output : [],
  );
  const [chunk, ...others] = chunks;
  if (chunk?.type !== 'chunk' || others.length > 0) {
    throw new Error('expected one script for the Alpha page');
  }
  return chunk.code;
}
const style = (): string => readFileSync(new URL('version.css', SOURCE), 'utf8');

export function alphaVersion(): Plugin {
  return {
    name: 'dayflow-alpha-version',
    configureServer(server) {
      server.middlewares.use(`/${SCRIPT}`, (_request, response, next) => {
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        script().then((code) => response.end(code), next);
      });
      server.middlewares.use(`/${STYLE}`, (_request, response) => {
        response.setHeader('Content-Type', 'text/css; charset=utf-8');
        response.end(style());
      });
    },
    async generateBundle() {
      this.emitFile({ type: 'asset', fileName: SCRIPT, source: await script() });
      this.emitFile({ type: 'asset', fileName: STYLE, source: style() });
    },
  };
}

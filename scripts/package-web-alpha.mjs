// Build an offline copy of the alpha with no third-party requests on load.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const src = new URL('../apps/web/public/alpha/', import.meta.url);
const out = new URL('../out/', import.meta.url);
const read = (path) => readFileSync(new URL(path, src), 'utf8');
let html = read('index.html');
for (const file of [
  'generated/theme.css',
  'orbit.css',
  'satellites.css',
  'catalog.css',
  'scenarios.css',
  'glance.css',
]) {
  html = html.replace(
    `<link rel="stylesheet" href="${file}" />`,
    () => `<style>${read(file)}</style>`,
  );
}
for (const name of ['source-sans-3-400.woff2', 'source-sans-3-600.woff2']) {
  const font = readFileSync(new URL(`media/${name}`, src)).toString('base64');
  html = html.replaceAll(`media/${name}`, `data:font/woff2;base64,${font}`);
}
for (const [path, mime] of [
  ['../favicon.ico', 'image/x-icon'],
  ['../dayflow-logo.png', 'image/png'],
  ['../dayflow-account.webp', 'image/webp'],
  ['media/glance-avatar-128.webp', 'image/webp'],
  ['media/glance-avatar.webp', 'image/webp'],
]) {
  const data = readFileSync(new URL(path, src)).toString('base64');
  html = html.replaceAll(path, `data:${mime};base64,${data}`);
}
for (const script of [
  'generated/instrument.js',
  'appearance.js',
  'icons.js',
  'briefing.js',
  'world-atlas.js',
  'globe-earth.js',
  'orbit.js',
  'onboarding.js',
  'catalog-data.js',
  'satellites.js',
  'catalog.js',
  'scenarios.js',
  'glance-md.js',
  'glance-voice.js',
  'glance.js',
  'login-video.js',
  'board.js',
]) {
  const js = read(script);
  html = html.replace(
    `<script src="${script}"></script>`,
    () =>
      '<script>' +
      (script === 'briefing.js' ? `window.alphaPublishers=${read('publishers.json')};` : '') +
      js +
      '</script>',
  );
}
mkdirSync(out, { recursive: true });
const packaged =
  html +
  '\n<!--\n' +
  ['source-sans-3-license.txt', 'lucide-license.txt']
    .map((file) => read(`media/${file}`))
    .join('\n') +
  '\n-->\n';
writeFileSync(new URL('DayFlow-Web-Alpha.html', out), packaged);
writeFileSync(
  new URL('DayFlow-Mobile-Alpha.html', out),
  packaged.replace('<html lang="en">', '<html lang="en" data-mobile>'),
);

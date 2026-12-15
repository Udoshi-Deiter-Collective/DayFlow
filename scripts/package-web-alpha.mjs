// Build an offline copy of the alpha with no third-party requests on load.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const src = new URL('../apps/web/public/alpha/', import.meta.url);
const out = new URL('../out/', import.meta.url);
const read = (path) => readFileSync(new URL(path, src), 'utf8');
const media = {};
for (const name of [
  'avatar.jpg',
  'city.jpg',
  'concert.jpg',
  'ethereum.svg',
  'solana.svg',
  'sound.jpg',
  'space.jpg',
  'sans.woff2',
  'serif.woff2',
]) {
  const mime = name.endsWith('.jpg')
    ? 'image/jpeg'
    : name.endsWith('.svg')
      ? 'image/svg+xml'
      : 'font/woff2';
  media[name] =
    'data:' + mime + ';base64,' + readFileSync(new URL('media/' + name, src)).toString('base64');
}
let html = read('index.html')
  .replace(
    '<link rel="stylesheet" href="orbit.css" />',
    () => '<style>' + read('orbit.css') + '</style>',
  )
  .replace('media/serif.woff2', media['serif.woff2'])
  .replace('media/avatar.jpg', media['avatar.jpg'])
  .replace('media/sans.woff2', media['sans.woff2']);
for (const script of ['icons.js', 'orbit.js', 'board.js']) {
  const js = read(script);
  html = html.replace(
    '<script src="' + script + '"></script>',
    () =>
      '<script>' +
      (script === 'board.js'
        ? 'window.alphaAssets=' +
          JSON.stringify(
            Object.fromEntries(
              Object.entries(media).filter(
                ([k]) => !['avatar.jpg', 'sans.woff2', 'serif.woff2'].includes(k),
              ),
            ),
          ) +
          ';'
        : '') +
      js +
      '</script>',
  );
}
mkdirSync(out, { recursive: true });
const packaged =
  html +
  '\n<!--\n' +
  ['OFL.txt', 'lucide-license.txt', 'credits.txt'].map((file) => read('media/' + file)).join('\n') +
  '\n-->\n';
writeFileSync(new URL('WidgetHub-Web-Alpha.html', out), packaged);
writeFileSync(
  new URL('WidgetHub-Mobile-Alpha.html', out),
  packaged.replace('<html lang="en">', '<html lang="en" data-mobile>'),
);

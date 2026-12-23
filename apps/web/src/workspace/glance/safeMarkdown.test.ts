import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SafeMarkdown } from './safeMarkdown';

describe('SafeMarkdown (Wave 7 — zero raw HTML injection)', () => {
  it('renders headings, lists, emphasis, code, and safe https links', () => {
    const html = renderToStaticMarkup(
      createElement(SafeMarkdown, {
        content:
          '## Daily brief\n- **Weather:** 44°F via `Open-Meteo`\n- [Gothamist](https://gothamist.com/)',
      }),
    );
    expect(html).toContain('<h3');
    expect(html).toContain('<strong>Weather:</strong>');
    expect(html).toContain('<code');
    expect(html).toContain('href="https://gothamist.com/"');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('neutralizes javascript: links and raw HTML script tags', () => {
    const html = renderToStaticMarkup(
      createElement(SafeMarkdown, {
        content: '[Click](javascript:alert(1)) <script>alert(1)</script>',
      }),
    );
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('blocks remote markdown images, rejects http: links, and shows real domain on disguised https links', () => {
    const html = renderToStaticMarkup(
      createElement(SafeMarkdown, {
        content: [
          '![exfil](https://evil.example.com/pixel.png?leak=secret)',
          '[Join Zoom](https://phish.example.net/steal)',
          '[Insecure](http://example.com/insecure)',
        ].join('\n'),
      }),
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('[Image blocked: exfil]');
    expect(html).toContain('phish.example.net');
    expect(html).not.toContain('href="http://example.com/insecure"');
  });

  it('renders fenced code blocks, blockquotes, and tables safely', () => {
    const html = renderToStaticMarkup(
      createElement(SafeMarkdown, {
        content: [
          '> Note: Outlook timed out',
          '',
          '| Source | Status |',
          '| --- | --- |',
          '| Gmail | Ready |',
          '',
          '```ts',
          'const x = 1;',
          '```',
        ].join('\n'),
      }),
    );
    expect(html).toContain('<blockquote');
    expect(html).toContain('<table');
    expect(html).toContain('<pre');
    expect(html).toContain('const x = 1;');
  });
});

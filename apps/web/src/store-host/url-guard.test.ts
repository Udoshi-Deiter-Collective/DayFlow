import { describe, expect, it } from 'vitest';
import { validateSourceUrl } from './url-guard.js';

describe('url-guard validateSourceUrl (SSRF scheme allowlist, T-02-18)', () => {
  it('accepts an https:// URL and returns the parsed URL', () => {
    const result = validateSourceUrl('https://www.nasa.gov/feed/');
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.url.protocol).toBe('https:');
      expect(result.url.hostname).toBe('www.nasa.gov');
    }
  });

  it('rejects http:// (cleartext) with a plain-language reason', () => {
    const result = validateSourceUrl('http://example.com/feed');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/https:\/\//);
    }
  });

  it('rejects file:// with a reason', () => {
    const result = validateSourceUrl('file:///etc/passwd');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason.length).toBeGreaterThan(0);
    }
  });

  it('rejects data: URLs', () => {
    const result = validateSourceUrl('data:text/plain;base64,aGVsbG8=');
    expect(result.ok).toBe(false);
  });

  it('rejects ftp:// URLs', () => {
    const result = validateSourceUrl('ftp://ftp.example.com/pub/file');
    expect(result.ok).toBe(false);
  });

  it('rejects malformed / non-absolute garbage with a plain reason', () => {
    for (const garbage of ['not a url', '://///', 'javascript:alert(1)', '']) {
      const result = validateSourceUrl(garbage);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(typeof result.reason).toBe('string');
        expect(result.reason.length).toBeGreaterThan(0);
      }
    }
  });
});

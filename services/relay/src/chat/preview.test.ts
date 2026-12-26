import { describe, expect, it } from 'vitest';
import { allowedUrl, fetchPreview, isPublicAddress, readPreview, refuseOwn } from './preview.js';

describe('link previews stay out of this machine and its network', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.5',
    '172.18.0.2',
    '192.168.1.72',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fc00::1',
    'fe80::1',
    '::ffff:127.0.0.1',
    '64:ff9b::7f00:1',
    '2002:7f00:1::',
  ])('refuses %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it('allows public addresses', () => {
    expect(isPublicAddress('93.184.216.34')).toBe(true);
    expect(isPublicAddress('2606:4700::1111')).toBe(true);
  });

  it('refuses the public address of its own site', async () => {
    expect(isPublicAddress('93.184.216.99')).toBe(true);
    await refuseOwn('93.184.216.99');
    expect(isPublicAddress('93.184.216.99')).toBe(false);
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/',
    'http://127.0.0.1/',
    'http://[::1]/',
    'http://2130706433/',
    'http://example.com:8787/',
    'http://user:pass@example.com/',
    'not a url',
  ])('refuses the address %s', (url) => {
    expect(allowedUrl(url)).toBeNull();
  });

  it('refuses a name that leads to this machine', async () => {
    await expect(fetchPreview('http://localhost/')).rejects.toThrow('Not a public address');
  });

  it('reads title and summary', () => {
    const html = `<title>Plain</title><meta content="A &amp; B" property="og:title">
      <meta name="description" content='About   it'>`;
    expect(readPreview(new URL('https://example.com/a'), html)).toEqual({
      url: 'https://example.com/a',
      domain: 'example.com',
      title: 'A & B',
      description: 'About it',
    });
  });
});

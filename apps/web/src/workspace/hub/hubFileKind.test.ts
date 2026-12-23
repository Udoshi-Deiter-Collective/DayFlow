import { describe, expect, it } from 'vitest';
import { hubFileKind } from './hubFileKind';

const kind = (name: string, mimeType = 'application/octet-stream') =>
  hubFileKind({ name, mimeType });

describe('hubFileKind', () => {
  it.each([
    ['application/vnd.google-apps.folder', 'folder'],
    ['application/vnd.google-apps.document', 'document'],
    ['application/vnd.google-apps.spreadsheet', 'spreadsheet'],
    ['application/vnd.google-apps.presentation', 'presentation'],
    ['application/vnd.google-apps.form', 'form'],
    ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'document'],
    ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'spreadsheet'],
    ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'presentation'],
    ['application/pdf', 'pdf'],
    ['image/png', 'image'],
    ['VIDEO/MP4', 'video'],
    ['text/html; charset=utf-8', 'code'],
  ])('reads %s as %s without an extension', (mime, expected) => {
    expect(kind('Untitled', mime)).toBe(expected);
  });

  it('falls back to the extension when the provider gives no useful type', () => {
    expect(kind('Budget.XLSX')).toBe('spreadsheet');
    expect(kind('archive.tar.gz')).toBe('archive');
    expect(kind('model.py', 'text/plain')).toBe('code');
  });

  it('trusts a specific type over a misleading name', () => {
    expect(kind('scan.docx', 'application/pdf')).toBe('pdf');
  });

  it('uses a plain file for anything unknown', () => {
    expect(kind('LICENSE')).toBe('file');
    expect(kind('.zip')).toBe('file');
    expect(kind('ends-with-dot.')).toBe('file');
    expect(kind('', '')).toBe('file');
    expect(kind('NOTES', 'text/plain')).toBe('document');
  });
});

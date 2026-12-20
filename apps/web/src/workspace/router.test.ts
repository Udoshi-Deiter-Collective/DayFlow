import { describe, expect, it } from 'vitest';
import { buildWorkspacePath, parseWorkspaceRoute } from './router';

describe('workspace router', () => {
  it('parses /next subpaths accurately', () => {
    expect(parseWorkspaceRoute('/next', '')).toBe('overview');
    expect(parseWorkspaceRoute('/next/', '')).toBe('overview');
    expect(parseWorkspaceRoute('/next/overview', '')).toBe('overview');
    expect(parseWorkspaceRoute('/next/orbit', '')).toBe('orbit');
    expect(parseWorkspaceRoute('/next/watches', '')).toBe('watches');
    expect(parseWorkspaceRoute('/next/saved', '')).toBe('saved');
    expect(parseWorkspaceRoute('/next/login', '')).toBe('login');
    expect(parseWorkspaceRoute('/next/request-account', '')).toBe('request-account');
  });

  it('honors legacy Alpha hash routes even with query parameters', () => {
    expect(parseWorkspaceRoute('/next', '#orbit')).toBe('orbit');
    expect(parseWorkspaceRoute('/next/overview', '#login?entry=home')).toBe('login');
    expect(parseWorkspaceRoute('/alpha/index.html', '#request-account')).toBe('request-account');
  });

  it('falls back to overview for unknown segments', () => {
    expect(parseWorkspaceRoute('/next/unknown-view', '')).toBe('overview');
    expect(parseWorkspaceRoute('/next', '#does-not-exist')).toBe('overview');
  });

  it('builds canonical paths under basePath', () => {
    expect(buildWorkspacePath('overview')).toBe('/next/overview');
    expect(buildWorkspacePath('orbit')).toBe('/next/orbit');
    expect(buildWorkspacePath('login', '/')).toBe('/login');
  });
});

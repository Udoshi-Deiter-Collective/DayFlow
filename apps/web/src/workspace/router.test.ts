import { describe, expect, it } from 'vitest';
import {
  buildWorkspacePath,
  detectWorkspaceBasePath,
  parseGoogleCallback,
  parseWorkspaceRoute,
} from './router';

describe('workspace router (Wave 8A strict canonical routing)', () => {
  it('parses canonical root and /next/* paths cleanly', () => {
    expect(parseWorkspaceRoute('/', '')).toBe('overview');
    expect(parseWorkspaceRoute('/overview', '')).toBe('overview');
    expect(parseWorkspaceRoute('/orbit', '')).toBe('orbit');
    expect(parseWorkspaceRoute('/watches', '')).toBe('watches');
    expect(parseWorkspaceRoute('/saved', '')).toBe('saved');
    expect(parseWorkspaceRoute('/login', '')).toBe('login');
    expect(parseWorkspaceRoute('/request-account', '')).toBe('request-account');
    expect(parseWorkspaceRoute('/next', '')).toBe('overview');
    expect(parseWorkspaceRoute('/next/orbit', '')).toBe('orbit');
    expect(parseWorkspaceRoute('/next/login', '')).toBe('login');
  });

  it('prevents hash precedence bugs on canonical paths and rejects unknown nested segments', () => {
    expect(parseWorkspaceRoute('/login', '#saved')).toBe('login');
    expect(parseWorkspaceRoute('/next/login', '#orbit')).toBe('login');
    expect(parseWorkspaceRoute('/orbit/typo', '')).toBe('overview');
    expect(parseWorkspaceRoute('/next/watches/extra', '')).toBe('overview');
  });

  it('honors legacy hash routes only on bare entry paths (/, /next)', () => {
    expect(parseWorkspaceRoute('/', '#login')).toBe('login');
    expect(parseWorkspaceRoute('/', '#request-account?token=abc')).toBe('request-account');
    expect(parseWorkspaceRoute('/next', '#saved')).toBe('saved');
    expect(parseWorkspaceRoute('/', '#welcome?oauth=ok')).toBe('overview');
  });

  it('builds root and /next paths adaptively and parses Google Workspace callbacks', () => {
    expect(detectWorkspaceBasePath('/overview')).toBe('');
    expect(detectWorkspaceBasePath('/next/orbit')).toBe('/next');
    expect(buildWorkspacePath('overview', '')).toBe('/overview');
    expect(buildWorkspacePath('orbit', '')).toBe('/orbit');
    expect(buildWorkspacePath('messages', '')).toBe('/messages');
    expect(buildWorkspacePath('login', '/next')).toBe('/next/login');

    expect(parseGoogleCallback('', '#glance?google=ok')).toEqual({ status: 'ok' });
    expect(parseGoogleCallback('?google=cancelled', '')).toEqual({ status: 'cancelled' });
    expect(parseGoogleCallback('', '#welcome?oauth=ok')).toBeNull();
  });
});

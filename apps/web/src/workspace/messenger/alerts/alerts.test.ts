import { describe, expect, it } from 'vitest';
import { supportOf } from './alerts';

const env = {
  userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
  touchPoints: 0,
  isStandalone: false,
  hasPush: true,
  permission: 'default' as const,
};

describe('supportOf', () => {
  it('sends iPhone and iPad to the Home Screen first', () => {
    const iphone = { ...env, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' };
    expect(supportOf({ ...iphone, hasPush: false })).toBe('needs_home_screen');
    expect(supportOf({ ...iphone, isStandalone: true })).toBe('ready');
    const ipad = { ...env, userAgent: 'Mozilla/5.0 (Macintosh)', touchPoints: 5 };
    expect(supportOf(ipad)).toBe('needs_home_screen');
  });

  it('says when the browser blocks or cannot', () => {
    expect(supportOf({ ...env, permission: 'denied' })).toBe('blocked');
    expect(supportOf({ ...env, hasPush: false })).toBe('unsupported');
    expect(supportOf(env)).toBe('ready');
  });
});

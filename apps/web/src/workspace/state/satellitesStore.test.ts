import { describe, expect, it } from 'vitest';
import { DEFAULT_SATELLITES, inferPlane, validateCustomSatellite } from './satellitesStore';

describe('satellitesStore', () => {
  it('validates HTTPS-only URLs and rejects embedded credentials or non-HTTPS schemes', () => {
    expect(validateCustomSatellite('GitHub', 'https://github.com/trending')).toEqual({
      name: 'GitHub',
      url: 'https://github.com/trending',
      plane: 'Work & tools',
    });
    expect(validateCustomSatellite('Bad', 'http://example.com')).toBeNull();
    expect(validateCustomSatellite('Creds', 'https://user:pass@example.com')).toBeNull();
    expect(validateCustomSatellite('Script', 'javascript:alert(1)')).toBeNull();
    expect(validateCustomSatellite('', 'https://example.com')).toBeNull();
  });

  it('assigns planes accurately and ships non-empty default satellites', () => {
    expect(inferPlane('https://www.youtube.com/')).toBe('Social & video');
    expect(inferPlane('https://www.chase.com/')).toBe('Banking & fintech');
    expect(inferPlane('https://substack.com/home')).toBe('Feeds');
    expect(DEFAULT_SATELLITES.length).toBeGreaterThanOrEqual(12);
  });
});

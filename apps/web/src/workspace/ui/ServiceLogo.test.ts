import { describe, expect, it } from 'vitest';
import { IMAP_PROVIDER_PRESETS } from '../hub/hubApi';
import { HUB_APP_SHORTCUTS } from '../hub/hubData';
import { EXTRA_SCENARIO_SERVICES } from '../scenarios/scenariosStore';
import { DEFAULT_SATELLITES } from '../state/satellitesStore';
import { resolveServiceLogoId } from './ServiceLogo';

describe('resolveServiceLogoId', () => {
  it('maps every Workspace App Dock shortcut to a dedicated official logo', () => {
    for (const app of HUB_APP_SHORTCUTS) {
      const resolved = resolveServiceLogoId({ id: app.id, name: app.name, url: app.url });
      expect(resolved, `Expected official logo for shortcut ${app.id}`).not.toBe('portal');
    }
  });

  it('maps every Connection dialog provider and IMAP preset to a logo', () => {
    const sections = [
      'google',
      'microsoft',
      'imap',
      'ics',
      'canvas',
      'slack',
      'github',
      'dropbox',
      'spotify',
    ];
    for (const section of sections) {
      expect(resolveServiceLogoId({ id: section })).not.toBe('portal');
    }
    for (const preset of IMAP_PROVIDER_PRESETS) {
      expect(resolveServiceLogoId({ id: preset.id, name: preset.name })).not.toBe('portal');
    }
  });

  it('maps every Scenario orbiting portal preset and extra service to an official logo', () => {
    for (const sat of DEFAULT_SATELLITES) {
      const resolved = resolveServiceLogoId({
        id: `preset:${sat.name}`,
        name: sat.name,
        url: sat.url,
      });
      expect(resolved, `Expected official logo for satellite ${sat.name}`).not.toBe('portal');
    }
    for (const svc of EXTRA_SCENARIO_SERVICES) {
      const resolved = resolveServiceLogoId({ id: svc.id, name: svc.name, url: svc.url });
      expect(resolved, `Expected official logo for scenario service ${svc.id}`).not.toBe('portal');
    }
  });

  it('detects known services from custom portal URLs and falls back to portal for unknown hosts', () => {
    expect(resolveServiceLogoId({ name: 'Eng Jira', url: 'https://acme.atlassian.net/jira' })).toBe(
      'jira',
    );
    expect(
      resolveServiceLogoId({ name: 'Campus Canvas', url: 'https://canvas.university.edu/' }),
    ).toBe('canvas');
    expect(
      resolveServiceLogoId({ name: 'Company Wiki', url: 'https://wiki.internal.example/' }),
    ).toBe('portal');
  });
});

import { describe, expect, it } from 'vitest';
import {
  CERTIFICATION_ITEMS,
  certifyConnector,
  MANIFEST_CHECKABLE_ITEMS,
} from './certification.js';
import type { ConnectorManifest } from './types.js';

const VALID: ConnectorManifest = {
  connector: 'test',
  connectorVersion: '1',
  streams: ['test.stream'],
  cadenceSeconds: 3600,
  rateBudget: { perDay: 1000 },
  conditionalRequests: true,
  retentionClass: 'low-cadence',
  upstreamIdStrategy: 'content-hash',
  license: 'MIT',
  attribution: null,
  ttlSeconds: null,
  defaultEndpoints: ['https://example.test/feed'],
};

describe('certification checklist — the 16 DATA_SOURCES.md items', () => {
  it('encodes the full checklist (16 items)', () => {
    expect(CERTIFICATION_ITEMS).toHaveLength(16);
  });

  it('exposes the manifest-checkable subset', () => {
    expect(MANIFEST_CHECKABLE_ITEMS.length).toBeGreaterThanOrEqual(5);
    for (const item of MANIFEST_CHECKABLE_ITEMS) {
      expect(typeof item).toBe('string');
    }
  });
});

describe('certifyConnector', () => {
  it('passes a complete manifest with no failures', () => {
    expect(certifyConnector(VALID).failed).toEqual([]);
    expect(certifyConnector(VALID).passed.length).toBe(MANIFEST_CHECKABLE_ITEMS.length);
  });

  it('fails when the license is blank', () => {
    const result = certifyConnector({ ...VALID, license: '  ' });
    expect(result.failed).toContain(
      'Licensing, attribution, and ToS reviewed and recorded in DATA_SOURCES.md',
    );
  });

  it('fails when cadence is not declared (zero)', () => {
    const result = certifyConnector({ ...VALID, cadenceSeconds: 0 });
    expect(result.failed).toContain(
      'Cadence declared so the host scheduler stays within the rate budget',
    );
  });

  it('passes a zero-network source with an empty rate budget (no budget to declare)', () => {
    const local: ConnectorManifest = {
      ...VALID,
      rateBudget: {},
      conditionalRequests: false,
      defaultEndpoints: [],
    };
    expect(certifyConnector(local).failed).toEqual([]);
  });

  it('fails a networked source that declares no rate budget', () => {
    const result = certifyConnector({ ...VALID, rateBudget: {} });
    expect(result.failed).toContain(
      'Rate budget declared; backoff, jitter, and circuit breaker implemented',
    );
  });
});

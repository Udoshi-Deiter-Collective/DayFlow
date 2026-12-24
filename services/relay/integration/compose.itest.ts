import { describe, expect, it } from 'vitest';
import { type Json, object, shippedConfig } from './support.js';

/** The only two values the file asks for. */
const PASSWORDS = { POSTGRES_PASSWORD: 'a', POSTGRES_APP_PASSWORD: 'b' };

const service = (config: Json, name: string): Json => object(object(config['services'])[name]);
const networksOf = (config: Json, name: string): readonly string[] =>
  Object.keys(object(service(config, name)['networks'])).sort();

describe('the shipped Compose file', () => {
  it('needs no messenger setting, and starts nothing of the messenger by default', async () => {
    const config = await shippedConfig(PASSWORDS);
    expect(Object.keys(object(config['services'])).sort()).toEqual(['postgres', 'redis', 'relay']);
  });

  it('tells its relay where Synapse is, whatever .env says for a relay on the host', async () => {
    const onHost = { DAYFLOW_MATRIX_INTERNAL_URL: 'http://127.0.0.1:8008' };
    for (const settings of [PASSWORDS, { ...PASSWORDS, ...onHost }]) {
      const relay = service(await shippedConfig(settings), 'relay');
      expect(object(relay['environment'])['DAYFLOW_MATRIX_INTERNAL_URL']).toBe(
        'http://synapse:8008',
      );
    }
  });

  it('keeps Synapse off the network of the databases', async () => {
    const config = await shippedConfig(PASSWORDS, 'messenger');
    expect(networksOf(config, 'synapse')).toEqual(['messenger']);
    expect(networksOf(config, 'synapse-postgres')).toEqual(['messenger']);
    expect(networksOf(config, 'relay')).toEqual(['internal', 'messenger']);
    expect(networksOf(config, 'postgres')).toEqual(['internal']);
    expect(networksOf(config, 'redis')).toEqual(['internal']);
  });
});

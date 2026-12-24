import { describe, expect, it } from 'vitest';
import { type Json, object, shippedConfig } from './support.js';

/** The only two values the file asks for. */
const PASSWORDS = { POSTGRES_PASSWORD: 'a', POSTGRES_APP_PASSWORD: 'b' };

const service = (config: Json, name: string): Json => object(object(config['services'])[name]);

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
});

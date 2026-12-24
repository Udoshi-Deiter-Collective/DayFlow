import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../db/migrations', import.meta.url));
const SQL = readFileSync(`${DIR}/007_messenger.sql`, 'utf8');
const TABLES = ['matrix_identities', 'matrix_devices', 'matrix_revocations'];
const RELAY_FUNCTIONS = [
  'messenger_enqueue_revocation',
  'messenger_claim_revocations',
  'messenger_complete_revocation',
  'messenger_reschedule_revocation',
  'messenger_end_expired',
];
const TRIGGER_FUNCTIONS = [
  'messenger_on_mapping_deleted',
  'messenger_on_device_revoked',
  'messenger_on_refresh_revoked',
  'messenger_on_account_closed',
];

const functions = SQL.split('CREATE OR REPLACE FUNCTION ')
  .slice(1)
  .map((text) => ({ name: text.slice(0, text.indexOf('(')), text: text.split('$$;')[0] ?? '' }));
const tableText = (table: string): string =>
  SQL.split(`CREATE TABLE IF NOT EXISTS ${table} (`)[1]?.split('\n);')[0] ?? '';

describe('007_messenger.sql', () => {
  it('is the only migration numbered 007', () => {
    expect(readdirSync(DIR).filter((f) => f.startsWith('007'))).toEqual(['007_messenger.sql']);
  });

  it('enables RLS on every table and forces it where an account is involved', () => {
    for (const table of TABLES) {
      expect(SQL).toContain(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY;`);
    }
    const forced = [...SQL.matchAll(/ALTER TABLE (\w+) FORCE ROW LEVEL SECURITY;/g)];
    expect(forced.map((m) => m[1])).toEqual(['matrix_identities', 'matrix_devices']);
    expect(SQL.match(/USING \(account_id = current_setting/g)).toHaveLength(2);
    expect(SQL.match(/WITH CHECK \(account_id = current_setting/g)).toHaveLength(2);
  });

  it('pins the search path of every function and keeps PUBLIC out', () => {
    expect(functions.map((f) => f.name)).toEqual([...RELAY_FUNCTIONS, ...TRIGGER_FUNCTIONS]);
    for (const { name, text } of functions) {
      expect(text).toMatch(/^SECURITY DEFINER$/m);
      expect(text).toMatch(/^SET search_path = public, pg_temp$/m);
      expect(SQL).toMatch(new RegExp(`REVOKE ALL ON FUNCTION ${name}\\([^)]*\\) FROM PUBLIC;`));
    }
  });

  it('lets the relay role run the queue functions only, and not touch the queue itself', () => {
    const granted = [...SQL.matchAll(/GRANT EXECUTE ON FUNCTION (\w+)/g)].map((m) => m[1]);
    expect(granted).toEqual(RELAY_FUNCTIONS);
    const tableGrants = [...SQL.matchAll(/GRANT (?!EXECUTE)([^;]*);/g)].map((m) => m[1]);
    expect(tableGrants).toEqual([
      'SELECT, INSERT, DELETE ON matrix_identities, matrix_devices TO dayflow_app',
    ]);
  });

  it('keeps no trace of the account in the revocation queue', () => {
    const text = tableText('matrix_revocations');
    expect(text).toContain('matrix_device_id');
    expect(text).not.toMatch(/account|REFERENCES/i);
  });
});

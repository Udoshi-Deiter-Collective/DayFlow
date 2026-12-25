import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { cryptoDatabases, deleteDatabases, promised, RECORDS_DATABASE } from './databases.js';
import { anyStoreLeft } from './left-stores.js';

const create = async (name: string): Promise<void> => {
  (await promised(indexedDB.open(name))).close();
};

it('finds an encryption store of anybody, and nothing else', async () => {
  await create(RECORDS_DATABASE);
  await create('something-else::matrix-sdk-crypto');
  expect(await anyStoreLeft()).toBe(false);

  const names = cryptoDatabases('dayflow-messenger-0123456789abcdef');
  await Promise.all(names.map(create));
  expect(await anyStoreLeft()).toBe(true);
  await deleteDatabases(names);
  expect(await anyStoreLeft()).toBe(false);
});

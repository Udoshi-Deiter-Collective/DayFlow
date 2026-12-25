import { cryptoDatabases, existingDatabases } from './databases.js';

const [ENDING = ''] = cryptoDatabases('');
const PREFIX = 'dayflow-messenger-';

/**
 * Whether an encryption store of anybody is left in this browser. For a time when nobody is signed
 * in, so that there is no account to ask about. Rejects if the browser does not say.
 */
export const anyStoreLeft = async (): Promise<boolean> =>
  [...(await existingDatabases())].some((name) => name.startsWith(PREFIX) && name.endsWith(ENDING));

/** Loads quick add when a command is first typed: its date parser is large and rarely needed here. */

import type { parseQuickAdd } from '../../tasks/quickAdd';

type Parse = typeof parseQuickAdd;

let loaded: Parse | null = null;

export const loadQuickAdd = async (): Promise<Parse> => {
  loaded ??= (await import('../../tasks/quickAdd')).parseQuickAdd;
  return loaded;
};

/** Null until it has loaded. */
export const quickAddIfLoaded = (): Parse | null => loaded;

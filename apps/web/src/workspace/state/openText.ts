/**
 * Lets code outside the Notebook save text that is still being typed, without loading the editor's
 * libraries. Until the Notebook has been opened there is nothing to save.
 */

let flush: () => Promise<void> = async () => {};

export const setOpenTextFlush = (fn: () => Promise<void>): void => {
  flush = fn;
};

/** Rejects when some of this tab's text could not be stored. */
export const flushOpenText = (): Promise<void> => flush();

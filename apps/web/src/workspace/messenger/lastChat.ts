/**
 * The chat that was open when the window was minimized, so that it opens there again. Only in memory,
 * and only for the same person.
 */
let last: { readonly scope: string; readonly roomId: string | null } | null = null;

export const lastChat = {
  get: (scope: string): string | null => (last?.scope === scope ? last.roomId : null),
  set: (scope: string, roomId: string | null): void => {
    last = { scope, roomId };
  },
};

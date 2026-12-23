/** Pure rules for the editor's `/` and `[[` menus. */

export interface Choice {
  readonly id: string;
  readonly label: string;
  /** Other words that find it. */
  readonly keywords?: string;
}

const words = (text: string): readonly string[] =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '');

/** Items whose words start with every word typed, an exact label first, then labels that start so. */
export const matchChoices = <T extends Choice>(
  items: readonly T[],
  query: string,
): readonly T[] => {
  const typed = words(query);
  if (typed.length === 0) return query.trim() === '' ? items : [];
  const lead = query.trim().toLowerCase();
  const found = items.filter((item) => {
    const own = words(`${item.label} ${item.keywords ?? ''}`);
    return typed.every((t) => own.some((w) => w.startsWith(t)));
  });
  const score = ({ label }: T): number => {
    const text = label.trim().toLowerCase();
    return text === lead ? 0 : text.startsWith(lead) ? 1 : 2;
  };
  return [...found].sort((a, b) => score(a) - score(b));
};

/** The next highlighted item; the ends wrap. */
export const step = (index: number, delta: 1 | -1, count: number): number =>
  count === 0 ? 0 : (index + delta + count) % count;

/** A command longer than this is ordinary writing. */
const MAX_QUERY = 200;

/**
 * The command being typed at the end of `line`, the text before the cursor. `char` counts at the
 * start or right after one of `after` (null for anywhere), and never when a space follows it.
 */
export const findTrigger = (
  line: string,
  char: string,
  after: readonly string[] | null,
): { readonly index: number; readonly query: string } | null => {
  for (let i = line.lastIndexOf(char); i >= 0; i = i === 0 ? -1 : line.lastIndexOf(char, i - 1)) {
    const query = line.slice(i + char.length);
    if (query.length > MAX_QUERY) return null;
    const allowed = i === 0 || after === null || after.includes(line.charAt(i - 1));
    if (allowed && !/^\s/.test(query)) return { index: i, query };
  }
  return null;
};

/** `task Call the lab` is the command `task` with the text `Call the lab`. */
export const commandText = (query: string, command: string): string | null =>
  query.toLowerCase().startsWith(`${command} `) ? query.slice(command.length + 1).trim() : null;

export interface MenuPlace {
  readonly left: number;
  readonly top: number;
}

const GAP = 4;
const EDGE = 8;

/** Below the cursor, or above it when there is no room, and always inside the window. */
export const placeMenu = (
  cursor: { readonly left: number; readonly top: number; readonly bottom: number },
  menu: { readonly width: number; readonly height: number },
  view: { readonly width: number; readonly height: number },
): MenuPlace => {
  const below = cursor.bottom + GAP;
  const top = below + menu.height > view.height - EDGE ? cursor.top - GAP - menu.height : below;
  const left = Math.min(cursor.left, view.width - EDGE - menu.width);
  return { left: Math.max(EDGE, left), top: Math.max(EDGE, top) };
};

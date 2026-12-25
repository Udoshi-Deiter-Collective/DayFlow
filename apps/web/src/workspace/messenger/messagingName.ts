/**
 * The rules for a name, as in the relay (`readMessagingName`), which has the last word. Both are
 * tested against the same examples.
 */
export type NameProblem = 'empty' | 'long' | 'at' | 'characters';

export const MAX_NAME_LENGTH = 40;
/** Line breaks, control and text-direction characters, and halves of a character. */
const FORBIDDEN = /[\p{Cc}\p{Zl}\p{Zp}\p{Cs}\p{Bidi_Control}]/u;
/** What leaves no mark on the screen. */
const INVISIBLE = /[\s\p{M}\p{Default_Ignorable_Code_Point}\u2800]/gu;

export function problemWithName(raw: string): NameProblem | null {
  const name = raw.normalize('NFKC').trim();
  if (name === '') return 'empty';
  if ([...name].length > MAX_NAME_LENGTH) return 'long';
  if (name.includes('@')) return 'at';
  return FORBIDDEN.test(name) || name.replace(INVISIBLE, '') === '' ? 'characters' : null;
}

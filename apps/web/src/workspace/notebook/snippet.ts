export interface SnippetPart {
  readonly text: string;
  readonly match: boolean;
}

/** Search marks each match with U+0001 … U+0002. Returned as parts, so it is never read as HTML. */
export const snippetParts = (snippet: string): readonly SnippetPart[] =>
  snippet
    .split('\u0001')
    .flatMap((piece, i): readonly SnippetPart[] => {
      const end = i === 0 ? -1 : piece.indexOf('\u0002');
      return [
        { text: piece.slice(0, Math.max(0, end)), match: true },
        { text: piece.slice(end + 1), match: false },
      ];
    })
    .filter((part) => part.text !== '');

import type { WorkspaceStory } from '../state/boardStore';

/** Markdown for the saved digest (`digest:export`). Pure; the clock is passed in. */
export const savedDigestMarkdown = (
  bookmarks: readonly WorkspaceStory[],
  exportedAt: Date,
): string =>
  [
    '# DayFlow Saved Digest',
    `Exported: ${exportedAt.toISOString()}`,
    '',
    ...bookmarks.map(
      (b) =>
        `- **${b.headline}** (${b.source} · ${b.kind})${b.url ? ` — ${b.url}` : ''}\n  ${b.dek}`,
    ),
  ].join('\n');

/** Download the saved digest as Markdown. Returns false (and downloads nothing) when empty. */
export const exportSavedDigest = (bookmarks: readonly WorkspaceStory[]): boolean => {
  if (bookmarks.length === 0) return false;
  const blob = new Blob([savedDigestMarkdown(bookmarks, new Date())], {
    type: 'text/markdown;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'dayflow-saved-digest.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
};

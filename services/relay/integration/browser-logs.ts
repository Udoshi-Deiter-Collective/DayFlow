/** What the pages of the running file wrote, for `keep-logs.ts`. */
const pages = new Map<string, readonly string[]>();

export function recordLine(name: string, line: string): void {
  pages.set(name, [...(pages.get(name) ?? []), line]);
}
export const consoleTexts = (): readonly (readonly [string, string])[] =>
  [...pages].map(([name, lines]) => [name, lines.join('\n')]);

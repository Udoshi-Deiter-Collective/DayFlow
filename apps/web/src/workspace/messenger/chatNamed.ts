/** The one chat whose title is that name or begins with it. Null: none, or more than one. */
export function chatNamed(
  chats: readonly { readonly roomId: string; readonly title: string }[],
  name: string,
): string | null {
  const wanted = name.toLocaleLowerCase();
  const titled = chats.map((c) => ({ ...c, title: c.title.toLocaleLowerCase() }));
  const exact = titled.filter((c) => c.title === wanted);
  const found = exact.length > 0 ? exact : titled.filter((c) => c.title.startsWith(wanted));
  return found.length === 1 ? (found[0]?.roomId ?? null) : null;
}

const SCHEMES: ReadonlySet<string> = new Set(['http:', 'https:', 'mailto:']);

/** The address to link to, or null when the text is not a web or email address. */
export const toLinkUrl = (input: string): string | null => {
  const text = input.trim();
  if (text === '' || /\s/.test(text)) return null;
  const isEmail = /^[^@:/]+@[^@:/]+\.[^@:/]+$/.test(text);
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^:/]+:\d/.test(text);
  const candidate = isEmail ? `mailto:${text}` : hasScheme ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    return SCHEMES.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
};

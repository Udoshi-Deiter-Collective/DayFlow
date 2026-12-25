/** Reads one field of an answer whose shape is not known yet. Nothing else lives here, so every part can use it. */
export const field = (value: unknown, name: string): unknown =>
  typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)[name]
    : undefined;

export const codeOf = (body: unknown): unknown => field(field(body, 'error'), 'code');

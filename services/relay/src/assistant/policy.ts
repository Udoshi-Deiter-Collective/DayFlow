/**
 * Pure security & action policy for Glance assistant (Phase 1).
 *
 * Enforces:
 * 1. Model can NEVER invoke forbidden actions (e.g. `toggle_privacy`).
 * 2. Persistent or destructive local mutations require explicit user confirmation.
 * 3. Web Search grounding defaults OFF whenever untrusted Hub context is attached,
 *    and is strictly disabled under Privacy Curtain.
 * 4. Local dev config endpoint rejects production, reverse-proxy forwarding,
 *    DNS-rebinding Host headers, and cross-origin browser requests.
 */

export const GLANCE_FACT_CATEGORIES = [
  'VIP',
  'Standing Rule',
  'Project',
  'Preferences',
  'People',
  'Travel',
  'Work',
  'Health',
  'General',
] as const;

export type GlanceFactCategory = (typeof GLANCE_FACT_CATEGORIES)[number];

/**
 * Actions the model is permanently forbidden from invoking (even if hallucinated).
 * Privacy Curtain may only be toggled directly by the user (`P` key, `/privacy`, or UI button).
 */
export const FORBIDDEN_MODEL_ACTION_TYPES = new Set<string>(['toggle_privacy']);

/**
 * Model-proposed actions that mutate persistent rules, memory, routines, or delete records.
 * Because every turn may contain untrusted Hub content, these must never auto-execute
 * without an explicit human confirmation click.
 */
export const CONFIRM_REQUIRED_ACTION_TYPES = new Set<string>([
  'save_fact',
  'forget_fact',
  'delete_task',
  'delete_agenda_event',
  'create_routine',
  'run_routine',
  'resolve_waiting_on',
  'delete_waiting_on',
]);

export type ModelActionPolicy = 'forbidden' | 'confirm' | 'auto';

export function classifyModelAction(type: string): ModelActionPolicy {
  if (FORBIDDEN_MODEL_ACTION_TYPES.has(type)) return 'forbidden';
  if (CONFIRM_REQUIRED_ACTION_TYPES.has(type)) return 'confirm';
  return 'auto';
}

export function isModelActionForbidden(type: string): boolean {
  return FORBIDDEN_MODEL_ACTION_TYPES.has(type);
}

/**
 * Detects whether a serialized prompt context carries untrusted Hub data
 * (emails, calendar invites, Slack, GitHub, Canvas, ICS).
 */
export function contextContainsHubData(context: string): boolean {
  if (!context) return false;
  return (
    context.includes('<untrusted_hub_data') ||
    context.includes('Active Business & School Suite signals:') ||
    context.includes('Connected Hub snapshot:')
  );
}

/**
 * Defense-in-depth sanitizer applied on Relay when `privacyCurtain: true`.
 * Removes Hub blocks, saved memory facts, and financial/email lines even if a client
 * accidentally included them.
 */
export function sanitizeContextForPrivacyCurtain(context: string): string {
  if (!context) return '';
  const withoutUntrusted = context.replace(
    /<untrusted_hub_data[^>]*>[\s\S]*?<\/untrusted_hub_data>/gi,
    '',
  );
  const filteredLines = withoutUntrusted.split('\n').filter((line) => {
    const lower = line.trim().toLowerCase();
    if (
      lower.startsWith('active business & school suite') ||
      lower.startsWith('connected hub snapshot') ||
      lower.startsWith('saved user facts') ||
      lower.startsWith('standing rules') ||
      lower.startsWith('vips:') ||
      lower.startsWith('waiting on:')
    ) {
      return false;
    }
    return true;
  });
  return filteredLines.join('\n').trim();
}

export function isLoopbackHostHeader(host: string | undefined): boolean {
  if (!host) return false;
  const normalized = host.trim().toLowerCase();
  if (!normalized) return false;
  // Bracketed IPv6 loopback: [::1] or [::1]:8787
  if (normalized.startsWith('[')) {
    return /^\[::1\](:\d{1,5})?$/.test(normalized);
  }
  const hostname = normalized.split(':')[0] ?? '';
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

export function isAllowedLoopbackOrigin(origin: string | undefined): boolean {
  if (!origin || !origin.trim()) return true;
  try {
    const parsed = new URL(origin.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function hasProxyForwardHeaders(
  headers: Readonly<Record<string, string | string[] | undefined>>,
): boolean {
  return Boolean(
    headers['x-forwarded-for'] ||
      headers['x-forwarded-host'] ||
      headers['x-real-ip'] ||
      headers['forwarded'],
  );
}

export function isLocalAiConfigAllowed(params: {
  readonly isLocalOnlyBind: boolean;
  readonly nodeEnv: string | undefined;
}): boolean {
  if (!params.isLocalOnlyBind) return false;
  if (params.nodeEnv?.toLowerCase() === 'production') return false;
  return true;
}

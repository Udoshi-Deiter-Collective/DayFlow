/**
 * SSRF scheme guard for user-supplied feed / ICS URLs (SECURITY.md T-4, threat T-02-18).
 *
 * The browser's own same-origin policy is a PARTIAL structural mitigation — there is no server to
 * pivot from, so the classic SSRF "fetch an internal metadata endpoint" attack has no reachable
 * target from a `fetch()` in a Worker. But a user can still paste a hostile `file:` / `data:` /
 * `ftp:` URL, so every user-supplied URL is validated to an https-only scheme allowlist before it
 * ever reaches {@link ./transport.ts}.
 *
 * BOUNDARY (documented, not silently skipped): the full SSRF defence suite — DNS-rebinding
 * resistance, private-range (RFC 1918 / link-local / ULA) rejection, redirect re-validation against
 * a resolved IP — is the RELAY's job (M2), because only a server that resolves and dials the host
 * can enforce it. This browser milestone has no relay, so this guard is the scheme allowlist only;
 * the rest is explicitly out of scope for Phase 2 and will land with the relay.
 */

/** Result of validating a user-supplied source URL. */
export type UrlGuardResult =
  { readonly ok: true; readonly url: URL } | { readonly ok: false; readonly reason: string };

/**
 * Validate a user-supplied feed / ICS URL. Accepts ONLY `https:` URLs; rejects `http:` (cleartext),
 * `file:`, `data:`, `ftp:`, and anything that is not a parseable absolute URL. The reason string is
 * plain language the inspector (02-05) renders verbatim to the user — no stack traces, no scheme
 * jargon beyond the literal `https://`.
 */
export const validateSourceUrl = (raw: string): UrlGuardResult => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return {
      ok: false,
      reason: 'That does not look like a web address. Paste a full https:// link.',
    };
  }
  if (url.protocol !== 'https:') {
    return {
      ok: false,
      reason: 'Only https:// feed URLs are supported, for your security.',
    };
  }
  return { ok: true, url };
};

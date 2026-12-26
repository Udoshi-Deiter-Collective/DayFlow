# Security

## Reporting a vulnerability

**security@dayflow.my** — PGP key at `/.well-known/security.txt`. Please do not open a public issue.

We acknowledge within 2 working days, trade an assessment within 10, and operate a 90-day coordinated-disclosure standard (shorter if the issue is under active exploitation, longer by mutual agreement). A bug bounty opens at GA. We credit reporters unless asked not to.

---

## Threat model

DayFlow holds calendar, financial, health, location, and message-metadata signals for one person simultaneously. The design assumption is that this aggregation makes a single account a high-value target.

| # | Threat | Vector | Mitigation |
|---|---|---|---|
| T-1 | Mass credential theft | Relay DB exfiltration | Tokens encrypted per-user, master key in KMS/HSM. **A database compromise alone yields no working token.** |
| T-2 | Malicious widget exfiltrates data | Marketplace supply chain | Sandbox has **no network access at all**; signed content-addressed bundles; human review for sensitive scopes; revocation list |
| T-3 | Dependency compromise | npm / PyPI | Lockfiles, audit gates, Dependabot, provenance attestations, reproducible builds for verified publishers, no `postinstall` in runtime deps |
| T-4 | SSRF via user-supplied URL | Generic REST + webhook connectors | Full suite — see below |
| T-5 | Shoulder-surfing / screen capture | Ambient surfaces on shared screens | Privacy mode: value redaction, auto-trigger on lock, idle, screen-share, mirroring |
| T-6 | Device theft | Unlocked device | SQLCipher at rest; biometric gate (default on for Money and Health boards); remote device revocation |
| T-7 | Sync server compromise | Cloud breach | Zero-knowledge E2EE for tasks, pages and files — the server holds opaque blobs and has no key material. Board preferences are not covered yet. Design: `docs/superpowers/specs/2026-12-23-content-sync-e2ee-design.md` |
| T-8 | Account takeover | Credential stuffing, phishing | Passkeys primary, TOTP fallback, **no SMS 2FA** (SIM-swap is realistic against an account holding bank connections), breach-password rejection, enrollment confirmation on an existing device |
| T-9 | Coercive / intimate-partner misuse | Someone installs on another's device | No covert mode, persistent collection indicators, no remote viewing, unauthenticated "what is this collecting about me?" screen, [`SAFETY.md`](SAFETY.md) |
| T-10 | Telemetry inference attack | Aggregate de-anonymization | Opt-in, local differential privacy, k ≥ 50 floor, no raw values transmitted |
| T-11 | Malicious self-hosted relay | User pointed at a hostile relay | Relay URL explicit and pinned; non-default relay shows a persistent banner; **E2EE keys never leave the device regardless of relay** |
| T-12 | Prompt injection via signal content | Hostile text in an email subject or calendar title reaching the narration LLM | Model has no tools, no network, no write access; untrusted-data delimiting; schema + no-new-numbers output validation; CI red-team corpus |

---

## Messenger threat model

The relay decides who may contact whom; Synapse, with [`dayflow_policy`](../deploy/synapse/dayflow_policy/README.md), enforces it and stores ciphertext. Procedures: [`MESSENGER_RUNBOOKS.md`](MESSENGER_RUNBOOKS.md). No external review has been done yet.

| # | Threat | Mitigation | What remains |
|---|---|---|---|
| M-1 | The server or its operator reads messages | End-to-end encryption; no key reaches the server | The server sends the web code. Whoever controls it can send other code |
| M-2 | A modified client writes to strangers or gets round a block | Rules enforced in Synapse on every event, failing closed | A modified client can hide bytes inside fields it may set ([known limits](../deploy/synapse/README.md#known-limits)) |
| M-3 | A Synapse admin bypasses the rules | No admin user exists; erasure and retention use the policy secret on paths no proxy passes on | Whoever has the database or the host can make one |
| M-4 | The policy secret leaks | Paths are not exposed by the proxy | With access to Synapse's port it allows erasing any account and listing shared rooms |
| M-5 | A stolen Matrix token | Short lifetime, device removal, identity replacement needs the relay | It can delete the key backup until it expires |
| M-6 | A stolen admin session | Reports hold only what reporters attached; every opening, list and action is audited; no route returns messages | Any admin can read reports and release holds; no separate role (H-6) |
| M-7 | Database or backup theft | Reports are encrypted with the master key; messages are ciphertext | Metadata is readable. A backup with `.env` opens the reports |
| M-8 | A report carries hostile text | Shown as plain text, never as markup or links | The text itself may be distressing or illegal to hold |
| M-9 | Deleted data survives | Purge queues the erasure in the database, retried until Synapse confirms | Rooms already left, media rows, backups, other people's devices |
| M-10 | Children and strangers | Age bands, 13–15 and 16–17 limits, minors off by default, contacts only | Age is what people say |

---

## Relay security model

The relay holds live OAuth tokens for a user's bank, mail, and calendar. It is the most sensitive component in the system.

**Token custody.** Refresh tokens are encrypted with a per-user data key, itself wrapped by a KMS/HSM-held master key. Plaintext exists only in process memory for the duration of a call. The database never contains a usable token.

**Egress allowlist.** The relay may only make outbound requests to hosts on a per-connector allowlist. A connector cannot cause a request to an arbitrary host.

**SSRF defense** on every user-supplied URL:
- `https` scheme only
- DNS resolution with rejection of private, link-local, loopback, and CGNAT ranges
- **Re-validation after every redirect** (the step most implementations miss)
- Maximum 3 redirects; no cross-scheme redirect
- Resolution pinned to the validated address to defeat DNS rebinding

**Response capping.** 2 MB per response, 15 s timeout, decompression-ratio limit, strict content-type enforcement. An oversized response is truncated and reported, never buffered.

**Rate budgets** per user per connector in Redis, with exponential backoff, jitter, provider-aware 429 handling, and a circuit breaker that opens *before* a provider bans the integration.

**Webhook authenticity.** Valid provider signature verified in constant time, replay-protection nonce, timestamp within a 5-minute window. Providers without signing get a long random path segment *and* an HMAC query parameter — and the limitation is documented rather than glossed.

**No payload logging.** Request and response bodies are never logged. Logs carry connector, user hash, status, latency, and byte count. A canary-secret test asserts a known secret cannot reach any log sink.

**Tenant isolation.** Every query is scoped by user; Postgres row-level security sits behind application scoping as a second barrier. The application role has no DDL privileges.

---

## Hardening a shared or self-hosted instance

> **The in-app credential panel is disabled when the relay is bound beyond `127.0.0.1`.** A shared instance must never present a key-entry form to whoever can reach it. Use environment variables instead.

If you expose a relay beyond localhost:

1. **Put it behind a reverse proxy with TLS and authentication.** The relay does not authenticate anonymous callers for you.
2. Set `DAYFLOW_RELAY_BIND` explicitly and `DAYFLOW_TRUST_PROXY` to match your proxy hop count.
3. Supply all provider credentials via environment variables or your orchestrator's secret store — never the `.env` file on a multi-user host.
4. `.env`, when used, is created `0600` **before** secrets are written to it.
5. Restrict Postgres and Redis to the compose network; never publish their ports.
6. Keep `DAYFLOW_ALLOW_ORIGINS` to your own client origins.
7. Rotate the KMS master key on the schedule your policy requires; the relay supports online re-wrapping.

Full deployment guidance: [`SELF_HOSTING.md`](SELF_HOSTING.md).

---

## Application security practices

- Strict CSP with nonces, no `unsafe-inline`; HSTS with preload; `frame-ancestors 'none'`; COOP/COEP; Permissions-Policy denying everything unused
- 15-minute access tokens with device-bound rotating refresh tokens; reuse detection revokes the family and notifies
- Parameterized queries everywhere
- `gitleaks` in pre-commit and CI; SAST; dependency audit; SSRF and prompt-injection suites
- Signed releases — macOS notarized, Windows signed, Sigstore provenance on container images, checksums published
- **Session replay is disabled in error tracking.** Session replay over a board of financial and health data is unacceptable exposure regardless of masking configuration.
- Third-party penetration test before public beta and annually thereafter

## Build-time security gates

Four gates run as the `security` job in `.github/workflows/ci.yml` (and, except the secret scan,
locally via `pnpm check`). Each is a named failing gate — a finding fails the PR, it does not warn.

| Gate | Command | Threshold | PRD threat |
|---|---|---|---|
| Secret scan | `gitleaks detect --config .gitleaks.toml --redact --exit-code 1` | Any committed secret fails | §17.2 secret hygiene |
| No install scripts in runtime deps | `pnpm security:deps` (`scripts/check-no-postinstall.mjs`) | Any un-allowlisted `pre/install/postinstall/prepare` in the runtime closure, or a stale allowlist entry, fails | T-3 |
| Production dependency audit | `pnpm audit --audit-level high --prod` | Zero high/critical in shipped deps | T-3 |
| Workflow hygiene | `pnpm security:workflows` (`scripts/check-workflow-hygiene.mjs`) | A tag pin, a missing version comment, a missing timeout, `continue-on-error`, broad permissions, a bare `pnpm install`, or ci.yml↔ci-local drift all fail | self-protecting (guards the gates above) |

**gitleaks is installed from a checksum-verified pinned release**, not via `gitleaks/gitleaks-action`.
From v2 onward that action requires a `GITLEAKS_LICENSE` secret for organization-owned repositories,
and `Udoshi-Deiter-Collective/DayFlow` is org-owned. Using the CLI avoids that licence requirement and removes one
third-party action from the trusted set. The CI job downloads `gitleaks_8.30.1_linux_x64.tar.gz` and
`gitleaks_8.30.1_checksums.txt` from the `v8.30.1` release and verifies with
`sha256sum --check` **before** running — fetching a binary unverified inside the supply-chain-hygiene
job would be self-defeating. `--redact` is mandatory so a finding is never echoed into a readable log.

The dev-dependency advisory (`pnpm audit --audit-level high` across all deps) is the single
intentionally **non-blocking** step: it is posted to the job summary via an explicit shell `|| true`,
never `continue-on-error`, so the workflow-hygiene gate's textual assertion stays clean and the
exception is visible in the diff.

## Scope

In scope: the clients, the relay, the sync service, the AI service, the SDK sandbox, published container images, and the marketplace pipeline. Out of scope: third-party provider APIs, user-misconfigured self-hosted deployments, and social engineering of Udoshi Deiter Collective staff.

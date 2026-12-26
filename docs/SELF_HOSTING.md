# Self-hosting

**The Apache-2.0 relay is functionally complete.** Every connector, webhook, and sync capability works against it. The commercial tier sells *operation* — running it, backing it up, rotating the keys — not capability (ADR-0010).

You need a self-hosted relay only for connectors that cannot be fetched device-direct (Google, Plaid, Strava, Slack) or for sync across your own devices. **Keyless connectors need nothing.** A board of weather, calendars, feeds, transit, and Home Assistant works with no server at all.

---

## Docker Compose

```bash
git clone https://github.com/Udoshi-Deiter-Collective/DayFlow && cd dayflow
cp .env.example .env         # created 0600 BEFORE secrets are written
$EDITOR .env                 # at minimum: DAYFLOW_MASTER_KEY, POSTGRES_PASSWORD
docker compose up -d
docker compose ps            # verify health before pointing a client at it
```

Services: `relay` (Fastify, :8787) · `postgres` (17) · `redis` (7) · `ai` (optional, FastAPI). Point a client at it in **Settings → Advanced → Relay URL**.

> **`docker compose restart` does not reload `env_file`.** After changing `.env` you must `docker compose up -d` to pick up the new values.

## One-click (Pinokio)

For non-technical self-hosters: install the manifest in `deploy/pinokio/`. Same relay, same data location, GUI install, no terminal.

## Kubernetes

`deploy/helm/` — provided for completeness. Compose is the supported path; the chart is community-maintained.

---

## Configuration

Full reference in `.env.example`, one inline comment per variable. The ones that matter:

| Variable | Required | Note |
|---|:-:|---|
| `DAYFLOW_MASTER_KEY` | ● | Wraps every per-user data key. **Lose it and every stored token is unrecoverable.** Back it up separately from the database. |
| `POSTGRES_PASSWORD` | ● | |
| `DAYFLOW_RELAY_BIND` | | Default `127.0.0.1`. See the hardening note below before changing. |
| `DAYFLOW_TEST_ADMIN_EMAIL` | | Verified email reserved for the test administrator role. |
| `DAYFLOW_TEST_ADMIN_NAME` | | Initial display name for that account. Defaults to Ashok. |
| `DAYFLOW_EMAIL_AUTH_ENABLED` | | Set to `0` while public email delivery is unavailable. Defaults to `1`. |
| `DAYFLOW_PUBLIC_URL` | ● if webhooks | Providers post here; must be reachable and TLS-terminated |
| `DAYFLOW_ALLOW_ORIGINS` | ● | Your client origins only |
| `DAYFLOW_SYNC_QUOTA_MB` | | Encrypted sync space per account, in megabytes (default 500) |
| `DAYFLOW_TRUST_PROXY` | | Proxy hop count — set it to match your reverse proxy exactly |
| `DAYFLOW_AI_PROVIDER` | | `anthropic` \| `ollama` \| `none` |
| Sign-in providers | | `GOOGLE_*`, `MICROSOFT_*`, `APPLE_*`, `GITHUB_*` — see [Sign in with Google, Microsoft and Apple](#sign-in-with-google-microsoft-and-apple) |
| Per-connector keys | | `GOOGLE_CLIENT_ID/SECRET`, `PLAID_CLIENT_ID/SECRET`, `STRAVA_*`, … |

**Startup validation fails loudly.** The relay refuses to boot on a missing or malformed required secret and names the variable. Silent degradation on missing config is the bug class that produces mystery outages.

### Individual accounts

The first verified email sign-in creates an account. Each account can change its display name, select interests, add watches, pin satellites, choose a city and units, and customize its alerts, tuning and appearance. Board data and browser-only choices are stored separately per account on the device. Account identity and the settings submitted through setup sync through the relay.

Set `DAYFLOW_TEST_ADMIN_EMAIL` before the administrator first signs in. The relay assigns the role after email verification. The role identifies the test administrator in Account & Devices. Account data and preferences remain scoped to the signed-in account.

For public sign-up, set `SMTP_URL` and `SMTP_FROM` to a transactional mail service and its verified sender. Use Mailpit for local tests. After configuring the public sender and enabling `DAYFLOW_EMAIL_AUTH_ENABLED=1`, verify that the sign-in code arrives in an external inbox.

### Sign in with Google, Microsoft and Apple

Each provider button appears on the login page only when its credentials are set. `GET /v1/auth/providers` reports what is enabled, so the UI never shows a dead button. Register every redirect URI as `${DAYFLOW_PUBLIC_URL}/v1/auth/oauth/<provider>/callback` over HTTPS. After changing `.env`, recreate the relay with `docker compose up -d`. A `restart` does not reload `.env`.

| Provider | Set | Register at | Notes |
|---|---|---|---|
| Google | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs & Services → Credentials → OAuth client (Web) | Scopes `openid email profile`. The OAuth consent screen must be published for public users. |
| Microsoft | `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, optional `MICROSOFT_TENANT` | Entra admin center → App registrations → Web platform | Set supported account types to "any org directory + personal accounts" for `common`. Add the optional ID-token claim `xms_edov` so work and school accounts can sign in. Without it, only personal accounts can create or link accounts. |
| Apple | `APPLE_CLIENT_ID` (Services ID), `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` (.p8) | Apple Developer → Certificates, IDs & Profiles | Needs a paid developer account. The return URL must be HTTPS on a registered domain because Apple rejects localhost. The callback is a cross-site `form_post`, so the relay must be served over HTTPS. |

A provider email links to an existing DayFlow account only when both the provider and DayFlow have verified the address. This prevents account pre-hijacking.

### Connect Dropbox

Dropbox adds recent files to the Hub. It is not a sign-in provider.

1. At [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps), create an app with **Scoped access** and **Full Dropbox**. An app-folder app would see only its own folder.
2. Under **Permissions**, tick `account_info.read` and `files.metadata.read`, then submit. These cover names and dates, not file contents.
3. Under **Settings**, add the redirect URI `${DAYFLOW_PUBLIC_URL}/v1/integrations/dropbox/callback`.
4. Enter the App key and App secret in **Admin → Integrations**, which takes effect at once, or set `DROPBOX_CLIENT_ID` and `DROPBOX_CLIENT_SECRET` and recreate the relay.

A new Dropbox app links only to its owner's account until you choose **Enable additional users**. Once 50 users have linked, you have two weeks to apply for production before Dropbox stops new links.

---

## Hardening a shared instance

> **The in-app credential-entry panel is disabled whenever the relay is bound beyond `127.0.0.1`.** A shared instance must never present a key-entry form to whoever can reach it. Supply credentials via environment variables instead.

If you expose the relay beyond localhost:

1. **Put it behind a reverse proxy with TLS and authentication.** The relay does not authenticate anonymous callers for you.
2. Set `DAYFLOW_TRUST_PROXY` to your actual hop count — getting this wrong breaks rate limiting by making every request look like it came from the proxy.
3. Never publish the Postgres or Redis ports; keep them on the compose network.
4. Keep `DAYFLOW_ALLOW_ORIGINS` tight.
5. Use your orchestrator's secret store rather than a `.env` file on a multi-user host.
6. Keep `DAYFLOW_MASTER_KEY` secret. There is no tool yet to change it: data encrypted under the old key would be unreadable.

Full model: [`SECURITY.md`](SECURITY.md).

---

## Backup & restore

Two things need backing up, and **they must be backed up separately**:

| | What | Why separately |
|---|---|---|
| 1 | `DAYFLOW_MASTER_KEY` | A backup containing both the key and the database it protects is a backup of plaintext tokens |
| 2 | The Postgres volume | |

```bash
# Backup
docker compose exec -T postgres pg_dump -U dayflow dayflow | gzip > wh-$(date +%F).sql.gz

# Restore
gunzip -c df-2027-06-01.sql.gz | docker compose exec -T postgres psql -U dayflow dayflow
```

**Your signals are not in this backup** — they live on your devices. The relay holds credentials, connector registry, and a 72-hour delivery buffer. Losing the relay database means reconnecting your accounts; it does not mean losing your history.

## Messenger

Optional and off by default. Setup: [`deploy/synapse/TRIAL.md`](../deploy/synapse/TRIAL.md). Operation, backup of its two databases and files, restore and the kill switch: [`MESSENGER_RUNBOOKS.md`](MESSENGER_RUNBOOKS.md).

| Variable | Default | |
|---|---|---|
| `DAYFLOW_MESSENGER_MESSAGE_DAYS` | 365 | How long Synapse keeps messages |
| `DAYFLOW_MESSENGER_FILE_DAYS` | 90 | Files, counted from the last download. The app never opens one sent over 90 days ago |
| `DAYFLOW_MESSENGER_REPORT_DAYS` | 180 | Closed reports; 180 or more |

## Upgrading

```bash
git pull && docker compose pull && docker compose up -d
```

Migrations are **forward-only, versioned, idempotent**, and take a pre-migration backup. A failed migration rolls back to that backup and reports rather than leaving a half-migrated store. Read the release notes before a major version — breaking changes are listed there and nowhere else.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Relay won't start, names a variable | Missing required secret — by design, see above |
| Client shows "relay unreachable" | `DAYFLOW_ALLOW_ORIGINS`, or TLS not terminated |
| Webhooks never arrive | `DAYFLOW_PUBLIC_URL` wrong, or the path unreachable from the internet |
| Connector stuck `stalled` | Check `GET /v1/health` for its per-connector status; usually an expired token or a tripped circuit breaker |
| Rate limiting behaves oddly | `DAYFLOW_TRUST_PROXY` doesn't match the real hop count |
| Credential panel missing | **Expected** on a non-localhost bind |
| `.env` changes ignored | `docker compose up -d`, not `restart` |

Minimum viable host: **1 vCPU, 1 GB RAM, 10 GB disk** for a single user. An R5-class Raspberry Pi 5 is a supported target.

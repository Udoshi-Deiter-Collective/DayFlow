# Self-hosting

**The Apache-2.0 relay is functionally complete.** Every connector, webhook, and sync capability works against it. The commercial tier sells *operation* — running it, backing it up, rotating the keys — not capability (ADR-0010).

You need a self-hosted relay only for connectors that cannot be fetched device-direct (Google, Plaid, Strava, Slack) or for sync across your own devices. **Keyless connectors need nothing.** A board of weather, calendars, feeds, transit, and Home Assistant works with no server at all.

---

## Docker Compose

```bash
git clone https://github.com/acumenus/widgethub && cd widgethub
cp .env.example .env         # created 0600 BEFORE secrets are written
$EDITOR .env                 # at minimum: WIDGETHUB_MASTER_KEY, POSTGRES_PASSWORD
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
| `WIDGETHUB_MASTER_KEY` | ● | Wraps every per-user data key. **Lose it and every stored token is unrecoverable.** Back it up separately from the database. |
| `POSTGRES_PASSWORD` | ● | |
| `WIDGETHUB_RELAY_BIND` | | Default `127.0.0.1`. See the hardening note below before changing. |
| `WIDGETHUB_PUBLIC_URL` | ● if webhooks | Providers post here; must be reachable and TLS-terminated |
| `WIDGETHUB_ALLOW_ORIGINS` | ● | Your client origins only |
| `WIDGETHUB_TRUST_PROXY` | | Proxy hop count — set it to match your reverse proxy exactly |
| `WIDGETHUB_AI_PROVIDER` | | `anthropic` \| `ollama` \| `none` |
| Per-connector keys | | `GOOGLE_CLIENT_ID/SECRET`, `PLAID_CLIENT_ID/SECRET`, `STRAVA_*`, … |

**Startup validation fails loudly.** The relay refuses to boot on a missing or malformed required secret and names the variable. Silent degradation on missing config is the bug class that produces mystery outages.

---

## Hardening a shared instance

> **The in-app credential-entry panel is disabled whenever the relay is bound beyond `127.0.0.1`.** A shared instance must never present a key-entry form to whoever can reach it. Supply credentials via environment variables instead.

If you expose the relay beyond localhost:

1. **Put it behind a reverse proxy with TLS and authentication.** The relay does not authenticate anonymous callers for you.
2. Set `WIDGETHUB_TRUST_PROXY` to your actual hop count — getting this wrong breaks rate limiting by making every request look like it came from the proxy.
3. Never publish the Postgres or Redis ports; keep them on the compose network.
4. Keep `WIDGETHUB_ALLOW_ORIGINS` tight.
5. Use your orchestrator's secret store rather than a `.env` file on a multi-user host.
6. Rotate `WIDGETHUB_MASTER_KEY` on your policy's schedule — the relay supports online re-wrapping (`pnpm relay:rewrap`).

Full model: [`SECURITY.md`](SECURITY.md).

---

## Backup & restore

Two things need backing up, and **they must be backed up separately**:

| | What | Why separately |
|---|---|---|
| 1 | `WIDGETHUB_MASTER_KEY` | A backup containing both the key and the database it protects is a backup of plaintext tokens |
| 2 | The Postgres volume | |

```bash
# Backup
docker compose exec -T postgres pg_dump -U widgethub widgethub | gzip > wh-$(date +%F).sql.gz

# Restore
gunzip -c wh-2027-06-01.sql.gz | docker compose exec -T postgres psql -U widgethub widgethub
```

**Your signals are not in this backup** — they live on your devices. The relay holds credentials, connector registry, and a 72-hour delivery buffer. Losing the relay database means reconnecting your accounts; it does not mean losing your history.

## Upgrading

```bash
git pull && docker compose pull && docker compose up -d
```

Migrations are **forward-only, versioned, idempotent**, and take a pre-migration backup. A failed migration rolls back to that backup and reports rather than leaving a half-migrated store. Read the release notes before a major version — breaking changes are listed there and nowhere else.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Relay won't start, names a variable | Missing required secret — by design, see above |
| Client shows "relay unreachable" | `WIDGETHUB_ALLOW_ORIGINS`, or TLS not terminated |
| Webhooks never arrive | `WIDGETHUB_PUBLIC_URL` wrong, or the path unreachable from the internet |
| Connector stuck `stalled` | Check `GET /v1/health` for its per-connector status; usually an expired token or a tripped circuit breaker |
| Rate limiting behaves oddly | `WIDGETHUB_TRUST_PROXY` doesn't match the real hop count |
| Credential panel missing | **Expected** on a non-localhost bind |
| `.env` changes ignored | `docker compose up -d`, not `restart` |

Minimum viable host: **1 vCPU, 1 GB RAM, 10 GB disk** for a single user. An R5-class Raspberry Pi 5 is a supported target.

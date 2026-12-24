# DayFlow's Matrix homeserver

A closed [Synapse](https://github.com/element-hq/synapse), used only by DayFlow accounts. Federation, registration, passwords, guests, the user directory, public rooms, link previews and presence are off. People sign in only through the relay (ADR-0015).

| Path | Purpose |
|------|---------|
| `entrypoint.py` | Writes the configuration from the environment, then starts Synapse |
| `dayflow_policy/` | Asks the relay before people may contact each other. AGPL-3.0, see its README |
| `contract/` | Request shapes shared with the relay's tests |
| `tests/` | Tests for the configuration |

## Settings

The entrypoint refuses to start if a value is missing or malformed. The message names the variable and never shows the value.

| Variable | Meaning |
|----------|---------|
| `DAYFLOW_MATRIX_SERVER_NAME` | The part after the colon in every Matrix ID. **Permanent**, see below |
| `DAYFLOW_MATRIX_PUBLIC_URL` | Where browsers reach Synapse. HTTPS, except on a loopback host |
| `DAYFLOW_MATRIX_POLICY_SECRET` | Shared by the relay and the policy module |
| `SYNAPSE_POLICY_URL` | The relay's policy endpoint, as seen from the container |
| `SYNAPSE_DB_PASSWORD` | Password of Synapse's own database |
| `SYNAPSE_JWT_PUBLIC_KEY` | Checks the relay's sign-in tokens. Base64 of the PEM public key; a private key is refused |
| `SYNAPSE_MACAROON_SECRET`, `SYNAPSE_FORM_SECRET` | Synapse's internal secrets |

Compose supplies defaults for the server name (`localhost`) and the policy URL. Generate the rest once per installation, from the repository root:

```bash
(umask 077; node scripts/messenger-keys.mjs >> .env)
```

`DAYFLOW_SYNAPSE_PORT` (default 8008) is the loopback port on the host.

The secrets end up in `/data/homeserver.yaml`, readable only by Synapse, and are removed from the Synapse process's environment. `docker inspect` still shows them, so treat access to Docker as access to the secrets.

## Rules

- **The server name cannot change once an account exists.** Choose it before the first real account. `localhost` is refused beside an HTTPS public URL.
- **Never create a Synapse admin user.** Admins bypass the contact policy. The configuration has no registration secret, and the relay needs no admin.
- **The database needs the C locale.** Synapse refuses any other. Compose sets it when the volume is created; it has no effect on an existing database.
- **Keep the `synapse_data` volume.** It holds the server's signing key and uploaded files.

## Starting

From the repository root:

```bash
docker compose --env-file .env -f deploy/docker/docker-compose.yml --profile messenger up -d synapse
```

Compose connects its `relay` service and Synapse through the network `messenger`. Synapse is on no other, so it cannot reach the relay's Postgres and Redis. A relay on the host uses `DAYFLOW_MATRIX_INTERNAL_URL` from `.env` instead.

## Turning the messenger off

Clearing `DAYFLOW_MESSENGER_ENABLED` stops the relay's revocation worker, but not Synapse. Existing sessions would keep working, and a revoked device would keep its session. Stop the `synapse` service at the same time:

```bash
docker compose --env-file .env -f deploy/docker/docker-compose.yml --profile messenger stop synapse
```

## Tests

The tests run in the pinned image and need no Python packages on the host. From the repository root:

```bash
IMAGE=matrixdotorg/synapse:v1.167.1@sha256:7349ce7195d8154b9aa1ba683cbae695d94b8eae172819bd3b372b94f2eb0550
for dir in tests dayflow_policy/tests; do
  docker run --rm --network none -e PYTHONDONTWRITEBYTECODE=1 \
    -v "$PWD/deploy/synapse:/src:ro" -w /src --entrypoint python "$IMAGE" \
    -m unittest discover -s "$dir" -t . -v
done
```

## Upgrading Synapse

Change the version and digest together in `docker-compose.yml` and above, then run both test sets. Recheck the private API named in [`dayflow_policy/README.md`](dayflow_policy/README.md).

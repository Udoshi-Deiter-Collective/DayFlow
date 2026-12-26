# SPDX-License-Identifier: Apache-2.0
"""Writes Synapse's closed configuration from the environment, then starts Synapse.

Must not import synapse: this file is Apache-2.0, Synapse is AGPL-3.0.
"""

import base64
import ipaddress
import json
import os
import re
import shutil
import socket
import subprocess
import sys
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from cryptography.exceptions import UnsupportedAlgorithm
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

DATA = Path("/data")
CONFIG_PATH = DATA / "homeserver.yaml"
LOG_CONFIG_PATH = DATA / "log.config"
MODULE_SOURCE = Path(__file__).resolve().parent / "dayflow_policy"
MODULES = Path("/opt/dayflow-modules")
SYNAPSE_OWNER = "991:991"

SECRET_VARIABLES = frozenset(
    {
        "DAYFLOW_MATRIX_POLICY_SECRET",
        "SYNAPSE_DB_PASSWORD",
        "SYNAPSE_JWT_PUBLIC_KEY",
        "SYNAPSE_MACAROON_SECRET",
        "SYNAPSE_FORM_SECRET",
    }
)

# The same rules as services/relay/src/messenger/config.ts.
SERVER_NAME = re.compile(r"[a-z0-9]([a-z0-9.-]*[a-z0-9])?(:[0-9]{1,5})?")
POLICY_SECRET = re.compile(r"[A-Za-z0-9_-]{43,}")
LOOPBACK_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
MESSAGE_DAYS = 365
FILE_DAYS = 90
DAYS_MAX = 3650


class SettingsError(Exception):
    """Names the variables that are wrong. Never contains a value."""


@dataclass(frozen=True)
class Settings:
    server_name: str
    public_url: str
    policy_url: str
    policy_secret: str = field(repr=False)
    db_password: str = field(repr=False)
    jwt_public_key: str = field(repr=False)
    macaroon_secret: str = field(repr=False)
    form_secret: str = field(repr=False)
    # Optional: without it Synapse gets no pusher at all.
    push_gateway_url: str | None = None
    plaintext: bool = False
    message_days: int = MESSAGE_DAYS
    file_days: int = FILE_DAYS


def _server_name(value: str) -> str | None:
    return value if SERVER_NAME.fullmatch(value) else None


def _public_url(value: str) -> str | None:
    url = urlsplit(value)
    _ = url.port  # raises ValueError if it is not a number
    is_origin = bool(url.hostname) and url.path in ("", "/") and not re.search(r"[?#@\s]", value)
    is_allowed = url.scheme == "https" or (url.scheme == "http" and url.hostname in LOOPBACK_HOSTS)
    return value.rstrip("/") if is_origin and is_allowed else None


def _policy_url(value: str) -> str | None:
    url = urlsplit(value)
    _ = url.port
    is_valid = url.scheme in ("http", "https") and url.hostname and not re.search(r"[#@\s]", value)
    return value if is_valid else None


def _push_gateway_url(value: str) -> str | None:
    url = urlsplit(value)
    is_gateway = url.path == "/_matrix/push/v1/notify" and not (url.query or url.fragment)
    return value if _policy_url(value) and is_gateway else None


def _policy_secret(value: str) -> str | None:
    return value if POLICY_SECRET.fullmatch(value) else None


def _jwt_public_key(value: str) -> str | None:
    pem = base64.b64decode(value, validate=True)
    # Whoever holds the private key can sign in as anyone, so it must stay in the relay.
    if b"PRIVATE" in pem:
        return None
    key = serialization.load_pem_public_key(pem)
    if not isinstance(key, Ed25519PublicKey):
        return None
    return key.public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode()


# Each variable with its check and a fixed message: library errors can quote the value.
VARIABLES: Mapping[str, tuple[Callable[[str], str | None], str]] = {
    "DAYFLOW_MATRIX_SERVER_NAME": (
        _server_name,
        "must be a lowercase host name, optionally with a port",
    ),
    "DAYFLOW_MATRIX_PUBLIC_URL": (
        _public_url,
        "must be https, or http on a loopback host, with no path, query or login data",
    ),
    "DAYFLOW_MATRIX_POLICY_SECRET": (
        _policy_secret,
        "must be at least 43 base64url characters (32 random bytes)",
    ),
    "SYNAPSE_POLICY_URL": (_policy_url, "must be an http or https URL without login data"),
    "SYNAPSE_DB_PASSWORD": (str, "must be text"),
    "SYNAPSE_JWT_PUBLIC_KEY": (
        _jwt_public_key,
        "must be an Ed25519 public key as base64 of its PEM form, never the private key",
    ),
    "SYNAPSE_MACAROON_SECRET": (str, "must be text"),
    "SYNAPSE_FORM_SECRET": (str, "must be text"),
}


def _check(name: str, raw: str) -> tuple[str, str | None]:
    """The checked value, and the problem if there is one."""
    parse, message = VARIABLES[name]
    if not raw.strip():
        return "", f"{name} is required"
    try:
        value = parse(raw.strip())
    except (ValueError, UnsupportedAlgorithm):
        value = None
    return (value, None) if value is not None else ("", f"{name} {message}")


def _days(env: Mapping[str, str], name: str, fallback: int) -> tuple[int, str | None]:
    """A retention time. Empty means the default."""
    raw = env.get(name, "").strip()
    if not raw:
        return fallback, None
    if not re.fullmatch(r"[0-9]{1,4}", raw) or not 1 <= int(raw) <= DAYS_MAX:
        return fallback, f"{name} must be a whole number of days from 1 to {DAYS_MAX}"
    return int(raw), None


def read_settings(env: Mapping[str, str]) -> Settings:
    checked = {name: _check(name, env.get(name, "")) for name in VARIABLES}
    values = {name: value for name, (value, _) in checked.items()}
    problems = [problem for _, problem in checked.values() if problem is not None]

    message_days, message_problem = _days(env, "DAYFLOW_MESSENGER_MESSAGE_DAYS", MESSAGE_DAYS)
    file_days, file_problem = _days(env, "DAYFLOW_MESSENGER_FILE_DAYS", FILE_DAYS)
    problems += [problem for problem in (message_problem, file_problem) if problem]

    # The name can never change later, so a public server must not start on the development default.
    is_local_name = values["DAYFLOW_MATRIX_SERVER_NAME"].split(":")[0] == "localhost"
    if is_local_name and values["DAYFLOW_MATRIX_PUBLIC_URL"].lower().startswith("https:"):
        problems = [
            *problems,
            "DAYFLOW_MATRIX_SERVER_NAME must be chosen explicitly for a public server, "
            "not localhost",
        ]
    push = env.get("DAYFLOW_MATRIX_PUSH_GATEWAY_URL", "").strip()
    if push and _push_gateway_url(push) is None:
        problems = [
            *problems,
            "DAYFLOW_MATRIX_PUSH_GATEWAY_URL must be an http or https URL with the path "
            "/_matrix/push/v1/notify",
        ]
    plaintext = env.get("DAYFLOW_MATRIX_PLAINTEXT", "").strip()
    if plaintext not in ("", "0", "1"):
        problems = [*problems, "DAYFLOW_MATRIX_PLAINTEXT must be 0 or 1"]
    if problems:
        raise SettingsError("\n".join(problems))

    return Settings(
        server_name=values["DAYFLOW_MATRIX_SERVER_NAME"],
        public_url=values["DAYFLOW_MATRIX_PUBLIC_URL"],
        policy_url=values["SYNAPSE_POLICY_URL"],
        policy_secret=values["DAYFLOW_MATRIX_POLICY_SECRET"],
        db_password=values["SYNAPSE_DB_PASSWORD"],
        jwt_public_key=values["SYNAPSE_JWT_PUBLIC_KEY"],
        macaroon_secret=values["SYNAPSE_MACAROON_SECRET"],
        form_secret=values["SYNAPSE_FORM_SECRET"],
        push_gateway_url=push or None,
        plaintext=plaintext == "1",
        message_days=message_days,
        file_days=file_days,
    )


def gateway_addresses(url: str, resolve: Callable[..., Any] = socket.getaddrinfo) -> list[str]:
    """The addresses of the push gateway, each as a network of one. Empty if it has none."""
    try:
        found = resolve(urlsplit(url).hostname, None, type=socket.SOCK_STREAM)
        addresses = {ipaddress.ip_address(entry[4][0]) for entry in found}
    except (OSError, ValueError):
        return []
    return sorted(
        f"{address}/{address.max_prefixlen}"
        for address in addresses
        if not (address.is_unspecified or address.is_multicast or address.is_link_local)
    )


def _push_allowlist(url: str | None) -> dict[str, list[str]]:
    """Lets pushers reach the gateway inside our own network, and no other private address.

    Synapse takes addresses only, so the name is looked up once, at the start. If the gateway moves,
    Synapse has to be restarted.
    """
    if url is None:
        return {}
    addresses = gateway_addresses(url)
    if not addresses:
        print(
            "The push gateway's name has no address, so no alerts are sent until a restart.",
            file=sys.stderr,
        )
        return {}
    return {"ip_range_whitelist": addresses}


def _as_chat_keeps_it(settings: Settings) -> dict[str, Any]:
    """Plaintext mode carries chat, which keeps messages until someone removes them and lets people
    write far faster than Synapse does by default. Matrix must not take either away."""
    if not settings.plaintext:
        return {}
    often = {"per_second": 5, "burst_count": 100}
    return {
        "rc_message": often,
        "rc_joins": {"local": often},
        "rc_invites": {"per_user": often, "per_room": often, "per_issuer": often},
        # A client refuses to write readable text into a room that says it is encrypted.
        "encryption_enabled_by_default_for_room_type": "off",
        # Not after DAYFLOW_MESSENGER_MESSAGE_DAYS either: the relay keeps its part of each chat.
        "retention": {"enabled": False},
    }


def render_homeserver(settings: Settings) -> dict[str, Any]:
    config = {
        "server_name": settings.server_name,
        "public_baseurl": settings.public_url,
        "listeners": [
            {
                "port": 8008,
                "type": "http",
                "tls": False,
                "bind_addresses": ["0.0.0.0"],
                "x_forwarded": False,
                "resources": [{"names": ["client"]}],
            }
        ],
        "federation_domain_whitelist": [],
        "trusted_key_servers": [],
        "allow_profile_lookup_over_federation": False,
        "allow_device_name_lookup_over_federation": False,
        "enable_registration": False,
        "allow_guest_access": False,
        "password_config": {"enabled": False, "localdb_enabled": False},
        "jwt_config": {
            "enabled": True,
            "algorithm": "EdDSA",
            "secret": settings.jwt_public_key,
            "issuer": "dayflow-relay",
            "audiences": ["dayflow-synapse"],
        },
        "refreshable_access_token_lifetime": "15m",
        # Without this, a sign-in without a refresh token gets an access token that never expires.
        "nonrefreshable_access_token_lifetime": "15m",
        "refresh_token_lifetime": "30d",
        "user_directory": {"enabled": False, "search_all_users": False},
        "enable_room_list_search": False,
        "allow_public_rooms_without_auth": False,
        "allow_public_rooms_over_federation": False,
        "alias_creation_rules": [{"action": "deny"}],
        "room_list_publication_rules": [{"action": "deny"}],
        "url_preview_enabled": False,
        "enable_3pid_lookup": False,
        "enable_3pid_changes": False,
        # A name or picture would be readable text that reaches others without their consent.
        "enable_set_displayname": False,
        "enable_set_avatar_url": False,
        "encryption_enabled_by_default_for_room_type": "all",
        "presence": {"enabled": False},
        "max_upload_size": "100M",
        # Counted from the last time a file was asked for, not from its upload. Our client asks for
        # none that is older than 90 days, so a file is gone after 180 days at most (D-13).
        "media_retention": {"local_media_lifetime": f"{settings.file_days}d"},
        # Messages for a year by default (PRD 13.8). Synapse keeps the last event of a room.
        "retention": {
            "enabled": True,
            "default_policy": {"min_lifetime": "1d", "max_lifetime": f"{settings.message_days}d"},
            "allowed_lifetime_min": "1d",
            "allowed_lifetime_max": f"{settings.message_days}d",
            "purge_jobs": [{"interval": "1d"}],
        },
        # What was redacted leaves the database after this.
        "redaction_retention_period": "7d",
        "report_stats": False,
        "require_auth_for_profile_requests": True,
        "limit_profile_requests_to_users_who_share_rooms": True,
        # Every sign-in comes from one address, the relay. The default of 5 would block sign-ins
        # and revocations for minutes.
        "rc_login": {
            "address": {"per_second": 20, "burst_count": 200},
            "account": {"per_second": 1, "burst_count": 30},
        },
        # The default allows one message in five seconds after ten, which stops a conversation.
        "rc_message": {"per_second": 1, "burst_count": 40},
        # By default a first sync is answered from memory for two minutes. A page that is reloaded
        # then sees who was in a group before, and encrypts without a key for whoever joined since.
        "caches": {"sync_response_cache_duration": "0s"},
        # Against invitations to strangers, but the policy module lets only contacts be invited. The
        # default would stop someone who sets up a few groups.
        "rc_invites": {"per_user": {"per_second": 0.01, "burst_count": 20}},
        "database": {
            "name": "psycopg2",
            "args": {
                "user": "synapse",
                "password": settings.db_password,
                "database": "synapse",
                "host": "synapse-postgres",
                "cp_min": 5,
                "cp_max": 10,
            },
        },
        "macaroon_secret_key": settings.macaroon_secret,
        "form_secret": settings.form_secret,
        "signing_key_path": str(DATA / "signing.key"),
        "media_store_path": str(DATA / "media_store"),
        "pid_file": str(DATA / "homeserver.pid"),
        "log_config": str(LOG_CONFIG_PATH),
        "modules": [
            {
                "module": "dayflow_policy.DayFlowPolicy",
                "config": {
                    "url": settings.policy_url,
                    "secret": settings.policy_secret,
                    **(
                        {"push_url": settings.push_gateway_url}
                        if settings.push_gateway_url
                        else {}
                    ),
                    **({"plaintext": True} if settings.plaintext else {}),
                },
            }
        ],
        # The gateway is inside our own network, which Synapse's pushers may not reach by default.
        # The list knows no ports: the policy module is what holds a pusher to the exact URL.
        **_push_allowlist(settings.push_gateway_url),
    }
    return {**config, **_as_chat_keeps_it(settings)}


def render_log_config() -> dict[str, Any]:
    return {
        "version": 1,
        # Otherwise the policy module's logger, created before this is read, goes silent.
        "disable_existing_loggers": False,
        "formatters": {
            "plain": {"format": "%(asctime)s - %(name)s - %(levelname)s - %(message)s"}
        },
        "handlers": {"console": {"class": "logging.StreamHandler", "formatter": "plain"}},
        # Not INFO: Synapse's request lines at that level carry user IDs.
        "root": {"level": "WARNING", "handlers": ["console"]},
        # Its warnings name the user, for example at everyone's first sign-in.
        "loggers": {"synapse.handlers.auth": {"level": "ERROR"}},
    }


def install_module(src: Path, dst: Path) -> None:
    """Copies the module so that Synapse's own user can read it, whatever the host umask was."""
    if dst.exists():
        shutil.rmtree(dst)
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(src, dst, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    dst.parent.chmod(0o755)
    for path in (dst, *dst.rglob("*")):
        path.chmod(0o755 if path.is_dir() else 0o644)


def write_private(path: Path, content: dict[str, Any]) -> None:
    """Writes JSON, which is valid YAML, readable by the owner only."""
    # A new file and a rename, because the directory belongs to the less privileged Synapse user
    # and this runs as root: an existing file there could be a link to somewhere else.
    temporary = path.with_name(f"{path.name}.new")
    temporary.unlink(missing_ok=True)
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as file:
        json.dump(content, file, indent=2)
    temporary.replace(path)


def main() -> None:
    try:
        settings = read_settings(os.environ)
    except SettingsError as error:
        print(f"Synapse not started:\n{error}", file=sys.stderr)
        raise SystemExit(1) from None

    install_module(MODULE_SOURCE, MODULES / MODULE_SOURCE.name)
    DATA.mkdir(exist_ok=True)
    write_private(CONFIG_PATH, render_homeserver(settings))
    write_private(LOG_CONFIG_PATH, render_log_config())

    env = {
        **{name: value for name, value in os.environ.items() if name not in SECRET_VARIABLES},
        "SYNAPSE_CONFIG_PATH": str(CONFIG_PATH),
        "PYTHONPATH": str(MODULES),
    }
    # Runs as root, and `-m` imports from the working directory: it must not be Synapse's own.
    subprocess.run(
        [sys.executable, "-m", "synapse.app.homeserver", "-c", str(CONFIG_PATH), "--generate-keys"],
        env=env,
        cwd="/",
        check=True,
    )
    # -h: change a link itself, never the file it points to.
    subprocess.run(["chown", "-hR", SYNAPSE_OWNER, str(DATA)], check=True)

    sys.stdout.flush()
    sys.stderr.flush()
    os.execve("/start.py", ["/start.py"], env)


if __name__ == "__main__":
    main()

# SPDX-License-Identifier: Apache-2.0
"""Runs as root inside the pinned Synapse image; see ../README.md for the command.

It writes to /data and /opt, so run it only in a throwaway container.
"""

import base64
import contextlib
import io
import json
import logging.config
import os
import stat
import subprocess
import tempfile
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec, ed25519
from synapse.config.homeserver import HomeServerConfig

import entrypoint

NEW_KEY = ed25519.Ed25519PrivateKey.generate()


def public_pem(key: Any) -> bytes:
    return key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )


def private_pem(key: Any) -> bytes:
    return key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )


def b64(value: bytes) -> str:
    return base64.b64encode(value).decode()


PUBLIC_PEM = public_pem(NEW_KEY).decode()
POLICY_URL = "http://relay:8787/v1/internal/messenger/policy"
POLICY_SECRET = "canary-policy-secret-0123456789-0123456789-x"  # gitleaks:allow, made up

ENV: dict[str, str] = {
    "DAYFLOW_MATRIX_SERVER_NAME": "localhost",
    "DAYFLOW_MATRIX_PUBLIC_URL": "http://127.0.0.1:8008",
    "DAYFLOW_MATRIX_POLICY_SECRET": POLICY_SECRET,
    "SYNAPSE_POLICY_URL": POLICY_URL,
    "SYNAPSE_DB_PASSWORD": "canary-db-password",
    "SYNAPSE_JWT_PUBLIC_KEY": b64(public_pem(NEW_KEY)),
    "SYNAPSE_MACAROON_SECRET": "canary-macaroon",
    "SYNAPSE_FORM_SECRET": "canary-form",
}

EXPECTED: dict[str, Any] = {
    "server_name": "localhost",
    "public_baseurl": "http://127.0.0.1:8008",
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
        "secret": PUBLIC_PEM,
        "issuer": "dayflow-relay",
        "audiences": ["dayflow-synapse"],
    },
    "refreshable_access_token_lifetime": "15m",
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
    "enable_set_displayname": False,
    "enable_set_avatar_url": False,
    "encryption_enabled_by_default_for_room_type": "all",
    "presence": {"enabled": False},
    "max_upload_size": "100M",
    "media_retention": {"local_media_lifetime": "90d"},
    "retention": {
        "enabled": True,
        "default_policy": {"min_lifetime": "1d", "max_lifetime": "365d"},
        "allowed_lifetime_min": "1d",
        "allowed_lifetime_max": "365d",
        "purge_jobs": [{"interval": "1d"}],
    },
    "redaction_retention_period": "7d",
    "report_stats": False,
    "require_auth_for_profile_requests": True,
    "limit_profile_requests_to_users_who_share_rooms": True,
    "rc_login": {
        "address": {"per_second": 20, "burst_count": 200},
        "account": {"per_second": 1, "burst_count": 30},
    },
    "rc_message": {"per_second": 1, "burst_count": 40},
    "caches": {"sync_response_cache_duration": "0s"},
    "rc_invites": {"per_user": {"per_second": 0.01, "burst_count": 20}},
    "database": {
        "name": "psycopg2",
        "args": {
            "user": "synapse",
            "password": "canary-db-password",
            "database": "synapse",
            "host": "synapse-postgres",
            "cp_min": 5,
            "cp_max": 10,
        },
    },
    "macaroon_secret_key": "canary-macaroon",
    "form_secret": "canary-form",
    "signing_key_path": "/data/signing.key",
    "media_store_path": "/data/media_store",
    "pid_file": "/data/homeserver.pid",
    "log_config": "/data/log.config",
    "modules": [
        {
            "module": "dayflow_policy.DayFlowPolicy",
            "config": {"url": POLICY_URL, "secret": POLICY_SECRET},
        }
    ],
}


def mode(path: Path) -> int:
    return stat.S_IMODE(path.stat().st_mode)


class RetentionTest(unittest.TestCase):
    def rendered(self, **changes: str) -> dict[str, Any]:
        return entrypoint.render_homeserver(entrypoint.read_settings({**ENV, **changes}))

    def test_a_year_for_messages_and_90_days_for_files(self) -> None:
        for changes in ({}, {"DAYFLOW_MESSENGER_MESSAGE_DAYS": ""}):
            config = self.rendered(**changes)
            self.assertEqual(config["retention"]["default_policy"]["max_lifetime"], "365d")
            self.assertEqual(config["media_retention"], {"local_media_lifetime": "90d"})

    def test_both_can_be_set(self) -> None:
        config = self.rendered(
            DAYFLOW_MESSENGER_MESSAGE_DAYS="30", DAYFLOW_MESSENGER_FILE_DAYS="14"
        )
        self.assertEqual(config["retention"]["default_policy"]["max_lifetime"], "30d")
        self.assertEqual(config["retention"]["allowed_lifetime_max"], "30d")
        self.assertEqual(config["media_retention"], {"local_media_lifetime": "14d"})

    def test_a_wrong_time_stops_the_start(self) -> None:
        for value in ("0", "-1", "90d", "forever", "3651"):
            with self.assertRaisesRegex(entrypoint.SettingsError, "DAYFLOW_MESSENGER_FILE_DAYS"):
                self.rendered(DAYFLOW_MESSENGER_FILE_DAYS=value)


class SettingsTest(unittest.TestCase):
    def refusal(self, **changes: str) -> str:
        with self.assertRaises(entrypoint.SettingsError) as caught:
            entrypoint.read_settings({**ENV, **changes})
        message = str(caught.exception)
        for value in changes.values():
            if value.strip():
                self.assertNotIn(value, message)
        self.assertNotIn("canary", message)
        return message

    def test_each_missing_variable_is_named(self) -> None:
        for name in ENV:
            for empty in ("", "  "):
                with self.subTest(name=name, empty=empty):
                    self.assertIn(name, self.refusal(**{name: empty}))
            with self.subTest(name=name, unset=True):
                env = {key: value for key, value in ENV.items() if key != name}
                with self.assertRaisesRegex(entrypoint.SettingsError, name):
                    entrypoint.read_settings(env)

    def test_all_missing_variables_are_named_together(self) -> None:
        with self.assertRaises(entrypoint.SettingsError) as caught:
            entrypoint.read_settings({})
        for name in ENV:
            self.assertIn(name, str(caught.exception))

    def test_localhost_is_refused_for_a_public_server(self) -> None:
        for name in ("localhost", "localhost:8448"):
            with self.subTest(name=name), self.assertRaisesRegex(
                entrypoint.SettingsError, "DAYFLOW_MATRIX_SERVER_NAME"
            ):
                entrypoint.read_settings(
                    {
                        **ENV,
                        "DAYFLOW_MATRIX_SERVER_NAME": name,
                        "DAYFLOW_MATRIX_PUBLIC_URL": "https://matrix.example.org",
                    }
                )

    def test_public_server_with_its_own_name_is_accepted(self) -> None:
        settings = entrypoint.read_settings(
            {
                **ENV,
                "DAYFLOW_MATRIX_SERVER_NAME": "example.org",
                "DAYFLOW_MATRIX_PUBLIC_URL": "https://matrix.example.org",
            }
        )
        self.assertEqual(settings.server_name, "example.org")

    def test_malformed_values_are_refused(self) -> None:
        cases = {
            "DAYFLOW_MATRIX_SERVER_NAME": ("Example.org", "https://example.org", "a b"),
            "DAYFLOW_MATRIX_PUBLIC_URL": (
                "matrix.example.org",
                "http://matrix.example.org",
                "https://u:p@matrix.example.org",
                "https://matrix.example.org/path",
                "https://matrix.example.org?x=1",
                "https://matrix.example.org:port",
            ),
            "SYNAPSE_POLICY_URL": ("relay:8787/policy", "ftp://relay/policy", "http://u:p@relay/x"),
            "DAYFLOW_MATRIX_POLICY_SECRET": ("too-short",),
        }
        for name, values in cases.items():
            for value in values:
                with self.subTest(name=name, value=value):
                    self.assertIn(name, self.refusal(**{name: value}))

    def test_only_an_ed25519_public_key_is_accepted(self) -> None:
        other = ec.generate_private_key(ec.SECP256R1())
        cases = {
            "private key": b64(private_pem(NEW_KEY)),
            "public and private key": b64(public_pem(NEW_KEY) + private_pem(NEW_KEY)),
            "other key type": b64(public_pem(other)),
            "not a key": b64(b"hello"),
            "not base64": "%%%",
            "bare PEM": PUBLIC_PEM,
        }
        for label, value in cases.items():
            with self.subTest(label):
                self.assertIn("SYNAPSE_JWT_PUBLIC_KEY", self.refusal(SYNAPSE_JWT_PUBLIC_KEY=value))

    def test_secrets_are_not_in_the_representation(self) -> None:
        self.assertNotIn("canary", repr(entrypoint.read_settings(ENV)))


class PushAllowlistTest(unittest.TestCase):
    def rendered(self, url: str | None) -> dict[str, Any]:
        env = {**ENV, **({"DAYFLOW_MATRIX_PUSH_GATEWAY_URL": url} if url else {})}
        return entrypoint.render_homeserver(entrypoint.read_settings(env))

    def test_no_gateway_opens_nothing(self) -> None:
        self.assertNotIn("ip_range_whitelist", self.rendered(None))

    def test_only_the_gateway_address_is_opened(self) -> None:
        config = self.rendered("http://172.17.0.1:18787/_matrix/push/v1/notify")
        self.assertEqual(config["ip_range_whitelist"], ["172.17.0.1/32"])

    def test_a_name_is_looked_up(self) -> None:
        def resolve(host: str, port: None, **kwargs: Any) -> list[Any]:
            self.assertEqual(host, "relay")
            return [(2, 1, 6, "", ("10.1.2.3", 0))] * 2

        url = "http://relay:8787/_matrix/push/v1/notify"
        self.assertEqual(entrypoint.gateway_addresses(url, resolve), ["10.1.2.3/32"])

    def test_a_name_without_an_address_opens_nothing(self) -> None:
        def resolve(*args: Any, **kwargs: Any) -> list[Any]:
            raise OSError

        url = "http://nowhere:1/_matrix/push/v1/notify"
        self.assertEqual(entrypoint.gateway_addresses(url, resolve), [])


class PlaintextSettingTest(unittest.TestCase):
    def module_config(self, **extra: str) -> dict[str, Any]:
        rendered = entrypoint.render_homeserver(entrypoint.read_settings({**ENV, **extra}))
        return rendered["modules"][0]["config"]

    def test_off_unless_set(self) -> None:
        for extra in ({}, {"DAYFLOW_MATRIX_PLAINTEXT": "0"}, {"DAYFLOW_MATRIX_PLAINTEXT": ""}):
            self.assertNotIn("plaintext", self.module_config(**extra))

    def test_on(self) -> None:
        self.assertIs(self.module_config(DAYFLOW_MATRIX_PLAINTEXT="1")["plaintext"], True)

    def test_anything_else_is_refused(self) -> None:
        with self.assertRaises(entrypoint.SettingsError):
            self.module_config(DAYFLOW_MATRIX_PLAINTEXT="yes")


class ChatOverMatrixTest(unittest.TestCase):
    """What chat keeps and allows on the relay, Synapse keeps and allows too."""

    def render(self, **extra: str) -> dict[str, Any]:
        return entrypoint.render_homeserver(entrypoint.read_settings({**ENV, **extra}))

    def test_nothing_expires(self) -> None:
        for extra in ({}, {"DAYFLOW_MESSENGER_MESSAGE_DAYS": "30"}):
            rendered = self.render(DAYFLOW_MATRIX_PLAINTEXT="1", **extra)
            self.assertEqual(rendered["retention"], {"enabled": False})

    def test_new_rooms_are_not_marked_as_encrypted(self) -> None:
        key = "encryption_enabled_by_default_for_room_type"
        self.assertEqual(self.render(DAYFLOW_MATRIX_PLAINTEXT="1")[key], "off")
        self.assertEqual(self.render()[key], "all")

    def test_quick_writing_is_not_throttled(self) -> None:
        rendered = self.render(DAYFLOW_MATRIX_PLAINTEXT="1")
        for limit in (rendered["rc_message"], rendered["rc_joins"]["local"]):
            self.assertEqual(limit, {"per_second": 5, "burst_count": 100})

    def test_encrypted_installs_are_as_before(self) -> None:
        rendered = self.render()
        self.assertTrue(rendered["retention"]["enabled"])
        self.assertEqual(rendered["rc_message"], {"per_second": 1, "burst_count": 40})
        self.assertNotIn("rc_joins", rendered)


class RenderTest(unittest.TestCase):
    maxDiff = None

    def test_every_setting(self) -> None:
        rendered = entrypoint.render_homeserver(entrypoint.read_settings(ENV))
        self.assertEqual(set(rendered), set(EXPECTED))
        for key, value in EXPECTED.items():
            with self.subTest(key=key):
                self.assertEqual(rendered[key], value)

    def test_log_config_keeps_warnings_and_drops_request_lines(self) -> None:
        config = entrypoint.render_log_config()
        self.assertEqual(config["root"]["level"], "WARNING")
        self.assertIs(config["disable_existing_loggers"], False)
        logging.config.DictConfigurator(config)

    def test_log_config_drops_the_warning_that_names_every_new_user(self) -> None:
        self.assertEqual(
            entrypoint.render_log_config()["loggers"],
            {"synapse.handlers.auth": {"level": "ERROR"}},
        )


class InstallTest(unittest.TestCase):
    def test_module_is_readable_whatever_the_source_modes_are(self) -> None:
        with tempfile.TemporaryDirectory() as temp:
            src = Path(temp) / "src"
            (src / "tests").mkdir(parents=True)
            (src / "sub").mkdir()
            for name in ("__init__.py", "sub/part.py", "tests/test_x.py"):
                (src / name).write_text("X = 1\n")
                (src / name).chmod(0o660)
            for directory in (src, src / "sub"):
                directory.chmod(0o770)
            dst = Path(temp) / "modules" / "dayflow_policy"

            previous = os.umask(0o077)
            try:
                entrypoint.install_module(src, dst)
                (dst / "stale.py").write_text("")
                # A restarted container still has the previous copy.
                entrypoint.install_module(src, dst)
            finally:
                os.umask(previous)

            self.assertFalse((dst / "tests").exists())
            self.assertFalse((dst / "stale.py").exists())
            for directory in (dst.parent, dst, dst / "sub"):
                self.assertEqual(mode(directory), 0o755)
            for file in (dst / "__init__.py", dst / "sub" / "part.py"):
                self.assertEqual(mode(file), 0o644)


class MainTest(unittest.TestCase):
    """Runs the real start sequence up to the point where Synapse would take over."""

    exec_call: Any
    owners: dict[str, tuple[int, int]]
    config: HomeServerConfig

    @classmethod
    def setUpClass(cls) -> None:
        with (
            mock.patch.dict(os.environ, {**ENV, "TZ": "UTC"}),
            mock.patch.object(os, "execve") as execve,
        ):
            entrypoint.main()
        cls.exec_call = execve.call_args
        # Taken now, because loading the configuration below creates directories as root.
        cls.owners = {
            str(path): (path.lstat().st_uid, path.lstat().st_gid)
            for path in (Path("/data"), *Path("/data").rglob("*"))
        }
        cls.config = HomeServerConfig.load_config("test", ["-c", "/data/homeserver.yaml"])

    def test_starts_synapse_without_the_secrets(self) -> None:
        path, args, env = self.exec_call.args
        self.assertEqual((path, args), ("/start.py", ["/start.py"]))
        self.assertEqual(env["SYNAPSE_CONFIG_PATH"], "/data/homeserver.yaml")
        self.assertEqual(env["PYTHONPATH"], "/opt/dayflow-modules")
        self.assertEqual(env["TZ"], "UTC")
        for name in (
            "DAYFLOW_MATRIX_POLICY_SECRET",
            "SYNAPSE_DB_PASSWORD",
            "SYNAPSE_JWT_PUBLIC_KEY",
            "SYNAPSE_MACAROON_SECRET",
            "SYNAPSE_FORM_SECRET",
        ):
            self.assertNotIn(name, env)
        self.assertNotIn("canary", json.dumps(env))

    def test_files_belong_to_synapse_and_are_private(self) -> None:
        self.assertEqual(mode(Path("/data/homeserver.yaml")), 0o600)
        self.assertIn("/data/signing.key", self.owners)
        for path, owner in self.owners.items():
            with self.subTest(path=path):
                self.assertEqual(owner, (991, 991))

    def test_synapse_user_can_read_the_configuration_and_the_module(self) -> None:
        subprocess.run(
            ["gosu", "991:991", "python", "-c", "import dayflow_policy; open('/data/homeserver.yaml')"],
            env={"PATH": os.environ["PATH"], "PYTHONPATH": "/opt/dayflow-modules"},
            cwd="/",
            check=True,
        )

    def test_restart_keeps_the_signing_key(self) -> None:
        before = Path("/data/signing.key").read_bytes()
        with mock.patch.dict(os.environ, ENV), mock.patch.object(os, "execve"):
            entrypoint.main()
        self.assertEqual(Path("/data/signing.key").read_bytes(), before)

    def test_bad_settings_stop_the_start(self) -> None:
        errors = io.StringIO()
        with (
            mock.patch.dict(os.environ, {**ENV, "SYNAPSE_DB_PASSWORD": ""}),
            mock.patch.object(os, "execve") as execve,
            mock.patch.object(entrypoint, "write_private") as write,
            contextlib.redirect_stderr(errors),
            self.assertRaises(SystemExit) as caught,
        ):
            entrypoint.main()
        self.assertEqual(caught.exception.code, 1)
        self.assertIn("SYNAPSE_DB_PASSWORD", errors.getvalue())
        self.assertNotIn("canary", errors.getvalue())
        execve.assert_not_called()
        write.assert_not_called()

    def test_synapse_sees_no_federation(self) -> None:
        self.assertEqual(self.config.federation.federation_domain_whitelist, {})
        self.assertEqual(self.config.key.key_servers, [])
        self.assertFalse(self.config.federation.allow_profile_lookup_over_federation)
        self.assertFalse(self.config.federation.allow_device_name_lookup_over_federation)
        self.assertEqual(len(self.config.server.listeners), 1)
        listener = self.config.server.listeners[0]
        self.assertEqual([list(r.names) for r in listener.http_options.resources], [["client"]])

    def test_synapse_offers_only_jwt_sign_in(self) -> None:
        self.assertFalse(self.config.registration.enable_registration)
        self.assertIsNone(self.config.registration.registration_shared_secret)
        self.assertFalse(self.config.registration.allow_guest_access)
        self.assertFalse(self.config.auth.password_enabled_for_login)
        self.assertFalse(self.config.auth.password_enabled_for_reauth)
        self.assertFalse(self.config.auth.password_localdb_enabled)
        self.assertTrue(self.config.jwt.jwt_enabled)
        self.assertEqual(self.config.jwt.jwt_algorithm, "EdDSA")
        self.assertEqual(self.config.jwt.jwt_secret, PUBLIC_PEM)
        self.assertEqual(self.config.jwt.jwt_issuer, "dayflow-relay")
        self.assertEqual(self.config.jwt.jwt_audiences, ["dayflow-synapse"])

    def test_synapse_token_lifetimes_and_login_limits(self) -> None:
        self.assertEqual(self.config.registration.refreshable_access_token_lifetime, 900_000)
        self.assertEqual(self.config.registration.nonrefreshable_access_token_lifetime, 900_000)
        self.assertEqual(self.config.registration.refresh_token_lifetime, 30 * 86_400_000)
        address = self.config.ratelimiting.rc_login_address
        account = self.config.ratelimiting.rc_login_account
        self.assertEqual((address.per_second, address.burst_count), (20, 200))
        self.assertEqual((account.per_second, account.burst_count), (1, 30))

    def test_synapse_lets_a_conversation_flow(self) -> None:
        limits = self.config.ratelimiting
        message, invites = limits.rc_message, limits.rc_invites_per_user
        self.assertEqual((message.per_second, message.burst_count), (1, 40))
        self.assertEqual((invites.per_second, invites.burst_count), (0.01, 20))

    def test_synapse_never_answers_a_first_sync_from_memory(self) -> None:
        self.assertFalse(self.config.caches.sync_response_cache_duration)

    def test_synapse_hides_rooms_and_people(self) -> None:
        directory = self.config.roomdirectory
        self.assertFalse(directory.enable_room_list_search)
        self.assertFalse(directory.is_alias_creation_allowed("@a:localhost", "!r", "#x:localhost"))
        self.assertFalse(directory.is_publishing_room_allowed("@a:localhost", "!r", []))
        self.assertFalse(self.config.server.allow_public_rooms_without_auth)
        self.assertFalse(self.config.server.allow_public_rooms_over_federation)
        self.assertFalse(self.config.userdirectory.user_directory_search_enabled)
        self.assertFalse(self.config.server.presence_enabled)
        self.assertTrue(self.config.server.require_auth_for_profile_requests)
        self.assertTrue(self.config.server.limit_profile_requests_to_users_who_share_rooms)

    def test_synapse_content_settings(self) -> None:
        self.assertEqual(
            set(self.config.room.encryption_enabled_by_default_for_room_presets),
            {"private_chat", "trusted_private_chat", "public_chat"},
        )
        self.assertEqual(self.config.media.max_upload_size, 104_857_600)
        self.assertFalse(self.config.media.url_preview_enabled)

    def test_synapse_deletes_files_and_messages(self) -> None:
        day = 24 * 60 * 60 * 1000
        self.assertEqual(self.config.media.media_retention_local_media_lifetime_ms, 90 * day)
        self.assertIsNone(self.config.media.media_retention_remote_media_lifetime_ms)
        self.assertTrue(self.config.retention.retention_enabled)
        self.assertEqual(self.config.retention.retention_default_max_lifetime, 365 * day)
        self.assertEqual(self.config.retention.retention_allowed_lifetime_max, 365 * day)
        self.assertEqual(
            [job.interval for job in self.config.retention.retention_purge_jobs], [day]
        )
        self.assertFalse(self.config.registration.enable_3pid_lookup)
        self.assertFalse(self.config.registration.enable_3pid_changes)
        self.assertFalse(self.config.registration.enable_set_displayname)
        self.assertFalse(self.config.registration.enable_set_avatar_url)
        self.assertFalse(self.config.metrics.report_stats)
        self.assertFalse(self.config.metrics.enable_metrics)

    def test_synapse_loads_the_policy_module(self) -> None:
        self.assertEqual(len(self.config.modules.loaded_modules), 1)
        module, config = self.config.modules.loaded_modules[0]
        self.assertEqual(module.__name__, "DayFlowPolicy")
        self.assertEqual((config.url, config.secret), (POLICY_URL, POLICY_SECRET))


if __name__ == "__main__":
    unittest.main()

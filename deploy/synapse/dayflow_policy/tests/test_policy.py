# SPDX-License-Identifier: AGPL-3.0-only
"""Runs inside the pinned Synapse image; see deploy/synapse/README.md for the command."""

import asyncio
import json
import unittest
from collections.abc import Awaitable, Callable
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from synapse.module_api import NOT_SPAM
from synapse.module_api.errors import Codes, ConfigError
from synapse.types import RoomAlias
from synapse.util.clock import Clock
from twisted.internet import defer, task

from dayflow_policy import DayFlowPolicy, PolicyConfig

URL = "http://relay:8787/v1/internal/messenger/policy"
SECRET = "canary-policy-secret"
USER = "@a:localhost"
TARGET = "@b:localhost"
ROOM = "!r:localhost"
CONTRACT = Path(__file__).resolve().parents[2] / "contract" / "policy-requests.json"

# Arguments as Synapse passes them. The last values of some calls must never leave the homeserver.
CALLS: dict[str, tuple[str, tuple[Any, ...]]] = {
    "invite": ("user_may_invite", (USER, TARGET, ROOM)),
    "create_room": ("user_may_create_room", (USER, {"name": "canary-room-name", "invite": [TARGET]})),
    "join_room": ("user_may_join_room", (USER, ROOM, True)),
    "create_room_alias": ("user_may_create_room_alias", (USER, RoomAlias("canary-alias", "localhost"))),
    "publish_room": ("user_may_publish_room", (USER, ROOM)),
    "send_3pid_invite": (
        "user_may_send_3pid_invite",
        (USER, "email", "canary@example.org", ROOM),
    ),
}

Responder = Callable[[], Awaitable[Any]]


class FakeHttpClient:
    def __init__(self, respond: Responder) -> None:
        self.respond = respond
        self.requests: list[tuple[str, Any, Any]] = []

    async def post_json_get_json(self, uri: str, post_json: Any, headers: Any = None) -> Any:
        self.requests.append((uri, post_json, headers))
        return await self.respond()


class FakeApi:
    def __init__(self, respond: Responder) -> None:
        self.reactor = task.Clock()
        clock = Clock(self.reactor, server_name="localhost")  # type: ignore[arg-type]
        self._hs = SimpleNamespace(get_clock=lambda: clock)
        self.http_client = FakeHttpClient(respond)
        self.callbacks: dict[str, Callable[..., Awaitable[Any]]] = {}

    def register_spam_checker_callbacks(self, **callbacks: Callable[..., Awaitable[Any]]) -> None:
        self.callbacks = {**self.callbacks, **callbacks}


def replying(value: Any) -> Responder:
    async def respond() -> Any:
        return value

    return respond


def raising(error: BaseException) -> Responder:
    async def respond() -> Any:
        raise error

    return respond


def load(respond: Responder) -> FakeApi:
    api = FakeApi(respond)
    DayFlowPolicy(PolicyConfig(url=URL, secret=SECRET), api)  # type: ignore[arg-type]
    return api


def start(api: FakeApi, action: str) -> "defer.Deferred[Any]":
    name, args = CALLS[action]
    return defer.ensureDeferred(api.callbacks[name](*args))  # type: ignore[arg-type]


class PolicyTestCase(unittest.TestCase):
    def result(self, deferred: "defer.Deferred[Any]") -> Any:
        """The decision, which must be there already and must not be an exception."""
        results: list[Any] = []
        deferred.addBoth(results.append)
        self.assertEqual(len(results), 1, "no decision yet")
        return results[0]

    def assert_decision(self, respond: Responder, expected: Any) -> None:
        for action in CALLS:
            with self.subTest(action=action):
                self.assertEqual(self.result(start(load(respond), action)), expected)


class DecisionTest(PolicyTestCase):
    def test_registers_exactly_the_six_callbacks(self) -> None:
        self.assertEqual(set(load(replying({})).callbacks), {name for name, _ in CALLS.values()})

    def test_explicit_yes_allows(self) -> None:
        self.assert_decision(replying({"allow": True}), NOT_SPAM)

    def test_explicit_no_denies(self) -> None:
        self.assert_decision(replying({"allow": False}), Codes.FORBIDDEN)

    def test_missing_answer_denies(self) -> None:
        self.assert_decision(replying({}), Codes.FORBIDDEN)

    def test_text_true_denies(self) -> None:
        self.assert_decision(replying({"allow": "true"}), Codes.FORBIDDEN)

    def test_number_one_denies(self) -> None:
        self.assert_decision(replying({"allow": 1}), Codes.FORBIDDEN)

    def test_list_denies(self) -> None:
        self.assert_decision(replying([{"allow": True}]), Codes.FORBIDDEN)

    def test_null_denies(self) -> None:
        self.assert_decision(replying(None), Codes.FORBIDDEN)

    def test_ordinary_errors_deny(self) -> None:
        for error in (RuntimeError("x"), ValueError("x"), IndexError("x"), OSError("x")):
            with self.subTest(error=type(error).__name__):
                self.assert_decision(raising(error), Codes.FORBIDDEN)

    def test_twisted_cancellation_denies(self) -> None:
        self.assert_decision(raising(defer.CancelledError()), Codes.FORBIDDEN)

    def test_asyncio_cancellation_denies(self) -> None:
        # Not an Exception in Python, so a plain `except Exception` would let it through.
        self.assert_decision(raising(asyncio.CancelledError()), Codes.FORBIDDEN)

    def test_silent_relay_denies_after_two_seconds(self) -> None:
        async def never() -> Any:
            return await defer.Deferred()

        api = load(never)
        decision = start(api, "invite")
        api.reactor.advance(1.9)
        self.assertFalse(decision.called)
        api.reactor.advance(0.2)
        self.assertEqual(self.result(decision), Codes.FORBIDDEN)


class RequestTest(PolicyTestCase):
    def test_bodies_match_the_shared_contract(self) -> None:
        contract = {entry["action"]: entry for entry in json.loads(CONTRACT.read_text())}
        self.assertEqual(set(contract), set(CALLS))
        for action, expected in contract.items():
            with self.subTest(action=action):
                api = load(replying({"allow": True}))
                self.result(start(api, action))
                self.assertEqual([body for _, body, _ in api.http_client.requests], [expected])

    def test_sends_the_secret_as_bearer_token_to_the_configured_url(self) -> None:
        api = load(replying({"allow": True}))
        self.result(start(api, "invite"))
        uri, _, headers = api.http_client.requests[0]
        self.assertEqual(uri, URL)
        self.assertEqual(headers, {b"Authorization": [f"Bearer {SECRET}".encode()]})

    def test_private_arguments_stay_in_the_homeserver(self) -> None:
        for action in CALLS:
            with self.subTest(action=action):
                api = load(replying({"allow": True}))
                self.result(start(api, action))
                sent = json.dumps(api.http_client.requests[0][1])
                self.assertNotIn("canary", sent)
                self.assertNotIn("email", sent)


class LogTest(PolicyTestCase):
    def test_failure_is_logged_without_identifiers(self) -> None:
        leaky = RuntimeError(f"{USER} {TARGET} {ROOM} {SECRET}")
        for action in CALLS:
            with self.subTest(action=action), self.assertLogs("dayflow_policy", "DEBUG") as logs:
                self.result(start(load(raising(leaky)), action))
                output = "\n".join(logs.output)
                self.assertIn(action, output)
                self.assertIn("RuntimeError", output)
                for private in (USER, TARGET, ROOM, SECRET):
                    self.assertNotIn(private, output)
                self.assertIsNone(logs.records[0].exc_info)

    def test_malformed_reply_is_logged_without_its_content(self) -> None:
        with self.assertLogs("dayflow_policy", "DEBUG") as logs:
            self.result(start(load(replying({"allow": USER})), "invite"))
        self.assertIn("invite", logs.output[0])
        self.assertNotIn(USER, logs.output[0])


class ConfigTest(unittest.TestCase):
    def test_accepts_url_and_secret(self) -> None:
        config = DayFlowPolicy.parse_config({"url": URL, "secret": SECRET})
        self.assertEqual(config, PolicyConfig(url=URL, secret=SECRET))

    def test_refuses_missing_values_by_name_only(self) -> None:
        for key in ("url", "secret"):
            for bad in (None, "", "  ", 7):
                with self.subTest(key=key, bad=bad):
                    values = {"url": URL, "secret": SECRET, key: bad}
                    with self.assertRaises(ConfigError) as caught:
                        DayFlowPolicy.parse_config(values)
                    self.assertIn(key, str(caught.exception))
                    self.assertNotIn(SECRET, str(caught.exception))
                    self.assertNotIn(URL, str(caught.exception))

    def test_secret_is_not_in_the_representation(self) -> None:
        self.assertNotIn(SECRET, repr(PolicyConfig(url=URL, secret=SECRET)))


if __name__ == "__main__":
    unittest.main()

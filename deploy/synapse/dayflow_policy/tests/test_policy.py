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
from synapse.types import RoomAlias, UserID, create_requester
from synapse.util.clock import Clock
from twisted.internet import defer, task

from dayflow_policy.tests.records import Records
from dayflow_policy import DayFlowPolicy, PolicyConfig

from .device_samples import DEVICE, encrypted

URL = "http://relay:8787/v1/internal/messenger/policy"
SECRET = "canary-policy-secret"
USER = "@a:localhost"
TARGET = "@b:localhost"
ROOM = "!r:localhost"
FOLDER = Path(__file__).resolve().parents[2] / "contract"
CONTRACT = json.loads((FOLDER / "policy-requests.json").read_text())
ANSWERS = json.loads((FOLDER / "policy-answers.json").read_text())
KIND = "my.dayflow.room_kind"
NEW_ROOM = {
    "preset": "private_chat",
    "creation_content": {KIND: "direct"},
    "initial_state": [
        {"type": "m.room.guest_access", "content": {"guest_access": "forbidden"}},
    ],
    "invite": [TARGET],
}

# Arguments as Synapse passes them.
CALLS: dict[str, tuple[str, tuple[Any, ...]]] = {
    "invite": ("user_may_invite", (USER, TARGET, ROOM)),
    "create_room": ("user_may_create_room", (USER, NEW_ROOM)),
    "join_room": ("user_may_join_room", (USER, ROOM, True)),
}
# Refused whatever the relay says. The last values must never leave the homeserver.
NEVER: dict[str, tuple[str, tuple[Any, ...]]] = {
    "create_room_alias": (
        "user_may_create_room_alias",
        (USER, RoomAlias("canary-alias", "localhost")),
    ),
    "publish_room": ("user_may_publish_room", (USER, ROOM)),
    "send_3pid_invite": (
        "user_may_send_3pid_invite",
        (USER, "email", "canary@example.org", ROOM),
    ),
    "create_room": ("user_may_create_room", (USER, {**NEW_ROOM, "name": "canary-room-name"})),
}

Responder = Callable[[], Awaitable[Any]]


class FakeHttpClient:
    def __init__(self, respond: Responder) -> None:
        self.respond = respond
        self.requests: list[tuple[str, Any, Any]] = []

    async def post_json_get_json(self, uri: str, post_json: Any, headers: Any = None) -> Any:
        self.requests.append((uri, post_json, headers))
        return await self.respond()


class FakeHandler:
    def __init__(self) -> None:
        self.delivered: list[dict[str, Any]] = []

    async def send_device_message(
        self, requester: Any, message_type: str, messages: dict[str, Any]
    ) -> None:
        self.delivered.append(messages)


class FakeProfiles:
    async def dispatch_set_profile_field(
        self, *, target_user: Any, requester: Any, field_name: str, new_value: Any
    ) -> None:
        raise AssertionError("a profile was changed")


class FakeKeys:
    async def query_devices(
        self, query_body: Any, timeout: int, from_user_id: str, from_device_id: str | None
    ) -> Any:
        return {"device_keys": {}}

    async def claim_one_time_keys(
        self, query: Any, user: Any, timeout: int | None, always_include_fallback_keys: bool
    ) -> Any:
        return {}

    async def check_cross_signing_setup(self, user_id: str) -> tuple[bool, bool]:
        return True, False

    async def has_different_keys(self, user_id: str, body: Any) -> bool:
        return True

    async def upload_signing_keys_for_user(self, user_id: str, keys: Any) -> Any:
        return {}


NOTHING = object()


class FakeStore:
    def __init__(self) -> None:
        # What a redaction names: an event, NOTHING, or an exception to raise.
        self.found: Any = None
        self.identity: dict[str, Any] = {}

    async def do_users_share_a_room(self, user_id: str, other_user_ids: Any) -> set[str]:
        return set(other_user_ids)

    async def get_e2e_cross_signing_key(self, user_id: str, key_type: str) -> Any:
        return self.identity.get(key_type)

    async def get_event(self, event_id: str, allow_none: bool = False) -> Any:
        assert allow_none
        if isinstance(self.found, BaseException):
            raise self.found
        return None if self.found is NOTHING else self.found

    async def get_rooms_for_local_user_where_membership_is(
        self, user_id: str, membership_list: Any, excluded_rooms: Any = ()
    ) -> list[Any]:
        return []

    async def get_events_sent_by_user_in_room(
        self, user_id: str, room_id: str, limit: int, filter: Any = None
    ) -> list[str]:
        return []

    async def get_events_as_list(self, event_ids: Any) -> list[Any]:
        return []

    async def get_room_version(self, room_id: str) -> Any:
        return SimpleNamespace(updated_redaction_rules=True)

    async def get_local_media_by_user_paginate(
        self, start: int, limit: int, user_id: str
    ) -> tuple[list[Any], int]:
        return [], 0


class FakeMedia:
    async def delete_local_media_ids(self, media_ids: list[str]) -> tuple[list[str], int]:
        return media_ids, len(media_ids)

    async def _apply_media_retention_rules(self) -> None:
        return None


class FakeDeactivation:
    async def deactivate_account(
        self, user_id: str, erase_data: bool, requester: Any, by_admin: bool = False
    ) -> bool:
        return True


class FakePagination:
    async def purge_history_for_rooms_in_range(
        self, min_ms: int | None, max_ms: int | None
    ) -> None:
        return None


class FakePushers:
    async def add_or_update_pusher(
        self,
        user_id: str,
        kind: str,
        app_id: str,
        app_display_name: str,
        device_display_name: str,
        pushkey: str,
        lang: str | None,
        data: dict[str, Any],
    ) -> None:
        return None


class FakeApi:
    def __init__(self, respond: Responder) -> None:
        self.reactor = task.Clock()
        clock = Clock(self.reactor, server_name="localhost")  # type: ignore[arg-type]
        self.handler = FakeHandler()
        self.store = FakeStore()
        self.records = Records()
        self.store.db_pool = self.records.pool  # type: ignore[attr-defined]
        self.run_db_interaction = self.records.run_db_interaction
        self.keys = FakeKeys()
        self._hs = SimpleNamespace(
            get_clock=lambda: clock,
            get_device_message_handler=lambda: self.handler,
            get_datastores=lambda: SimpleNamespace(main=self.store),
            get_pusherpool=lambda: FakePushers(),
            get_profile_handler=FakeProfiles,
            get_e2e_keys_handler=lambda: self.keys,
            get_media_repository=FakeMedia,
            get_deactivate_account_handler=FakeDeactivation,
            get_pagination_handler=FakePagination,
        )
        self.http_client = FakeHttpClient(respond)
        self.callbacks: dict[str, Callable[..., Awaitable[Any]]] = {}
        self.resources: dict[str, Any] = {}

    def register_web_resource(self, path: str, resource: Any) -> None:
        self.resources[path] = resource

    def register_spam_checker_callbacks(self, **callbacks: Callable[..., Awaitable[Any]]) -> None:
        self.callbacks = {**self.callbacks, **callbacks}

    register_third_party_rules_callbacks = register_spam_checker_callbacks

    def run_as_background_process(self, desc: str, func: Any, *args: Any) -> Any:
        return defer.ensureDeferred(func(*args))

    async def sleep(self, seconds: float) -> None:
        await defer.Deferred()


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
    def test_registers_exactly_the_seven_callbacks(self) -> None:
        names = {name for name, _ in (*CALLS.values(), *NEVER.values())}
        self.assertEqual(set(load(replying({})).callbacks), {*names, "check_event_allowed"})

    def test_some_things_are_never_asked_and_never_allowed(self) -> None:
        for action, (name, args) in NEVER.items():
            with self.subTest(action=action):
                api = load(replying({"allow": True}))
                call = api.callbacks[name](*args)
                decision = self.result(defer.ensureDeferred(call))  # type: ignore[arg-type]
                self.assertEqual(decision, Codes.FORBIDDEN)
                self.assertEqual(api.http_client.requests, [])

    def test_answers_the_relay_at_paths_that_no_proxy_opens(self) -> None:
        self.assertEqual(
            list(load(replying({})).resources),
            [
                "/_synapse/dayflow/shared_rooms",
                "/_synapse/dayflow/group_people",
                "/_synapse/dayflow/call_people",
                "/_synapse/dayflow/join_chat",
                "/_synapse/dayflow/erase",
                "/_synapse/dayflow/retention",
            ],
        )

    def test_a_synapse_without_the_private_interface_does_not_start(self) -> None:
        api = FakeApi(replying({"allow": True}))
        api._hs = SimpleNamespace(get_clock=api._hs.get_clock)
        with self.assertRaises(ConfigError):
            DayFlowPolicy(PolicyConfig(url=URL, secret=SECRET), api)  # type: ignore[arg-type]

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
        contract = {e["action"]: e for e in CONTRACT if e["action"] in CALLS}
        self.assertEqual(set(contract), set(CALLS))
        for action, expected in contract.items():
            with self.subTest(action=action):
                api = load(replying(ANSWERS["decision"]))
                self.assertEqual(self.result(start(api, action)), NOT_SPAM)
                self.assertEqual([body for _, body, _ in api.http_client.requests], [expected])

    def test_a_join_without_an_invitation_is_said_to_be_one(self) -> None:
        api = load(replying({"allow": False}))
        call = api.callbacks["user_may_join_room"](USER, ROOM, False)
        self.result(defer.ensureDeferred(call))  # type: ignore[arg-type]
        self.assertIs(api.http_client.requests[0][1]["invited"], False)

    def test_to_device_question_and_answer_match_the_contract(self) -> None:
        [expected] = [entry for entry in CONTRACT if entry["action"] == "send_to_device"]
        api = load(replying(ANSWERS["send_to_device"]))
        messages = {user_id: {"DEVICE": encrypted()} for user_id in expected["targetUserIds"]}
        requester = create_requester(UserID.from_string(expected["userId"]), device_id=DEVICE)
        call = api.handler.send_device_message(requester, "m.room.encrypted", messages)
        self.assertIsNone(self.result(defer.ensureDeferred(call)))  # type: ignore[arg-type]
        self.assertEqual([body for _, body, _ in api.http_client.requests], [expected])
        self.assertEqual(api.handler.delivered, [{TARGET: {"DEVICE": encrypted()}}])

    def test_identity_questions_match_the_contract(self) -> None:
        asked, told = (
            next(entry for entry in CONTRACT if entry["action"] == action)
            for action in ("replace_identity", "identity_outcome")
        )
        replies = iter((ANSWERS["replace_identity"], ANSWERS["identity_outcome"]))

        async def respond() -> Any:
            return next(replies)

        def master(public: str) -> dict[str, Any]:
            return {"keys": {f"ed25519:{public}": public}}

        api = load(respond)
        api.store.identity = {"master": master("B" * 43)}
        body = {"master_key": master(asked["masterKey"])}
        call = api.keys.upload_signing_keys_for_user(asked["userId"], body)
        self.assertEqual(self.result(defer.ensureDeferred(call)), {})
        self.assertEqual([body for _, body, _ in api.http_client.requests], [asked, told])

    def test_sends_the_secret_as_bearer_token_to_the_configured_url(self) -> None:
        api = load(replying({"allow": True}))
        self.result(start(api, "invite"))
        uri, _, headers = api.http_client.requests[0]
        self.assertEqual(uri, URL)
        self.assertEqual(headers, {b"Authorization": [f"Bearer {SECRET}".encode()]})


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

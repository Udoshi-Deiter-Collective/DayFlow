# SPDX-License-Identifier: AGPL-3.0-only
"""The guard for to-device messages, with stand-ins for Synapse's handler and store."""

import asyncio
import unittest
from collections.abc import Collection
from types import SimpleNamespace
from typing import Any

from synapse.handlers.devicemessage import DeviceMessageHandler
from synapse.module_api.errors import ConfigError, SynapseError
from synapse.storage.databases.main import DataStore
from synapse.types import UserID, create_requester
from twisted.internet import defer

from dayflow_policy.to_device import guard_to_device

ANN, BEN, CEM, STRANGER = (f"@{name}:localhost" for name in ("ann", "ben", "cem", "stranger"))
KEYS = {"DEVICE": {"key": "canary-key"}}


class Handler:
    def __init__(self) -> None:
        self.delivered: list[dict[str, Any]] = []

    async def send_device_message(
        self, requester: Any, message_type: str, messages: dict[str, Any]
    ) -> None:
        self.delivered.append(messages)


class Store:
    def __init__(self, shared: Collection[str], error: BaseException | None = None) -> None:
        self.shared = set(shared)
        self.error = error
        self.asked: list[list[str]] = []

    async def do_users_share_a_room(
        self, user_id: str, other_user_ids: Collection[str], exclude_room_id: str | None = None
    ) -> set[str]:
        self.asked.append(list(other_user_ids))
        if self.error:
            raise self.error
        return self.shared & set(other_user_ids)


def api_with(handler: Any, store: Any) -> Any:
    hs = SimpleNamespace(
        get_device_message_handler=lambda: handler,
        get_datastores=lambda: SimpleNamespace(main=store),
    )
    return SimpleNamespace(_hs=hs)


class GuardTest(unittest.TestCase):
    def setUp(self) -> None:
        self.handler = Handler()
        self.questions: list[tuple[str, list[str]]] = []

    def send(self, targets: Collection[str], reply: Any, store: Store) -> Any:
        """What the sender gets: None, or the exception."""

        async def ask(sender: str, asked: list[str]) -> Any:
            self.questions.append((sender, asked))
            value = reply(asked) if callable(reply) else reply
            if isinstance(value, BaseException):
                raise value
            return value

        guard_to_device(api_with(self.handler, store), ask)
        requester = create_requester(UserID.from_string(ANN))
        results: list[Any] = []
        call = self.handler.send_device_message(
            requester, "m.room.encrypted", {target: KEYS for target in targets}
        )
        defer.ensureDeferred(call).addBoth(results.append)  # type: ignore[arg-type]
        self.assertEqual(len(results), 1)
        return getattr(results[0], "value", results[0])

    def test_reaches_only_those_who_share_a_room_and_are_named(self) -> None:
        result = self.send([BEN, CEM, STRANGER], {"deliverTo": [BEN]}, Store([BEN, CEM]))
        self.assertIsNone(result)
        self.assertEqual(self.questions, [(ANN, [BEN, CEM])])
        self.assertEqual(self.handler.delivered, [{BEN: KEYS}])

    def test_reaches_own_devices_without_asking(self) -> None:
        self.assertIsNone(self.send([ANN], RuntimeError("down"), Store([], RuntimeError("down"))))
        self.assertEqual(self.questions, [])
        self.assertEqual(self.handler.delivered, [{ANN: KEYS}])

    def test_a_refusal_looks_like_a_delivery(self) -> None:
        self.assertIsNone(self.send([ANN, BEN], {"deliverTo": []}, Store([BEN])))
        self.assertEqual(self.handler.delivered, [{ANN: KEYS}])

    def test_strangers_are_never_asked_about(self) -> None:
        self.assertIsNone(self.send([STRANGER], {"deliverTo": [STRANGER]}, Store([BEN])))
        self.assertEqual(self.questions, [])
        self.assertEqual(self.handler.delivered, [{}])

    def test_a_name_that_was_not_asked_for_is_ignored(self) -> None:
        self.send([BEN, STRANGER], {"deliverTo": [BEN, STRANGER, CEM]}, Store([BEN]))
        self.assertEqual(self.handler.delivered, [{BEN: KEYS}])

    def test_asks_in_groups_of_one_hundred(self) -> None:
        people = [f"@p{number:03}:localhost" for number in range(250)]
        self.send(people, lambda asked: {"deliverTo": asked[1:]}, Store(people))
        self.assertEqual([len(asked) for _, asked in self.questions], [100, 100, 50])
        self.assertEqual(sorted(name for _, asked in self.questions for name in asked), people)
        self.assertEqual(len(self.handler.delivered[0]), 247)

    def assert_retry(self, result: Any) -> None:
        self.assertIsInstance(result, SynapseError)
        self.assertEqual((result.code, result.errcode), (503, "M_UNKNOWN"))
        for private in (ANN, BEN, "canary"):
            self.assertNotIn(private, f"{result} {result.error_dict(None)}")
        self.assertIsNone(result.__cause__)
        self.assertEqual(self.handler.delivered, [])

    def test_without_a_clear_answer_nothing_is_delivered_to_anyone(self) -> None:
        leaky = f"canary {ANN} {BEN}"
        for reply in (
            *(RuntimeError(leaky), OSError(leaky), defer.TimeoutError(leaky)),
            *(defer.CancelledError(), asyncio.CancelledError()),
            *(None, [], "x", {}, {"allow": True}, {"deliverTo": None}, {"deliverTo": BEN}),
            *({"deliverTo": {BEN: True}}, {"deliverTo": [BEN, 7]}, {"deliverTo": [[BEN]]}),
        ):
            with self.subTest(reply=repr(reply)), self.assertLogs("dayflow_policy") as logs:
                self.setUp()
                self.assert_retry(self.send([ANN, BEN], reply, Store([BEN])))
                self.assertRegex(
                    logs.output[0],
                    r"Policy check failed, denied: action=send_to_device error=[A-Za-z]+$",
                )
                self.assertIsNone(logs.records[0].exc_info)

    def test_a_failure_in_a_later_group_stops_the_first_as_well(self) -> None:
        people = [f"@p{number:03}:localhost" for number in range(150)]
        with self.assertLogs("dayflow_policy"):
            result = self.send(
                people,
                lambda asked: {"deliverTo": asked} if len(asked) == 100 else RuntimeError("x"),
                Store(people),
            )
        self.assert_retry(result)

    def test_a_failing_room_lookup_delivers_nothing(self) -> None:
        with self.assertLogs("dayflow_policy"):
            result = self.send([ANN, BEN], {"deliverTo": [BEN]}, Store([BEN], RuntimeError(BEN)))
        self.assert_retry(result)
        self.assertEqual(self.questions, [])

    def test_a_refusal_is_not_logged(self) -> None:
        with self.assertNoLogs("dayflow_policy"):
            self.send([BEN], {"deliverTo": []}, Store([BEN]))

    def test_messages_in_another_form_are_refused(self) -> None:
        async def ask(_sender: str, _asked: list[str]) -> Any:
            return {"deliverTo": [BEN]}

        guard_to_device(api_with(self.handler, Store([BEN])), ask)
        for odd in ([BEN], BEN, None, 7):
            results: list[Any] = []
            call = self.handler.send_device_message(
                create_requester(UserID.from_string(ANN)),
                "m.x",
                odd,  # type: ignore[arg-type]
            )
            defer.ensureDeferred(call).addBoth(results.append)  # type: ignore[arg-type]
            self.assertEqual(results[0].value.code, 400)
        self.assertEqual(self.handler.delivered, [])


class StartTest(unittest.TestCase):
    """A Synapse that has changed its private interface must not start with this module."""

    async def ask(self, _sender: str, _asked: list[str]) -> Any:
        return None

    def refuse(self, api: Any) -> None:
        with self.assertRaises(ConfigError):
            guard_to_device(api, self.ask)

    def test_the_pinned_synapse_has_what_the_guard_needs(self) -> None:
        handler = object.__new__(DeviceMessageHandler)
        guard_to_device(api_with(handler, object.__new__(DataStore)), self.ask)
        self.assertIn("send_device_message", vars(handler))

    def test_missing_parts(self) -> None:
        self.refuse(api_with(object(), Store([])))
        self.refuse(api_with(Handler(), object()))
        self.refuse(SimpleNamespace(_hs=SimpleNamespace()))
        self.refuse(SimpleNamespace())
        self.refuse(api_with(SimpleNamespace(send_device_message=None), Store([])))

    def test_changed_parts(self) -> None:
        async def fewer(requester: Any, messages: Any) -> None: ...
        async def more(requester: Any, message_type: str, messages: Any, extra: Any) -> None: ...
        async def renamed(sender: Any, message_type: str, messages: Any) -> None: ...
        def blocking(requester: Any, message_type: str, messages: Any) -> None: ...

        for method in (fewer, more, renamed, blocking):
            with self.subTest(method=method.__name__):
                self.refuse(api_with(SimpleNamespace(send_device_message=method), Store([])))

        async def turned(other_user_ids: Any, user_id: str) -> set[str]:
            return set()

        self.refuse(api_with(Handler(), SimpleNamespace(do_users_share_a_room=turned)))


if __name__ == "__main__":
    unittest.main()

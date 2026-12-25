# SPDX-License-Identifier: AGPL-3.0-only
"""What the relay learns about the rooms of two people, with stand-ins for Synapse's store."""

import json
import unittest
from collections.abc import Mapping
from io import BytesIO
from types import SimpleNamespace
from typing import Any

from synapse.module_api.errors import ConfigError, SynapseError
from synapse.storage.databases.main import DataStore
from twisted.internet import defer
from twisted.web.http_headers import Headers

from dayflow_policy.private_api import checked_method
from dayflow_policy.shared_rooms import CREATE, MEMBER, SharedRooms

from .test_policy import FOLDER, SECRET

CONTRACT = json.loads((FOLDER / "shared-rooms.json").read_text())
ANN, BEN, CEM = (f"@{name}:localhost" for name in "abc")
KIND = "my.dayflow.room_kind"
# Memberships by room. The inviter of an open invitation is Cem, unless the room is named here.
ROOMS: Mapping[str, Mapping[str, str]] = {
    "!joined:localhost": {ANN: "join", BEN: "join", CEM: "invite"},
    "!invited:localhost": {ANN: "invite", BEN: "join", CEM: "join"},
}
FROM_BEN = "!from-ben:localhost"


class Store:
    def __init__(self, rooms: Mapping[str, Mapping[str, str]], error: Any = None) -> None:
        self.rooms = rooms
        self.error = error

    async def get_rooms_for_local_user_where_membership_is(
        self, user_id: str, membership_list: Any, excluded_rooms: Any = ()
    ) -> list[Any]:
        if self.error:
            raise self.error
        return [
            SimpleNamespace(
                room_id=room_id,
                membership=members[user_id],
                sender=BEN if room_id == FROM_BEN else CEM,
            )
            for room_id, members in self.rooms.items()
            if members.get(user_id) in membership_list
        ]


class Api:
    def __init__(self, store: Any, kind: Any = "group") -> None:
        self.kind = kind
        self.store = store
        self._hs = SimpleNamespace(
            get_clock=lambda: None, get_datastores=lambda: SimpleNamespace(main=store)
        )

    def is_mine(self, name: str) -> bool:
        return name.endswith(":localhost")

    async def get_room_state(self, room_id: str, event_filter: Any) -> Any:
        assert set(event_filter) == {(CREATE, ""), (MEMBER, None)}
        members = {
            (MEMBER, name): SimpleNamespace(content={"membership": membership})
            for name, membership in self.store.rooms[room_id].items()
        }
        create = {} if self.kind is None else {KIND: self.kind}
        return {(CREATE, ""): SimpleNamespace(content=create), **members}


def ask(api: Api, body: Any, headers: Any = None) -> Any:
    """The answer, or the error."""
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    given = {b"Authorization": [f"Bearer {SECRET}".encode()]} if headers is None else headers
    request = SimpleNamespace(
        requestHeaders=Headers(given), content=BytesIO(raw), method=b"POST", uri=b"/x"
    )
    results: list[Any] = []
    call = SharedRooms(api, SECRET)._async_render_POST(request)  # type: ignore[arg-type]
    defer.ensureDeferred(call).addBoth(results.append)
    [result] = results
    return getattr(result, "value", result)


class SharedRoomsTest(unittest.TestCase):
    def rooms(self, rooms: Mapping[str, Mapping[str, str]], **options: Any) -> list[str]:
        status, answer = ask(Api(Store(rooms), **options), CONTRACT["request"])
        self.assertEqual(status, 200)
        return [room["roomId"] for room in answer["rooms"]]

    def test_question_and_answer_match_the_contract(self) -> None:
        self.assertEqual(ask(Api(Store(ROOMS)), CONTRACT["request"]), (200, CONTRACT["answer"]))

    def test_names_every_room_that_holds_both_and_no_other(self) -> None:
        both = {
            f"!{ann}-{ben}:localhost": {ANN: ann, BEN: ben}
            for ann in ("join", "invite")
            for ben in ("join", "invite")
        }
        others = {
            "!ann:localhost": {ANN: "join", CEM: "join"},
            "!ben:localhost": {BEN: "join", CEM: "join"},
            "!ann-left:localhost": {ANN: "leave", BEN: "join"},
            "!ben-left:localhost": {ANN: "join", BEN: "leave"},
            "!of-cem:localhost": {ANN: "invite", BEN: "leave", CEM: "join"},
        }
        self.assertEqual(self.rooms({**others, **both}), list(both))

    def test_names_an_invitation_whose_sender_has_left(self) -> None:
        self.assertEqual(self.rooms({FROM_BEN: {ANN: "invite", BEN: "leave"}}), [FROM_BEN])
        self.assertEqual(self.rooms({FROM_BEN: {ANN: "join", BEN: "leave"}}), [])

    def test_leaves_out_who_is_gone_and_a_kind_it_does_not_know(self) -> None:
        store = Store({"!r:localhost": {ANN: "join", BEN: "join", CEM: "leave"}})
        for kind in (None, "space", ["direct"]):
            with self.subTest(kind=kind):
                _, answer = ask(Api(store, kind=kind), CONTRACT["request"])
                [room] = answer["rooms"]
                self.assertIsNone(room["kind"])
                self.assertEqual([m["userId"] for m in room["members"]], [ANN, BEN])

    def test_refuses_everyone_without_the_secret(self) -> None:
        good = f"Bearer {SECRET}".encode()
        for values in ([], [b""], [b"Bearer "], [good + b"x"], [good[:-1]], [good, good]):
            with self.subTest(values=len(values)):
                error = ask(Api(Store(ROOMS)), CONTRACT["request"], {b"Authorization": values})
                self.assertIsInstance(error, SynapseError)
                self.assertEqual(error.code, 401)
                self.assertNotIn(SECRET, str(error))

    def test_refuses_odd_questions(self) -> None:
        for body in (
            b"",
            b"HEY",
            [],
            {},
            {"userId": ANN},
            {"userId": ANN, "otherUserId": ANN},
            {"userId": ANN, "otherUserId": "@b:elsewhere"},
            {"userId": ANN, "otherUserId": None},
            {"userId": [ANN], "otherUserId": BEN},
            {"userId": ANN, "otherUserId": BEN, "more": 1},
        ):
            with self.subTest(body=body):
                error = ask(Api(Store(ROOMS)), body)
                self.assertIsInstance(error, SynapseError)
                self.assertEqual(error.code, 400)

    # An empty list would end the relay's work with nothing done.
    def test_a_failure_is_no_empty_list_and_is_logged_without_identifiers(self) -> None:
        store = Store(ROOMS, RuntimeError(f"{ANN} {BEN} !joined:localhost"))
        with self.assertLogs("dayflow_policy", "DEBUG") as logs:
            error = ask(Api(store), CONTRACT["request"])
        self.assertEqual(error.code, 503)
        output = "\n".join(logs.output) + str(error)
        self.assertIn("RuntimeError", output)
        for private in (ANN, BEN, "!joined"):
            self.assertNotIn(private, output)

    def test_needs_the_method_of_the_pinned_synapse(self) -> None:
        name = "get_rooms_for_local_user_where_membership_is"
        checked_method(DataStore.__new__(DataStore), name, ("user_id", "membership_list"))
        with self.assertRaises(ConfigError):
            SharedRooms(Api(object()), SECRET)  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()

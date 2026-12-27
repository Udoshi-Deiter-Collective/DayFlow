# SPDX-License-Identifier: AGPL-3.0-only
"""Accepting invitations for the people of a chat, with stand-ins for Synapse."""

import json
import unittest
from io import BytesIO
from types import SimpleNamespace
from typing import Any

from synapse.module_api.errors import SynapseError
from twisted.internet import defer
from twisted.web.http_headers import Headers

from dayflow_policy.join_chat import JoinChat

from .test_policy import SECRET
from .test_shared_rooms import ANN, BEN, CEM, Api, Store

ROOM = "!chat:dayflow.test"


class Joining(Api):
    def __init__(self, store: Store) -> None:
        super().__init__(store)
        self.joined: list[tuple[str, str]] = []

    async def update_room_membership(self, *, sender, target, room_id, new_membership):
        assert sender == target and new_membership == "join"
        self.joined.append((target, room_id))


def ask(api: Any, body: Any, token: str = SECRET) -> Any:
    """The answer, or the error."""
    request = SimpleNamespace(
        content=BytesIO(json.dumps(body).encode()),
        requestHeaders=Headers({b"Authorization": [f"Bearer {token}".encode()]}),
    )
    answers: list[Any] = []
    defer.ensureDeferred(JoinChat(api, SECRET)._async_render_POST(request)).addBoth(answers.append)
    return answers[0]


class JoinChatTest(unittest.TestCase):
    def test_accepts_only_open_invitations(self) -> None:
        api = Joining(Store({ROOM: {ANN: "join", BEN: "invite"}}))
        answer = ask(api, {"roomId": ROOM, "userIds": [ANN, BEN, CEM]})
        self.assertEqual(answer, (200, {}))
        self.assertEqual(api.joined, [(BEN, ROOM)])

    def test_refuses_without_the_secret(self) -> None:
        api = Joining(Store({ROOM: {BEN: "invite"}}))
        answer = ask(api, {"roomId": ROOM, "userIds": [BEN]}, "wrong")
        self.assertIsInstance(answer.value, SynapseError)
        self.assertEqual(answer.value.code, 401)
        self.assertEqual(api.joined, [])

    def test_refuses_someone_from_elsewhere(self) -> None:
        api = Joining(Store({}))
        answer = ask(api, {"roomId": ROOM, "userIds": ["@eve:elsewhere.example"]})
        self.assertEqual(answer.value.code, 400)


if __name__ == "__main__":
    unittest.main()

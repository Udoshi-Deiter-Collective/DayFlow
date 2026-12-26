# SPDX-License-Identifier: AGPL-3.0-only
"""Who is in the room of a call, with stand-ins for Synapse's store."""

import json
import unittest
from collections.abc import Mapping
from io import BytesIO
from types import SimpleNamespace
from typing import Any

from synapse.module_api.errors import ConfigError, SynapseError
from twisted.internet import defer
from twisted.web.http_headers import Headers

from dayflow_policy.call_people import CallPeople

from .test_policy import FOLDER, SECRET
from .test_shared_rooms import ANN, BEN, CEM, Api, Store

CONTRACT = json.loads((FOLDER / "call-people.json").read_text())
QUESTION = CONTRACT["request"]
GROUP = QUESTION["roomId"]
REFUSAL = (200, CONTRACT["refusal"])
ROOMS: Mapping[str, Mapping[str, str]] = {GROUP: {BEN: "join", ANN: "join", CEM: "invite"}}


def ask(api: Api, body: Any, headers: Any = None) -> Any:
    """The answer, or the error."""
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    given = {b"Authorization": [f"Bearer {SECRET}".encode()]} if headers is None else headers
    request = SimpleNamespace(
        requestHeaders=Headers(given), content=BytesIO(raw), method=b"POST", uri=b"/x"
    )
    results: list[Any] = []
    call = CallPeople(api, SECRET)._async_render_POST(request)  # type: ignore[arg-type]
    defer.ensureDeferred(call).addBoth(results.append)
    [result] = results
    return getattr(result, "value", result)


class CallPeopleTest(unittest.TestCase):
    def test_names_who_has_joined_or_is_invited(self) -> None:
        self.assertEqual(ask(Api(Store(ROOMS)), QUESTION), (200, CONTRACT["answer"]))

    def test_leaves_out_who_is_gone(self) -> None:
        store = Store({GROUP: {ANN: "join", BEN: "leave", CEM: "ban"}})
        only_ann = {"kind": "group", "members": [{"userId": ANN, "membership": "join"}]}
        self.assertEqual(ask(Api(store), QUESTION), (200, {"room": only_ann}))

    def test_answers_for_a_direct_chat_too(self) -> None:
        status, answer = ask(Api(Store(ROOMS), kind="direct"), QUESTION)
        self.assertEqual((status, answer["room"]["kind"]), (200, "direct"))

    def test_tells_nothing_to_anyone_who_has_not_joined(self) -> None:
        for membership in ("invite", "leave", "ban", None):
            with self.subTest(membership=membership):
                me = {} if membership is None else {ANN: membership}
                store = Store({GROUP: {**me, BEN: "join"}})
                self.assertEqual(ask(Api(store), QUESTION), REFUSAL)

    def test_answers_the_same_for_other_kinds_and_rooms_that_do_not_exist(self) -> None:
        for kind in ("space", ["group"], None):
            with self.subTest(kind=kind):
                self.assertEqual(ask(Api(Store(ROOMS), kind=kind), QUESTION), REFUSAL)
        for room_id in ("!other:localhost", "", "x", "\x00"):
            with self.subTest(room_id=room_id):
                self.assertEqual(
                    ask(Api(Store(ROOMS)), {**QUESTION, "roomId": room_id}), REFUSAL
                )

    def test_refuses_everyone_without_the_secret(self) -> None:
        good = f"Bearer {SECRET}".encode()
        for values in ([], [b""], [b"Bearer "], [good + b"x"], [good[:-1]], [good, good]):
            with self.subTest(values=len(values)):
                error = ask(Api(Store(ROOMS)), QUESTION, {b"Authorization": values})
                self.assertIsInstance(error, SynapseError)
                self.assertEqual(error.code, 401)
                self.assertNotIn(SECRET, str(error))

    def test_refuses_odd_questions(self) -> None:
        for body in (
            b"HEY",
            [],
            {},
            {"userId": ANN},
            {"userId": "@a:elsewhere", "roomId": GROUP},
            {"userId": [ANN], "roomId": GROUP},
            {"userId": ANN, "roomId": None},
            {**QUESTION, "more": 1},
        ):
            with self.subTest(body=body):
                error = ask(Api(Store(ROOMS)), body)
                self.assertIsInstance(error, SynapseError)
                self.assertEqual(error.code, 400)

    def test_a_failure_is_no_refusal_and_is_logged_without_identifiers(self) -> None:
        store = Store(ROOMS, RuntimeError(f"{ANN} {GROUP}"))
        with self.assertLogs("dayflow_policy", "DEBUG") as logs:
            error = ask(Api(store), QUESTION)
        self.assertEqual(error.code, 503)
        output = "\n".join(logs.output) + str(error)
        self.assertIn("RuntimeError", output)
        for private in (ANN, GROUP):
            self.assertNotIn(private, output)

    def test_needs_the_method_of_the_pinned_synapse(self) -> None:
        with self.assertRaises(ConfigError):
            CallPeople(Api(object()), SECRET)  # type: ignore[arg-type]


if __name__ == "__main__":
    unittest.main()

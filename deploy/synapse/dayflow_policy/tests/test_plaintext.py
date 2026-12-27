# SPDX-License-Identifier: AGPL-3.0-only
"""Plaintext mode: which readable events a room may carry, and that the default still refuses them."""

from typing import Any

from twisted.internet import defer

from dayflow_policy import DayFlowPolicy, PolicyConfig
from dayflow_policy.tests.test_events import ANN, BEN, DIRECT, EventTestCase, make
from dayflow_policy.tests.test_policy import SECRET, URL, FakeApi, replying

TEXT = {"msgtype": "m.text", "body": "canary"}
FILE = {
    "msgtype": "m.file",
    "body": "canary.pdf",
    "url": "mxc://localhost/abc",
    "info": {"mimetype": "application/pdf", "size": 3},
}
REACTION = {"m.relates_to": {"rel_type": "m.annotation", "event_id": "$x", "key": "👍"}}


def load_plain(allow: bool = True, plaintext: bool = True) -> FakeApi:
    api = FakeApi(replying({"allow": allow}))
    DayFlowPolicy(PolicyConfig(url=URL, secret=SECRET, plaintext=plaintext), api)  # type: ignore[arg-type]
    return api


class PlaintextTest(EventTestCase):
    def decide(self, event_type: str, content: Any, **load: bool) -> tuple[bool, int]:
        api = load_plain(**load)
        plain = {k: v for k, v in DIRECT.items() if k != ("m.room.encryption", "")}
        allowed, _ = self.ask(api, make(event_type, ANN, content), plain)
        return allowed, len(api.http_client.requests)

    def test_readable_messages_and_reactions_are_for_the_relay_to_decide(self) -> None:
        for event_type, content in (
            ("m.room.message", TEXT),
            ("m.room.message", {**TEXT, "my.dayflow.no_preview": True}),
            ("m.room.message", FILE),
            ("m.room.message", {**FILE, "msgtype": "m.image", "filename": "a.png"}),
            ("m.room.message", {**FILE, "msgtype": "m.audio"}),
            ("m.room.message", {**FILE, "msgtype": "m.video"}),
            ("m.reaction", REACTION),
        ):
            with self.subTest(content=content):
                self.assertEqual(self.decide(event_type, content), (True, 1))
                self.assertEqual(self.decide(event_type, content, allow=False), (False, 1))

    def test_a_room_that_is_encrypted_takes_no_readable_message(self) -> None:
        sealed = {**DIRECT, ("m.room.encryption", ""): make("m.room.encryption", ANN, {}, "")}
        api = load_plain()
        allowed, _ = self.ask(api, make("m.room.message", ANN, TEXT), sealed)
        self.assertEqual((allowed, len(api.http_client.requests)), (False, 0))
        allowed, _ = self.ask(api, make("m.reaction", ANN, REACTION), sealed)
        self.assertIs(allowed, True)

    def test_without_the_switch_they_are_refused_and_the_relay_is_not_asked(self) -> None:
        for event_type, content in (("m.room.message", TEXT), ("m.reaction", REACTION)):
            self.assertEqual(self.decide(event_type, content, plaintext=False), (False, 0))

    def test_other_forms_are_refused(self) -> None:
        for event_type, content in (
            ("m.room.message", {"msgtype": "m.text"}),
            ("m.room.message", {**TEXT, "my.dayflow.no_preview": "text"}),
            ("m.room.message", {**TEXT, "formatted_body": "<b>x</b>", "format": "org.matrix.custom.html"}),
            ("m.room.message", {**TEXT, "url": "mxc://localhost/abc"}),
            ("m.room.message", {**TEXT, "body": 1}),
            ("m.room.message", {"msgtype": "m.emote", "body": "x"}),
            ("m.room.message", {**FILE, "url": "https://example.com/x"}),
            ("m.room.message", {"msgtype": "m.file", "body": "x"}),
            ("m.room.message", {**FILE, "info": {"thumbnail_url": "https://example.com/x"}}),
            ("m.reaction", {}),
            ("m.reaction", {**REACTION, "body": "x"}),
            ("m.reaction", {"m.relates_to": {**REACTION["m.relates_to"], "key": "x" * 17}}),
            ("m.reaction", {"m.relates_to": {**REACTION["m.relates_to"], "rel_type": "m.replace"}}),
            ("m.sticker", TEXT),
        ):
            with self.subTest(content=content):
                self.assertEqual(self.decide(event_type, content), (False, 0))

    def test_one_takes_back_only_ones_own_message_or_reaction(self) -> None:
        for target_type in ("m.room.message", "m.reaction", "m.room.encrypted"):
            for sender, expected in ((ANN, True), (BEN, False)):
                api = load_plain()
                api.store.found = make(target_type, sender, TEXT)
                event = make("m.room.redaction", ANN, {"redacts": "$x"})
                allowed, _ = self.ask(api, event, DIRECT)
                self.assertEqual(allowed, expected, (target_type, sender))

    def test_with_the_switch_turned_off_again_one_can_still_take_back_what_was_sent(self) -> None:
        for target_type in ("m.room.message", "m.reaction"):
            api = load_plain(plaintext=False)
            api.store.found = make(target_type, ANN, TEXT)
            allowed, _ = self.ask(api, make("m.room.redaction", ANN, {"redacts": "$x"}), DIRECT)
            self.assertIs(allowed, True, target_type)


del EventTestCase  # so that unittest does not collect the imported base a second time

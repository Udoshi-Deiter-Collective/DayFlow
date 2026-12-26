# SPDX-License-Identifier: AGPL-3.0-only
"""What the module says about each room event. The events are real ones of the pinned Synapse."""

import json
import unittest
from collections.abc import Iterable
from typing import Any

from synapse.api.room_versions import KNOWN_ROOM_VERSIONS
from synapse.config.server import DEFAULT_ROOM_VERSION
from synapse.events import EventBase, make_event_from_dict
from twisted.internet import defer

from dayflow_policy.tests.test_policy import CONTRACT, NOTHING, SECRET, FakeApi, load, raising, replying

ANN, BEN, CEM = (f"@u{letter * 32}:localhost" for letter in "abc")
ROOM = "!room:localhost"
KIND = "my.dayflow.room_kind"
MEGOLM = "m.megolm.v1.aes-sha2"
VERSION = KNOWN_ROOM_VERSIONS[DEFAULT_ROOM_VERSION]
ENCRYPTED_TYPE = "m.room.encrypted"
ENCRYPTED = {"algorithm": MEGOLM, "ciphertext": "canary-ciphertext"}
# As Synapse writes them for a private_chat.
POWER_LEVELS = {
    "users": {},
    "users_default": 0,
    "events": {"m.room.power_levels": 100, "m.room.encryption": 100},
    **{"events_default": 0, "state_default": 50, "ban": 50, "kick": 50, "redact": 50},
    **{"invite": 0, "historical": 100},
}
FIXED = {
    "m.room.power_levels": POWER_LEVELS,
    "m.room.join_rules": {"join_rule": "invite"},
    "m.room.history_visibility": {"history_visibility": "shared"},
    "m.room.guest_access": {"guest_access": "forbidden"},
    "m.room.encryption": {"algorithm": MEGOLM},
}
State = dict[tuple[str, str], EventBase]


def make(event_type: str, sender: str, content: Any, state_key: str | None = None) -> EventBase:
    fields: dict[str, Any] = {
        **{"type": event_type, "sender": sender, "content": content},
        **{"auth_events": [], "prev_events": [], "depth": 1, "origin_server_ts": 1},
        **{"hashes": {"sha256": "x"}, "signatures": {}},
        # In this room version the create event has no room ID: the room is named after it.
        **({} if (event_type, state_key) == ("m.room.create", "") else {"room_id": ROOM}),
        **({} if state_key is None else {"state_key": state_key}),
    }
    return make_event_from_dict(fields, VERSION)


def member(sender: str, membership: str, target: str | None = None, **more: Any) -> EventBase:
    return make(
        "m.room.member", sender, {"membership": membership, **more}, target if target else sender
    )


def state_of(events: Iterable[EventBase]) -> State:
    return {(event.type, event.state_key): event for event in events}


def room(kind: str | None, *members: EventBase, creator: str = ANN, fixed: bool = True) -> State:
    content = {"room_version": DEFAULT_ROOM_VERSION, **({KIND: kind} if kind else {})}
    parts = [make(name, creator, value, "") for name, value in FIXED.items()] if fixed else []
    return state_of([make("m.room.create", creator, content, ""), *members, *parts])


BOTH = (member(ANN, "join"), member(BEN, "join"))
DIRECT = room("direct", *BOTH)
GROUP = room("group", *BOTH)


class EventTestCase(unittest.TestCase):
    def ask(self, api: FakeApi, event: EventBase, state: State) -> Any:
        results: list[Any] = []
        if api.store.found is None:
            # Unless a test says otherwise, a redaction names the sender's own message.
            api.store.found = make(ENCRYPTED_TYPE, event.sender, ENCRYPTED)
        call = api.callbacks["check_event_allowed"](event, state)
        defer.ensureDeferred(call).addBoth(results.append)  # type: ignore[arg-type]
        self.assertEqual(len(results), 1, "no decision yet")
        return results[0]

    def assert_local(self, expected: bool, event: EventBase, state: State) -> None:
        """Decided without the relay, whatever it would say."""
        for reply in (replying({"allow": True}), replying({"allow": False})):
            api = load(reply)
            self.assertEqual(self.ask(api, event, state), (expected, None))
            self.assertEqual(api.http_client.requests, [])

    def refuse(self, event: EventBase, state: State) -> None:
        self.assert_local(False, event, state)

    def assert_asked(self, event: EventBase, state: State, **expected: Any) -> None:
        """The relay decides, and it is asked this."""
        for allow in (True, False):
            api = load(replying({"allow": allow}))
            self.assertEqual(self.ask(api, event, state), (allow, None))
            [(_, body, _)] = api.http_client.requests
            self.assertEqual(body, {**body, **expected})
            self.assertEqual((body["action"], body["eventType"]), ("send_event", event.type))
            self.assertEqual((body["userId"], body["roomId"]), (event.sender, ROOM))
            self.assertNotIn("canary", json.dumps(body))


def names(*people: tuple[str, str]) -> list[dict[str, str]]:
    return [{"userId": user_id, "membership": membership} for user_id, membership in people]


class LeaveTest(EventTestCase):
    def test_leaving_needs_no_relay_and_no_kind(self) -> None:
        for state in (DIRECT, GROUP, room(None, *BOTH), {}):
            self.assert_local(True, member(BEN, "leave"), state)
        self.assert_local(True, member(BEN, "leave", displayname="u" + "b" * 32), GROUP)
        # Also the rejection of an invitation, and from a room that is too large.
        self.assert_local(True, member(CEM, "leave"), room("group", member(ANN, "invite", CEM)))
        crowd = [member(f"@p{number}:localhost", "join") for number in range(150)]
        self.assert_local(True, member(BEN, "leave"), room("group", *BOTH, *crowd))

    def test_leaving_works_while_the_relay_is_down(self) -> None:
        api = load(raising(OSError("down")))
        self.assertEqual(self.ask(api, member(BEN, "leave"), DIRECT), (True, None))

    def test_a_leave_carries_no_text(self) -> None:
        for extra in (
            {"reason": "HEY"},
            {"avatar_url": "mxc://x/y"},
            {"my.custom": "HEY"},
            {"displayname": "HEY"},
            {"displayname": "u" + "a" * 32},
        ):
            self.refuse(member(BEN, "leave", **extra), GROUP)


class CreationTest(EventTestCase):
    def test_the_create_event(self) -> None:
        good = {KIND: "group", "room_version": DEFAULT_ROOM_VERSION}
        self.assert_local(True, make("m.room.create", ANN, good, ""), {})
        self.refuse(make("m.room.create", ANN, good, ""), GROUP)
        self.refuse(make("m.room.create", ANN, good, "x"), {})
        self.refuse(make("m.room.create", ANN, good), {})
        for bad in ({"room_version": "12"}, {**good, KIND: "x"}, {**good, "type": "m.space"}):
            self.refuse(make("m.room.create", ANN, bad, ""), {})

    def test_a_new_room_is_built_without_the_relay(self) -> None:
        state = room("direct", fixed=False)
        self.assert_local(True, member(ANN, "join", displayname="u" + "a" * 32), state)
        state = room("direct", member(ANN, "join"), fixed=False)
        for name, content in FIXED.items():
            event = make(name, ANN, content, "")
            self.assert_local(True, event, state)
            state = {**state, (name, ""): event}

    def test_only_the_creator_joins_an_empty_room(self) -> None:
        self.refuse(member(BEN, "join"), room("direct", fixed=False))
        # The creator has left. Coming back would need an invitation.
        self.refuse(member(ANN, "join"), room("group", member(ANN, "leave"), member(BEN, "join")))
        self.refuse(member(ANN, "join"), room("group", member(ANN, "leave"), fixed=False))
        self.refuse(member(ANN, "join", reason="HEY"), room("direct", fixed=False))

    def test_state_is_set_once_by_the_creator_with_a_valid_value(self) -> None:
        for name, content in FIXED.items():
            missing = {key: value for key, value in GROUP.items() if key != (name, "")}
            with self.subTest(type=name):
                self.assert_local(True, make(name, ANN, content, ""), missing)
                self.refuse(make(name, ANN, content, ""), GROUP)
                self.refuse(make(name, BEN, content, ""), missing)
                self.refuse(make(name, ANN, content, "x"), missing)
                self.refuse(make(name, ANN, content), missing)
                self.refuse(make(name, ANN, {**content, "x": "HEY"}, ""), missing)
                self.refuse(make(name, ANN, {}, ""), missing)
        for name, content in (
            ("m.room.join_rules", {"join_rule": "public"}),
            ("m.room.guest_access", {"guest_access": "can_join"}),
            ("m.room.history_visibility", {"history_visibility": "world_readable"}),
            ("m.room.encryption", {"algorithm": "bogus"}),
            ("m.room.power_levels", {**POWER_LEVELS, "users": {BEN: 100}}),
        ):
            missing = {key: value for key, value in GROUP.items() if key != (name, "")}
            self.refuse(make(name, ANN, content, ""), missing)


class MembershipTest(EventTestCase):
    def test_an_invitation_is_for_the_relay_to_decide(self) -> None:
        for content in ({}, {"displayname": "u" + "c" * 32}, {"is_direct": True}):
            self.assert_asked(
                member(ANN, "invite", CEM, **content),
                GROUP,
                membership="invite",
                targetUserId=CEM,
                roomKind="group",
                members=names((ANN, "join"), (BEN, "join")),
            )

    def test_people_who_left_do_not_count_as_members(self) -> None:
        state = room("group", *BOTH, member(CEM, "leave"))
        people = names((ANN, "join"), (BEN, "join"))
        self.assert_asked(member(BEN, "invite", CEM), state, targetUserId=CEM, members=people)

    def test_a_member_cannot_be_invited_again(self) -> None:
        self.refuse(member(ANN, "invite", BEN), GROUP)
        self.refuse(member(BEN, "invite", CEM), room("group", *BOTH, member(ANN, "invite", CEM)))

    def test_an_invitation_carries_no_text(self) -> None:
        for extra in ({"reason": "HEY"}, {"displayname": "u" + "a" * 32}, {"avatar_url": "mxc:"}):
            self.refuse(member(ANN, "invite", CEM, **extra), GROUP)

    def test_a_join_names_the_person_who_invited(self) -> None:
        state = room("group", *BOTH, member(BEN, "invite", CEM))
        self.assert_asked(
            member(CEM, "join"),
            state,
            membership="join",
            inviterUserId=BEN,
            members=names((ANN, "join"), (BEN, "join"), (CEM, "invite")),
        )
        self.refuse(member(CEM, "join", displayname="HEY"), state)

    def test_a_join_needs_an_open_invitation(self) -> None:
        self.refuse(member(CEM, "join"), GROUP)
        self.refuse(member(CEM, "join"), room("group", *BOTH, member(CEM, "leave")))
        self.refuse(member(BEN, "join"), GROUP)
        self.refuse(member(ANN, "join", CEM), room("group", *BOTH, member(ANN, "invite", CEM)))

    def test_only_the_creator_of_a_group_removes_people(self) -> None:
        state = room("group", *BOTH, member(ANN, "invite", CEM))
        self.assert_local(True, member(ANN, "leave", BEN), state)
        self.assert_local(True, member(ANN, "leave", CEM), state)
        self.refuse(member(BEN, "leave", ANN), state)
        self.refuse(member(BEN, "leave", CEM), state)
        self.refuse(member(ANN, "leave", BEN), DIRECT)
        self.refuse(member(ANN, "leave", CEM), GROUP)
        for extra in ({"reason": "HEY"}, {"displayname": "u" + "a" * 32}, {"my.custom": 1}):
            self.refuse(member(ANN, "leave", BEN, **extra), state)

    def test_no_ban_no_knock_and_nothing_unknown(self) -> None:
        for membership in ("ban", "knock", "HEY", "", None, 7, ["join"], {"x": 1}):
            with self.subTest(membership=membership):
                event = make("m.room.member", ANN, {"membership": membership}, BEN)
                self.refuse(event, GROUP)
                self.refuse(make("m.room.member", CEM, {"membership": membership}, CEM), GROUP)
        self.refuse(make("m.room.member", ANN, {"membership": "leave"}), GROUP)


class MessageTest(EventTestCase):
    def test_an_encrypted_message_is_for_the_relay_to_decide(self) -> None:
        for kind, state in (("direct", DIRECT), ("group", GROUP)):
            self.assert_asked(
                make("m.room.encrypted", BEN, ENCRYPTED),
                state,
                roomKind=kind,
                members=names((ANN, "join"), (BEN, "join")),
            )

    def test_readable_text_beside_it_is_refused(self) -> None:
        self.refuse(make("m.room.encrypted", BEN, {**ENCRYPTED, "body": "HEY"}), GROUP)
        self.refuse(make("m.room.encrypted", BEN, ENCRYPTED, ""), GROUP)

    def test_a_redaction_is_for_the_relay_to_decide(self) -> None:
        event = make("m.room.redaction", BEN, {"redacts": "$message"})
        self.assert_asked(event, GROUP, members=names((ANN, "join"), (BEN, "join")))

    def test_a_redaction_carries_no_text(self) -> None:
        for extra in ({"reason": "HEY"}, {"my.custom": 1}):
            event = make("m.room.redaction", BEN, {"redacts": "$message", **extra})
            self.refuse(event, GROUP)
        self.refuse(make("m.room.redaction", BEN, {}), GROUP)

    def test_only_the_own_message_can_be_redacted(self) -> None:
        elsewhere = make_event_from_dict(
            {**make(ENCRYPTED_TYPE, ANN, ENCRYPTED).get_dict(), "room_id": "!other"}, VERSION
        )
        for name, found in (
            ("nothing", NOTHING),
            ("another person's message", make(ENCRYPTED_TYPE, BEN, ENCRYPTED)),
            ("another room", elsewhere),
            ("state", make(ENCRYPTED_TYPE, ANN, ENCRYPTED, "")),
            ("an old membership", member(ANN, "invite", CEM)),
            ("another redaction", make("m.room.redaction", ANN, {"redacts": "$message"})),
        ):
            # Ann made both rooms, so Matrix itself would let her.
            for state in (GROUP, DIRECT):
                with self.subTest(found=name):
                    api = load(replying({"allow": True}))
                    api.store.found = found
                    event = make("m.room.redaction", ANN, {"redacts": "$message"})
                    self.assertEqual(self.ask(api, event, state), (False, None))
                    self.assertEqual(api.http_client.requests, [])

    def test_an_account_being_erased_redacts_its_own_messages_without_the_relay(self) -> None:
        def decide(found: Any, sender: str) -> Any:
            api = load(replying({"allow": False}))
            api.store.found = found
            erasure = api.resources["/_synapse/dayflow/erase"]
            erasure.erasing.add(ANN)
            event = make("m.room.redaction", sender, {"redacts": "$message"})
            return self.ask(api, event, GROUP), len(api.http_client.requests)

        own = make(ENCRYPTED_TYPE, ANN, ENCRYPTED)
        self.assertEqual(decide(own, ANN), ((True, None), 0))
        # Not someone else's message, and nobody else gets past the relay.
        self.assertEqual(decide(make(ENCRYPTED_TYPE, BEN, ENCRYPTED), ANN), ((False, None), 0))
        self.assertEqual(decide(make(ENCRYPTED_TYPE, BEN, ENCRYPTED), BEN), ((False, None), 1))

    def test_a_failing_lookup_refuses_a_redaction(self) -> None:
        api = load(replying({"allow": True}))
        api.store.found = RuntimeError(f"canary {ANN}")
        event = make("m.room.redaction", ANN, {"redacts": "$message"})
        with self.assertLogs("dayflow_policy") as logs:
            self.assertEqual(self.ask(api, event, GROUP), (False, None))
        self.assertIn("action=send_event error=RuntimeError", logs.output[0])
        self.assertNotIn(ANN, logs.output[0])

    def test_state_that_is_in_force_cannot_be_redacted(self) -> None:
        for current in GROUP.values():
            event = make("m.room.redaction", ANN, {"redacts": current.event_id})
            with self.subTest(type=current.type):
                self.refuse(event, GROUP)

    def test_every_other_event_is_refused(self) -> None:
        text = {"msgtype": "m.text", "body": "HEY"}
        for event_type in (
            *("m.room.message", "m.reaction", "m.sticker", "m.call.invite", "my.custom", ""),
            *("m.room.name", "m.room.topic", "m.room.avatar", "m.room.canonical_alias"),
            *("m.room.tombstone", "m.room.pinned_events", "m.room.server_acl", "m.space.child"),
            *("m.room.third_party_invite", "m.room.create", "org.matrix.dummy_event"),
        ):
            for state_key in (None, "", ANN):
                with self.subTest(type=event_type, state_key=state_key):
                    self.refuse(make(event_type, ANN, text, state_key), GROUP)


class RoomTest(EventTestCase):
    def test_a_room_without_a_valid_kind_allows_nothing_but_leaving(self) -> None:
        for state in (room(None, *BOTH), room("space", *BOTH), state_of(BOTH), {}):
            self.refuse(make("m.room.encrypted", ANN, ENCRYPTED), state)
            self.refuse(make("m.room.redaction", ANN, {"redacts": "$m"}), state)
            self.refuse(member(ANN, "invite", CEM), state)
            self.refuse(member(ANN, "leave", BEN), state)
            self.refuse(make("m.room.encryption", ANN, {"algorithm": MEGOLM}, ""), state)

    def test_a_crowd_is_refused_without_asking(self) -> None:
        def crowd(size: int) -> State:
            others = (member(f"@p{number}:localhost", "join") for number in range(size - 1))
            return room("group", member(ANN, "join"), *others)

        event = make("m.room.encrypted", ANN, ENCRYPTED)
        self.assert_asked(event, crowd(100))
        self.refuse(event, crowd(101))

    def test_the_questions_match_the_shared_contract(self) -> None:
        a, b = "@a:localhost", "@b:localhost"
        create = make("m.room.create", a, {KIND: "group", "room_version": "12"}, "")
        alone = state_of([create, member(a, "join")])
        direct = make("m.room.create", a, {KIND: "direct", "room_version": "12"}, "")
        questions = [
            (make("m.room.encrypted", a, ENCRYPTED), [direct, member(a, "join"), member(b, "join")]),
            (make("m.room.redaction", a, {"redacts": "$m"}), alone.values()),
            (member(a, "invite", b), alone.values()),
            (member(b, "join"), [*alone.values(), member(a, "invite", b)]),
        ]
        sent = []
        for event, events in questions:
            api = load(replying({"allow": True}))
            self.assertEqual(self.ask(api, event, state_of(events)), (True, None))
            sent.append({**api.http_client.requests[0][1], "roomId": "!r:localhost"})
        self.assertEqual(sent, [entry for entry in CONTRACT if entry["action"] == "send_event"])


class FailureTest(EventTestCase):
    QUESTIONS = (
        (make("m.room.encrypted", ANN, ENCRYPTED), DIRECT),
        (make("m.room.redaction", ANN, {"redacts": "$m"}), DIRECT),
        (member(ANN, "invite", CEM), GROUP),
        (member(CEM, "join"), room("group", *BOTH, member(ANN, "invite", CEM))),
    )

    def test_anything_but_a_clear_yes_refuses(self) -> None:
        for reply in (None, {}, [], "x", {"allow": "true"}, {"allow": 1}, [{"allow": True}]):
            for event, state in self.QUESTIONS:
                with self.assertLogs("dayflow_policy") as logs:
                    self.assertEqual(self.ask(load(replying(reply)), event, state), (False, None))
                self.assertIn("action=send_event error=MalformedReply", logs.output[0])

    def test_an_error_refuses_and_is_logged_without_identifiers(self) -> None:
        for error in (
            RuntimeError(f"{ANN} {ROOM} {SECRET}"),
            OSError("x"),
            defer.CancelledError(),
            defer.TimeoutError(),
        ):
            for event, state in self.QUESTIONS:
                with self.assertLogs("dayflow_policy") as logs:
                    self.assertEqual(self.ask(load(raising(error)), event, state), (False, None))
                self.assertIn(f"action=send_event error={type(error).__name__}", logs.output[0])
                self.assertNotIn(ANN, logs.output[0])
                self.assertIsNone(logs.records[0].exc_info)

    def test_an_error_in_the_module_itself_refuses(self) -> None:
        event = make("m.room.encrypted", ANN, ENCRYPTED)
        odd: Any = {**GROUP, ("m.room.member", CEM): None}
        banned = room("group", *BOTH, member(ANN, "ban", CEM))
        for state in (odd, banned, None):
            api = load(replying({"allow": True}))
            with self.assertLogs("dayflow_policy") as logs:
                self.assertEqual(self.ask(api, event, state), (False, None))
            self.assertEqual(api.http_client.requests, [])
            self.assertNotIn(CEM, logs.output[0])

    def test_a_silent_relay_refuses_after_two_seconds(self) -> None:
        async def never() -> Any:
            return await defer.Deferred()

        api = load(never)
        results: list[Any] = []
        event, state = self.QUESTIONS[0]
        call = api.callbacks["check_event_allowed"](event, state)
        defer.ensureDeferred(call).addBoth(results.append)  # type: ignore[arg-type]
        api.reactor.advance(1.9)
        self.assertEqual(results, [])
        api.reactor.advance(0.2)
        self.assertEqual(results, [(False, None)])

    def test_a_refusal_is_not_logged(self) -> None:
        with self.assertNoLogs("dayflow_policy"):
            for event, state in self.QUESTIONS:
                self.ask(load(replying({"allow": False})), event, state)


if __name__ == "__main__":
    unittest.main()

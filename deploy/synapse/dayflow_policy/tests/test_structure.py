# SPDX-License-Identifier: AGPL-3.0-only
"""The rules about form. They need no Synapse; see deploy/synapse/README.md for the command."""

import unittest
from typing import Any

from dayflow_policy import structure

NAME = "u0123456789abcdef0123456789abcdef"
PERSON = f"@{NAME}:localhost"
OTHER = "@uffffffffffffffffffffffffffffffff:localhost"
MEGOLM = "m.megolm.v1.aes-sha2"
KIND = "my.dayflow.room_kind"
# None of these may pass anywhere, and none may raise.
ODD: tuple[Any, ...] = (None, 7, 1.5, True, "", "HEY", [], ["x"], {}, {"x": 1}, [[]], [{}])

GUESTS = {"type": "m.room.guest_access", "state_key": "", "content": {"guest_access": "forbidden"}}


def state(event_type: str, content: Any, **more: Any) -> dict[str, Any]:
    return {"type": event_type, "state_key": "", "content": content, **more}


def request(**changes: Any) -> dict[str, Any]:
    """A valid request. A change to None removes the key."""
    valid = {
        "preset": "private_chat",
        "creation_content": {KIND: "direct"},
        "initial_state": [GUESTS],
        "invite": [OTHER],
    }
    return {key: value for key, value in {**valid, **changes}.items() if value is not None}


class CreateRequestTest(unittest.TestCase):
    def test_accepts_the_agreed_form(self) -> None:
        self.assertEqual(structure.create_request(request()), ("direct", [OTHER]))

    def test_accepts_what_may_be_left_out_or_added(self) -> None:
        group = {KIND: "group"}
        for changes, expected in (
            ({"invite": None, "creation_content": group}, ("group", [])),
            ({"invite": (OTHER, PERSON), "creation_content": group}, ("group", [OTHER, PERSON])),
            ({"visibility": "private"}, ("direct", [OTHER])),
            ({"is_direct": True}, ("direct", [OTHER])),
            ({"initial_state": (GUESTS,)}, ("direct", [OTHER])),
            ({"initial_state": [{k: GUESTS[k] for k in ("type", "content")}]}, ("direct", [OTHER])),
        ):
            with self.subTest(changes=changes):
                self.assertEqual(structure.create_request(request(**changes)), expected)

    def test_accepts_each_fixed_state(self) -> None:
        for event_type, content in (
            ("m.room.join_rules", {"join_rule": "invite"}),
            ("m.room.history_visibility", {"history_visibility": "joined"}),
            ("m.room.encryption", {"algorithm": MEGOLM}),
        ):
            with self.subTest(type=event_type):
                changed = request(initial_state=[GUESTS, state(event_type, content)])
                self.assertIsNotNone(structure.create_request(changed))

    def refuse(self, **changes: Any) -> None:
        self.assertIsNone(structure.create_request(request(**changes)))

    def refuse_state(self, event_type: str, content: Any, **more: Any) -> None:
        self.refuse(initial_state=[GUESTS, state(event_type, content, **more)])

    def test_refuses_no_preset(self) -> None:
        self.refuse(preset=None)

    def test_refuses_public_chat(self) -> None:
        self.refuse(preset="public_chat")

    def test_refuses_trusted_private_chat(self) -> None:
        self.refuse(preset="trusted_private_chat")

    def test_refuses_visibility_public(self) -> None:
        self.refuse(visibility="public")

    def test_refuses_name(self) -> None:
        self.refuse(name="HEY")

    def test_refuses_topic(self) -> None:
        self.refuse(topic="HEY")

    def test_refuses_room_alias_name(self) -> None:
        self.refuse(room_alias_name="hey")

    def test_refuses_room_version(self) -> None:
        self.refuse(room_version="10")
        self.refuse(room_version="12")

    def test_refuses_power_level_content_override(self) -> None:
        self.refuse(power_level_content_override={})

    def test_refuses_invite_3pid(self) -> None:
        self.refuse(invite_3pid=[])

    def test_refuses_an_unknown_key(self) -> None:
        self.refuse(custom=1)

    def test_refuses_a_missing_kind(self) -> None:
        self.refuse(creation_content=None)
        self.refuse(creation_content={})

    def test_refuses_an_unknown_kind(self) -> None:
        self.refuse(creation_content={KIND: "space"})

    def test_refuses_more_creation_content(self) -> None:
        self.refuse(creation_content={KIND: "group", "additional_creators": [OTHER]})
        self.refuse(creation_content={KIND: "group", "type": "m.space"})

    def test_refuses_missing_guest_access(self) -> None:
        self.refuse(initial_state=None)
        self.refuse(initial_state=[])
        self.refuse(initial_state=[state("m.room.encryption", {"algorithm": MEGOLM})])

    def test_refuses_guest_access_can_join(self) -> None:
        self.refuse(initial_state=[state("m.room.guest_access", {"guest_access": "can_join"})])

    def test_refuses_join_rules_public(self) -> None:
        self.refuse_state("m.room.join_rules", {"join_rule": "public"})

    def test_refuses_history_world_readable(self) -> None:
        self.refuse_state("m.room.history_visibility", {"history_visibility": "world_readable"})

    def test_refuses_another_algorithm(self) -> None:
        self.refuse_state("m.room.encryption", {"algorithm": "bogus"})

    def test_refuses_an_extra_key_in_a_state_value(self) -> None:
        self.refuse_state("m.room.encryption", {"algorithm": MEGOLM, "rotation_period_ms": 1})

    def test_refuses_an_extra_key_beside_a_state_value(self) -> None:
        self.refuse_state("m.room.encryption", {"algorithm": MEGOLM}, sender=OTHER)

    def test_refuses_a_state_type_twice(self) -> None:
        self.refuse(initial_state=[GUESTS, GUESTS])

    def test_refuses_a_state_key(self) -> None:
        self.refuse_state("m.room.encryption", {"algorithm": MEGOLM}, state_key="x")

    def test_refuses_other_state(self) -> None:
        self.refuse_state("m.room.name", {"name": "HEY"})
        self.refuse_state("m.room.power_levels", {"users": {}, "users_default": 0})

    def test_refuses_an_invitee_twice(self) -> None:
        self.refuse(invite=[OTHER, OTHER])

    def test_refuses_more_invitees_than_a_request_may_name(self) -> None:
        self.refuse(invite=[f"@{n}:localhost" for n in range(101)])

    def test_refuses_wrong_types_everywhere(self) -> None:
        for odd in ODD:
            with self.subTest(odd=odd):
                self.assertIsNone(structure.create_request(odd))
                if odd is not None:
                    self.refuse(preset=odd)
                    self.refuse(visibility=odd)
                    self.refuse(creation_content=odd)
                    self.refuse(initial_state=odd)
                # Whether a text is a person's name is for the relay to say.
                if odd not in (None, [], ["x"]):
                    self.refuse(invite=odd)
                if odd not in (None, True):
                    self.refuse(is_direct=odd)
                self.refuse(creation_content={KIND: odd})
                self.refuse(initial_state=[GUESTS, odd])
                self.refuse_state(odd, {"algorithm": MEGOLM})
                self.refuse_state("m.room.encryption", odd)
                self.refuse_state("m.room.encryption", {"algorithm": odd})
                if odd != "":
                    self.refuse_state("m.room.encryption", {"algorithm": MEGOLM}, state_key=odd)
                if odd not in ("", "HEY"):
                    self.refuse(invite=[odd])


class CreateContentTest(unittest.TestCase):
    def test_accepts_the_kind_and_the_version(self) -> None:
        self.assertTrue(structure.create_content({KIND: "group", "room_version": "12"}))

    def test_refuses_anything_else(self) -> None:
        for content in (
            {},
            {KIND: "group"},
            {"room_version": "12"},
            {KIND: "space", "room_version": "12"},
            {KIND: "group", "room_version": 12},
            {KIND: "group", "room_version": "12", "type": "m.space"},
            {KIND: "group", "room_version": "12", "additional_creators": [OTHER]},
            {KIND: "group", "room_version": "12", "m.federate": False},
        ):
            with self.subTest(content=content):
                self.assertFalse(structure.create_content(content))


class FixedStateTest(unittest.TestCase):
    def test_accepts_each_allowed_value(self) -> None:
        for event_type, (key, values) in structure.STATE_VALUES.items():
            for value in values:
                with self.subTest(type=event_type, value=value):
                    self.assertTrue(structure.fixed_state(event_type, {key: value}))

    def test_refuses_other_values_keys_and_types(self) -> None:
        for event_type, (key, values) in structure.STATE_VALUES.items():
            value = next(iter(values))
            with self.subTest(type=event_type):
                self.assertFalse(structure.fixed_state(event_type, {}))
                self.assertFalse(structure.fixed_state(event_type, {key: value, "x": 1}))
                for odd in ODD:
                    self.assertFalse(structure.fixed_state(event_type, {key: odd}))
        for event_type in ("m.room.name", "m.room.member", "m.room.power_levels", ""):
            self.assertFalse(structure.fixed_state(event_type, {"name": "HEY"}))


class PowerLevelsTest(unittest.TestCase):
    # As Synapse 1.167.1 writes them for a private_chat in room version 12.
    WRITTEN = {
        "users": {},
        "users_default": 0,
        "events": {"m.room.name": 50, "m.room.power_levels": 100, "m.room.tombstone": 150},
        **{"events_default": 0, "state_default": 50, "ban": 50, "kick": 50, "redact": 50},
        **{"invite": 0, "historical": 100},
    }

    def test_accepts_what_synapse_writes(self) -> None:
        self.assertTrue(structure.power_levels(self.WRITTEN))

    def test_refuses_power_for_people_and_free_text(self) -> None:
        for change in (
            {"users": {OTHER: 100}},
            {"users_default": 100},
            {"users_default": False},
            {"custom": 1},
            {"kick": "HEY"},
            {"kick": True},
            {"events": {"HEY you": 1}},
            {"events": {"m.room.name": "HEY"}},
            {"events": []},
            {"notifications": {"room": 50}},
        ):
            with self.subTest(change=change):
                self.assertFalse(structure.power_levels({**self.WRITTEN, **change}))
        self.assertFalse(structure.power_levels({}))


class MemberContentTest(unittest.TestCase):
    def check(self, content: dict[str, Any], membership: str, target: str = PERSON) -> bool:
        return structure.member_content(content, membership, target)

    def test_the_same_rule_for_every_membership(self) -> None:
        for membership in ("invite", "join", "leave"):
            plain = {"membership": membership}
            with self.subTest(membership=membership):
                self.assertTrue(self.check(plain, membership))
                self.assertTrue(self.check({**plain, "displayname": NAME}, membership))
                for extra in (
                    {"displayname": "HEY"},
                    {"displayname": structure.own_name(OTHER)},
                    {"displayname": PERSON},
                    {"displayname": None},
                    {"displayname": [NAME]},
                    {"avatar_url": "mxc://localhost/x"},
                    {"avatar_url": None},
                    {"reason": "HEY"},
                    {"reason": ""},
                    {"my.custom": "HEY"},
                    {"join_authorised_via_users_server": OTHER},
                    {"third_party_invite": {}},
                ):
                    self.assertFalse(self.check({**plain, **extra}, membership), extra)

    def test_is_direct_only_on_an_invitation_and_only_as_a_boolean(self) -> None:
        for value in (True, False):
            self.assertTrue(self.check({"membership": "invite", "is_direct": value}, "invite"))
            for membership in ("join", "leave"):
                content = {"membership": membership, "is_direct": value}
                self.assertFalse(self.check(content, membership))
        for odd in ODD:
            if odd is not True:
                self.assertFalse(self.check({"membership": "invite", "is_direct": odd}, "invite"))

    def test_the_membership_must_be_the_expected_one(self) -> None:
        self.assertFalse(self.check({}, "leave"))
        self.assertFalse(self.check({"membership": "join"}, "leave"))


class RedactionContentTest(unittest.TestCase):
    def test_accepts_only_the_name_of_the_redacted_event(self) -> None:
        self.assertTrue(structure.redaction_content({"redacts": "$e"}, "$e"))
        for content, redacts in (
            ({}, "$e"),
            ({"redacts": "$other"}, "$e"),
            ({"redacts": "$e", "reason": "HEY"}, "$e"),
            ({"redacts": "$e", "my.custom": 1}, "$e"),
            ({"redacts": None}, None),
            ({"redacts": ["$e"]}, ["$e"]),
        ):
            with self.subTest(content=content):
                self.assertFalse(structure.redaction_content(content, redacts))  # type: ignore[arg-type]


class EncryptedContentTest(unittest.TestCase):
    VALID = {
        "algorithm": MEGOLM,
        **{"ciphertext": "c", "sender_key": "k", "device_id": "d", "session_id": "s"},
    }

    def test_accepts_a_message_with_or_without_a_relation(self) -> None:
        self.assertTrue(structure.encrypted_content(self.VALID))
        self.assertTrue(structure.encrypted_content({"algorithm": MEGOLM, "ciphertext": "c"}))
        relation = {"rel_type": "m.thread", "event_id": "$e"}
        self.assertTrue(structure.encrypted_content({**self.VALID, "m.relates_to": relation}))

    def test_refuses_another_algorithm(self) -> None:
        for odd in (*ODD, "m.olm.v1.curve25519-aes-sha2"):
            self.assertFalse(structure.encrypted_content({**self.VALID, "algorithm": odd}))

    def test_refuses_a_ciphertext_that_is_missing_or_not_text(self) -> None:
        self.assertFalse(structure.encrypted_content({"algorithm": MEGOLM}))
        self.assertFalse(structure.encrypted_content({**self.VALID, "ciphertext": {"k": "c"}}))

    def test_refuses_readable_text_beside_the_ciphertext(self) -> None:
        for extra in ({"body": "HEY"}, {"msgtype": "m.text"}, {"m.mentions": {}}):
            self.assertFalse(structure.encrypted_content({**self.VALID, **extra}))

    def test_refuses_other_types(self) -> None:
        for key in ("sender_key", "device_id", "session_id"):
            self.assertFalse(structure.encrypted_content({**self.VALID, key: {"x": "HEY"}}))
        for odd in ("HEY", ["HEY"], None, 7):
            self.assertFalse(structure.encrypted_content({**self.VALID, "m.relates_to": odd}))


if __name__ == "__main__":
    unittest.main()

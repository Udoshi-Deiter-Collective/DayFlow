# SPDX-License-Identifier: AGPL-3.0-only
"""The form of device messages to other people."""

import copy
import unittest
from collections.abc import Iterator
from typing import Any

from dayflow_policy.device_messages import (
    CANCELLED,
    RULES,
    WITHHELD,
    allowed_messages,
    is_allowed,
)

from .device_samples import (
    DEVICE,
    FLOW,
    OLD_ROOM,
    ROOM,
    SAMPLES,
    SENDER_KEY,
    THEIR_KEY,
    base64_of,
    cancel,
    encrypted,
    olm_body,
    withheld,
)

TEXT = "meet me at the station"
MSGID = "org.matrix.msgid"
# Text in the alphabet of keys and IDs, but not in their form.
NEAR = ("meetmeatthestation", "deadbeef", SENDER_KEY + "\n", SENDER_KEY + "=", FLOW.upper(), "")
ODD: tuple[Any, ...] = (None, True, False, 7, -1, 1.5, "", [], {}, [[]], [{}], {"a": {}}, [None])


def places(value: Any, path: tuple[Any, ...] = ()) -> Iterator[tuple[Any, ...]]:
    """The path of every value inside, whole lists and objects included."""
    if path:
        yield path
    if isinstance(value, (dict, list)):
        for key in list(value) if isinstance(value, dict) else range(len(value)):
            yield from places(value[key], (*path, key))


def at(content: Any, path: tuple[Any, ...]) -> Any:
    for key in path:
        content = content[key]
    return content


def changed(content: dict[str, Any], path: tuple[Any, ...], value: Any) -> dict[str, Any]:
    result = copy.deepcopy(content)
    at(result, path[:-1])[path[-1]] = value
    return result


class SamplesTest(unittest.TestCase):
    def each(self) -> Iterator[tuple[str, dict[str, Any]]]:
        for number, (message_type, content) in enumerate(SAMPLES):
            with self.subTest(type=message_type, number=number):
                yield message_type, content

    def refused(self, message_type: str, content: Any) -> None:
        # `is`, because an odd value must not come back as the answer.
        self.assertIs(is_allowed(message_type, content, DEVICE), False, content)

    def test_all_that_the_client_sends_is_allowed(self) -> None:
        for message_type, content in self.each():
            self.assertIs(is_allowed(message_type, content, DEVICE), True)
        self.assertEqual({message_type for message_type, _ in SAMPLES}, set(RULES))

    def test_no_text_in_any_place(self) -> None:
        for message_type, content in self.each():
            for path in places(content):
                for text in (TEXT, *NEAR):
                    self.refused(message_type, changed(content, path, text))

    def test_no_odd_value_in_any_place(self) -> None:
        for message_type, content in self.each():
            for path in places(content):
                for odd in ODD:
                    if path == ("timestamp",) and type(odd) is int and odd >= 0:
                        continue
                    self.refused(message_type, changed(content, path, odd))

    def test_no_further_key_at_any_depth(self) -> None:
        for message_type, content in self.each():
            objects = [(), *(p for p in places(content) if isinstance(at(content, p), dict))]
            for path in objects:
                for key, value in (("body", TEXT), (TEXT, 1), ("m.relates_to", {}), ("", None)):
                    self.refused(message_type, changed(content, (*path, key), value))

    def test_no_key_may_be_missing(self) -> None:
        for message_type, content in self.each():
            for key in content:
                less = {name: value for name, value in content.items() if name != key}
                self.refused(message_type, less)

    def test_no_further_or_repeated_name_in_a_list(self) -> None:
        for message_type, content in self.each():
            for path in places(content):
                names = at(content, path)
                if isinstance(names, list):
                    self.refused(message_type, changed(content, path, [*names, TEXT]))
                    self.refused(message_type, changed(content, path, [*names, names[0]]))

    def test_only_for_the_device_that_sends_it(self) -> None:
        for message_type, content in self.each():
            names_device = "from_device" in content or "mac" in content
            for other in (FLOW, DEVICE.upper()):
                allowed = is_allowed(message_type, content, other)
                self.assertIs(allowed, not names_device)
            for odd in (None, 7, ["x"]):
                self.assertIs(is_allowed(message_type, content, odd), False)

    def test_a_form_belongs_to_its_type(self) -> None:
        for message_type, content in self.each():
            for other in RULES:
                if other != message_type:
                    self.refused(other, content)


class TypesTest(unittest.TestCase):
    def test_every_other_type_is_refused(self) -> None:
        for message_type in (
            *("m.room.message", "m.room_key", "m.forwarded_room_key", "m.dummy", "my.text", ""),
            # The client asks only its own devices for these.
            *("m.room_key_request", "m.secret.request", "m.secret.send"),
            *("m.key.verification", "m.key.verification.", "m.key.verification.chat"),
            *("M.ROOM.ENCRYPTED", "m.room.encrypted ", "m.room.encrypted\n"),
            *(None, 7, ["m.room.encrypted"], {}),
        ):
            for _, content in SAMPLES:
                self.assertIs(is_allowed(message_type, content, DEVICE), False, message_type)

    def test_odd_content(self) -> None:
        for message_type in RULES:
            for odd in (*ODD, "x", [("transaction_id", FLOW)]):
                self.assertIs(is_allowed(message_type, odd, DEVICE), False)


class DetailsTest(unittest.TestCase):
    def refused(self, message_type: str, content: Any) -> None:
        self.assertIs(is_allowed(message_type, content, DEVICE), False, content)

    def test_a_reason_belongs_to_its_code(self) -> None:
        for codes, make, message_type in (
            (WITHHELD, withheld, "m.room_key.withheld"),
            (CANCELLED, cancel, "m.key.verification.cancel"),
        ):
            for code in codes:
                for reason in {*WITHHELD.values(), *CANCELLED.values()} - {codes[code]}:
                    self.refused(message_type, {**make(code), "reason": reason})

    def test_a_ciphertext_is_for_one_device(self) -> None:
        message = encrypted()["ciphertext"][THEIR_KEY]
        for ciphertext in ({}, {THEIR_KEY: message, SENDER_KEY: message}, {TEXT: message}):
            self.refused("m.room.encrypted", {**encrypted(), "ciphertext": ciphertext})
        self.refused("m.room.encrypted", encrypted(2))
        self.refused("m.room.encrypted", encrypted(True))

    def test_a_ciphertext_begins_like_one(self) -> None:
        near = (base64_of(3, 400), "meetmeatthestation" * 10, olm_body(62), olm_body(300)[:-3])
        for body in near:
            message = {THEIR_KEY: {"body": body, "type": 1}}
            self.refused("m.room.encrypted", {**encrypted(), "ciphertext": message})
        self.assertTrue(is_allowed("m.room.encrypted", encrypted(1, 63), DEVICE))

    def test_the_id_of_the_desktop_app(self) -> None:
        ulid = "01JG1Z8Q4W3X5Y7ZABCDEFGHJK"
        self.assertTrue(is_allowed("m.room.encrypted", {**encrypted(), MSGID: ulid}, DEVICE))
        # Too long, too short, a time that does not fit, letters a ULID leaves out, small letters.
        near = (ulid + "0", ulid[:-1], "8" + ulid[1:], ulid[:-1] + "I", ulid[:-1] + "U", ulid.lower())
        for message_id in (*near, TEXT):
            self.refused("m.room.encrypted", {**encrypted(), MSGID: message_id})

    def test_forms_of_a_room_id(self) -> None:
        for room in (ROOM, OLD_ROOM, "!AbCdEfGhIjKlMnOpQr:chat.example.org:8448"):
            self.assertTrue(
                is_allowed("m.room_key.withheld", withheld("m.unverified", room), DEVICE)
            )
        for room in (ROOM[:-1], f"{ROOM}:localhost", OLD_ROOM[1:], f"!{TEXT}:localhost", "!a:b"):
            self.refused("m.room_key.withheld", withheld("m.unverified", room))

    def test_a_channel_that_does_not_exist_names_no_room(self) -> None:
        session = {"room_id": ROOM, "session_id": base64_of(5)}
        self.refused("m.room_key.withheld", {**withheld("m.no_olm"), **session})

    def test_a_mac_without_the_own_device(self) -> None:
        mac = dict(SAMPLES)["m.key.verification.mac"]
        others = {name: value for name, value in mac["mac"].items() if DEVICE not in name}
        self.assertEqual(len(others), 1)
        self.refused("m.key.verification.mac", {**mac, "mac": others})

    def test_a_mac_names_only_the_device_and_one_identity(self) -> None:
        mac = dict(SAMPLES)["m.key.verification.mac"]
        value = base64_of(6)
        self.assertEqual(len(mac["mac"]), 2)
        further = {**mac["mac"], f"ed25519:{base64_of(11)}": value}
        self.refused("m.key.verification.mac", {**mac, "mac": further})
        for name in (TEXT, f"ed25519:{TEXT}", f"ed25519:{FLOW}", base64_of(11)):
            named = {f"ed25519:{DEVICE}": value, name: value}
            self.refused("m.key.verification.mac", {**mac, "mac": named})

    def test_a_time_out_of_range(self) -> None:
        request = dict(SAMPLES)["m.key.verification.request"]
        self.refused("m.key.verification.request", {**request, "timestamp": 2**53})


class OnePersonTest(unittest.TestCase):
    def test_a_good_message_passes_beside_a_bad_one(self) -> None:
        good = encrypted()
        sent = {"ONE": good, "TWO": {"body": TEXT}, "THREE": None, "*": good}
        kept = allowed_messages("m.room.encrypted", sent, DEVICE)
        self.assertEqual(kept, {"ONE": good, "*": good})
        self.assertEqual(len(sent), 4)

    def test_odd_input(self) -> None:
        for odd in ODD:
            self.assertEqual(allowed_messages("m.room.encrypted", odd, DEVICE), {})


if __name__ == "__main__":
    unittest.main()

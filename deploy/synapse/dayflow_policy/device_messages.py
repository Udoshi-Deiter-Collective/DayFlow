# SPDX-License-Identifier: AGPL-3.0-only
"""What a device message to another person may hold: only what an encrypted client needs (D-61).

The server can read the form of these messages, so any other type, key or value could carry readable
text past the encryption. Taken from the source of matrix-js-sdk 45.4.0, which sends what its Rust
part makes (matrix-sdk-crypto-wasm 19.3.1, matrix-sdk-crypto 0.21.0 and ruma-events 0.36.0):

- `m.room.encrypted`: `src/types/events/room/encrypted.rs`. Room keys and all else that is secret
- `m.room_key.withheld`: `src/types/events/room_key_withheld.rs`, sent by `src/session_manager`
- `m.key.verification.*`: `src/key/verification/` in ruma-events, and `src/verification/`.
  Two people compare emoji with these

The desktop app sends what matrix-sdk 0.13.0 makes. Of that, only the ID of an encrypted message
differs and is allowed for; its other forms were not compared.

It asks only one's own devices for keys and secrets, so those requests are not here. Recheck this
file when the client's version changes: what is missing here is dropped without an error.
"""

import re
from collections.abc import Callable, Mapping
from typing import Any

Check = Callable[[Any], bool]
Rule = Callable[[Mapping[str, Any], str], bool]

OLM = "m.olm.v1.curve25519-aes-sha2"
MEGOLM = "m.megolm.v1.aes-sha2"

# The reasons are fixed sentences of the SDK, one for each code.
WITHHELD = {
    "m.blacklisted": "The sender has blocked you.",
    "m.unverified": "The sender has disabled encrypting to unverified devices.",
    "m.no_olm": "Unable to establish a secure channel.",
}
CANCELLED = {
    "m.accepted": "A m.key.verification.request was accepted by a different device.",
    "m.invalid_message": "The received message was invalid.",
    "m.key_mismatch": "The expected key did not match the verified one",
    "m.mismatched_commitment": "The hash commitment did not match.",
    "m.mismatched_sas": "The SAS did not match.",
    "m.timeout": "The verification process timed out.",
    "m.unexpected_message": "The device received an unexpected message.",
    "m.unknown_method": "The device does not know how to handle the requested method.",
    "m.unknown_transaction": "The device does not know about the given transaction ID.",
    "m.user": "The user cancelled the verification.",
    "m.user_mismatch": "The expected user did not match the verified user",
}


def _text(pattern: str) -> Check:
    compiled = re.compile(pattern, re.ASCII)
    return lambda value: isinstance(value, str) and compiled.fullmatch(value) is not None


def _one_of(*names: str) -> Check:
    return lambda value: isinstance(value, str) and value in names


def _some_of(*names: str) -> Check:
    is_name = _one_of(*names)
    return lambda value: (
        isinstance(value, (list, tuple))
        and 0 < len(value) <= len(names)
        and all(is_name(name) for name in value)
        and len(set(value)) == len(value)
    )


def _number(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value < 2**53


# 32 bytes in base64 without padding. The last character holds only four bits.
BYTES_32 = r"[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]"
_key = _text(BYTES_32)
# Every Olm message begins with its version, 3, and a key of 32 bytes (vodozemac 0.12.0,
# `src/olm/messages/`), and has at least 63 bytes. Text can still be hidden behind that.
_olm_body = _text(r"Awog(?:[A-Za-z0-9+/]{4}){20,}(?:[A-Za-z0-9+/]{2,3})?")
_random_id = _text(r"[0-9a-f]{32}")
# The desktop app names its messages with a ULID, where the browser uses a random ID
# (matrix-sdk-crypto 0.13.0, `src/identities/device.rs`). It holds as little as that one.
_message_id = _text(r"[0-9a-f]{32}|[0-7][0-9A-HJKMNP-TV-Z]{25}")
# As Synapse makes them, in room version 12 and before.
_room = _text(r"![A-Za-z0-9_-]{43}|![A-Za-z]{18}:[A-Za-z0-9.-]+(?::[0-9]+)?")
_strings = _some_of("decimal", "emoji")
_agreement = "curve25519-hkdf-sha256"
_macs = ("hkdf-hmac-sha256", "hkdf-hmac-sha256.v2", "org.matrix.msc3783.hkdf-hmac-sha256")
# The names of the QR methods are harmless, and the SDK offers them unless told otherwise.
_methods = _some_of("m.sas.v1", "m.qr_code.show.v1", "m.qr_code.scan.v1", "m.reciprocate.v1")


def _exactly(content: Mapping[str, Any], checks: Mapping[str, Check]) -> bool:
    """All of these keys and no other, or a client could put text into a key of its own."""
    return set(content) == set(checks) and all(check(content[key]) for key, check in checks.items())


def _olm_message(value: Any) -> bool:
    return (
        isinstance(value, Mapping)
        and _exactly(value, {"type": _number, "body": _olm_body})
        and value["type"] in (0, 1)
    )


def _encrypted(content: Mapping[str, Any], _device: str) -> bool:
    def for_one_device(value: Any) -> bool:
        return (
            isinstance(value, Mapping)
            and len(value) == 1
            and all(_key(key) and _olm_message(message) for key, message in value.items())
        )

    return _exactly(
        content,
        {
            "algorithm": _one_of(OLM),
            "sender_key": _key,
            "ciphertext": for_one_device,
            "org.matrix.msgid": _message_id,
        },
    )


def _withheld(content: Mapping[str, Any], device: str) -> bool:
    code = content.get("code")
    checks = {
        "algorithm": _one_of(MEGOLM),
        "code": _one_of(*WITHHELD),
        "reason": lambda reason: isinstance(code, str) and reason == WITHHELD.get(code),
        "sender_key": _key,
        "from_device": _one_of(device),
    }
    # Without an encrypted channel, no key of any room can be sent, so none is named.
    session = {} if code == "m.no_olm" else {"room_id": _room, "session_id": _key}
    return _exactly(content, {**checks, **session})


def _request(content: Mapping[str, Any], device: str) -> bool:
    return _exactly(
        content,
        {
            "from_device": _one_of(device),
            "transaction_id": _random_id,
            "methods": _methods,
            "timestamp": _number,
        },
    )


def _ready(content: Mapping[str, Any], device: str) -> bool:
    return _exactly(
        content,
        {"from_device": _one_of(device), "transaction_id": _random_id, "methods": _methods},
    )


def _start(content: Mapping[str, Any], device: str) -> bool:
    return _exactly(
        content,
        {
            "from_device": _one_of(device),
            "transaction_id": _random_id,
            "method": _one_of("m.sas.v1"),
            "key_agreement_protocols": _some_of(_agreement),
            "hashes": _some_of("sha256"),
            "message_authentication_codes": _some_of(*_macs),
            "short_authentication_string": _strings,
        },
    )


def _accept(content: Mapping[str, Any], _device: str) -> bool:
    return _exactly(
        content,
        {
            "transaction_id": _random_id,
            "key_agreement_protocol": _one_of(_agreement),
            "hash": _one_of("sha256"),
            "message_authentication_code": _one_of(*_macs),
            "short_authentication_string": _strings,
            "commitment": _key,
        },
    )


def _public_key(content: Mapping[str, Any], _device: str) -> bool:
    return _exactly(content, {"transaction_id": _random_id, "key": _key})


def _mac(content: Mapping[str, Any], device: str) -> bool:
    is_identity = _text(f"ed25519:{BYTES_32}")

    def macs(value: Any) -> bool:
        """For the key of this device, and for the person's identity key if there is one."""
        own = f"ed25519:{device}"
        return (
            isinstance(value, Mapping)
            and own in value
            and len(value) <= 2
            and all(key == own or is_identity(key) for key in value)
            and all(_key(mac) for mac in value.values())
        )

    return _exactly(content, {"transaction_id": _random_id, "mac": macs, "keys": _key})


def _done(content: Mapping[str, Any], _device: str) -> bool:
    return _exactly(content, {"transaction_id": _random_id})


def _cancel(content: Mapping[str, Any], _device: str) -> bool:
    code = content.get("code")
    return _exactly(
        content,
        {
            "transaction_id": _random_id,
            "code": _one_of(*CANCELLED),
            "reason": lambda reason: isinstance(code, str) and reason == CANCELLED.get(code),
        },
    )


RULES: Mapping[str, Rule] = {
    "m.room.encrypted": _encrypted,
    "m.room_key.withheld": _withheld,
    "m.key.verification.request": _request,
    "m.key.verification.ready": _ready,
    "m.key.verification.start": _start,
    "m.key.verification.accept": _accept,
    "m.key.verification.key": _public_key,
    "m.key.verification.mac": _mac,
    "m.key.verification.done": _done,
    "m.key.verification.cancel": _cancel,
}


def is_allowed(message_type: Any, content: Any, sender_device: Any) -> bool:
    """May this message go to a device of another person? Never raises."""
    rule = RULES.get(message_type) if isinstance(message_type, str) else None
    return (
        rule is not None
        and isinstance(sender_device, str)
        and isinstance(content, Mapping)
        and rule(content, sender_device)
    )


def allowed_messages(message_type: Any, by_device: Any, sender_device: Any) -> dict[str, Any]:
    """Those of one person's messages that may be delivered. `by_device` is what the client sent."""
    if not isinstance(by_device, Mapping):
        return {}
    return {
        device: content
        for device, content in by_device.items()
        if is_allowed(message_type, content, sender_device)
    }

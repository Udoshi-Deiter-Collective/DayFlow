# SPDX-License-Identifier: AGPL-3.0-only
"""Every message that matrix-js-sdk 45.4.0 sends to devices of other people, one of each form.

Two OlmMachines of @matrix-org/matrix-sdk-crypto-wasm 19.3.1 made the originals: shared a room key,
withheld one for each reason, and compared emoji to the end and up to each kind of cancellation.
Keys, IDs and ciphertext are replaced here by made-up values of the same form.
"""

import base64
from typing import Any

from dayflow_policy.device_messages import CANCELLED, WITHHELD

DEVICE = "0123456789abcdef" * 2
FLOW = "fedcba9876543210" * 2


def base64_of(first: int, length: int = 32) -> str:
    return _encode(bytes((first + step * 7) % 256 for step in range(length)))


def _encode(data: bytes) -> str:
    return base64.b64encode(data).decode().rstrip("=")


def olm_body(length: int) -> str:
    """Begins like every Olm message: version 3, then a field with a key of 32 bytes."""
    return _encode(b"\x03\x0a\x20" + bytes(step * 7 % 256 for step in range(length - 3)))


SENDER_KEY, THEIR_KEY, IDENTITY = base64_of(1), base64_of(2), base64_of(3)
ROOM = "!" + base64_of(4).replace("+", "-").replace("/", "_")
OLD_ROOM = "!AbCdEfGhIjKlMnOpQr:localhost"
METHODS = ["m.sas.v1", "m.qr_code.show.v1", "m.reciprocate.v1"]


def encrypted(kind: int = 0, length: int = 400) -> dict[str, Any]:
    return {
        "algorithm": "m.olm.v1.curve25519-aes-sha2",
        "ciphertext": {THEIR_KEY: {"body": olm_body(length), "type": kind}},
        "org.matrix.msgid": FLOW,
        "sender_key": SENDER_KEY,
    }


def withheld(code: str, room: str = ROOM) -> dict[str, Any]:
    session = {} if code == "m.no_olm" else {"room_id": room, "session_id": base64_of(5)}
    return {
        "algorithm": "m.megolm.v1.aes-sha2",
        "code": code,
        "from_device": DEVICE,
        "reason": WITHHELD[code],
        "sender_key": SENDER_KEY,
        **session,
    }


def cancel(code: str) -> dict[str, Any]:
    return {"code": code, "reason": CANCELLED[code], "transaction_id": FLOW}


def _samples() -> list[tuple[str, dict[str, Any]]]:
    verification = "m.key.verification."
    own_mac = {f"ed25519:{DEVICE}": base64_of(6)}
    return [
        # The length of the last group of four differs.
        *(("m.room.encrypted", encrypted(kind, 399 + kind)) for kind in (0, 1)),
        ("m.room.encrypted", encrypted(1, 401)),
        *(("m.room_key.withheld", withheld(code)) for code in WITHHELD),
        ("m.room_key.withheld", withheld("m.unverified", OLD_ROOM)),
        (
            f"{verification}request",
            {
                "from_device": DEVICE,
                "methods": METHODS,
                "timestamp": 1798155154220,
                "transaction_id": FLOW,
            },
        ),
        (
            f"{verification}ready",
            {"from_device": DEVICE, "methods": ["m.sas.v1"], "transaction_id": FLOW},
        ),
        (
            f"{verification}start",
            {
                "from_device": DEVICE,
                "hashes": ["sha256"],
                "key_agreement_protocols": ["curve25519-hkdf-sha256"],
                "message_authentication_codes": [
                    "hkdf-hmac-sha256",
                    "hkdf-hmac-sha256.v2",
                    "org.matrix.msc3783.hkdf-hmac-sha256",
                ],
                "method": "m.sas.v1",
                "short_authentication_string": ["decimal", "emoji"],
                "transaction_id": FLOW,
            },
        ),
        (
            f"{verification}accept",
            {
                "commitment": base64_of(7),
                "hash": "sha256",
                "key_agreement_protocol": "curve25519-hkdf-sha256",
                "message_authentication_code": "hkdf-hmac-sha256.v2",
                "short_authentication_string": ["decimal", "emoji"],
                "transaction_id": FLOW,
            },
        ),
        (f"{verification}key", {"key": base64_of(8), "transaction_id": FLOW}),
        (
            f"{verification}mac",
            {"keys": base64_of(9), "mac": own_mac, "transaction_id": FLOW},
        ),
        (
            f"{verification}mac",
            {
                "keys": base64_of(9),
                "mac": {**own_mac, f"ed25519:{IDENTITY}": base64_of(10)},
                "transaction_id": FLOW,
            },
        ),
        (f"{verification}done", {"transaction_id": FLOW}),
        *((f"{verification}cancel", cancel(code)) for code in CANCELLED),
    ]


SAMPLES = _samples()

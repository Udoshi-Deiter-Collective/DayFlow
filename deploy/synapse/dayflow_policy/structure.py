# SPDX-License-Identifier: AGPL-3.0-only
"""Rules about the form of rooms and events. They need no relay and no Synapse.

Clients choose everything that arrives here, so each function checks a type before it uses a value.
A function that raises would still mean a refusal, but could leave the content in a log.
"""

import re
from collections.abc import Mapping
from typing import Any

KIND_KEY = "my.dayflow.room_kind"
KINDS = frozenset({"direct", "group"})
ALGORITHM = "m.megolm.v1.aes-sha2"
# More than any room may hold. The relay decides the real limit.
PEOPLE_MAX = 100

POWER_LEVELS = "m.room.power_levels"
STATE_VALUES = {
    "m.room.join_rules": ("join_rule", frozenset({"invite"})),
    "m.room.history_visibility": (
        "history_visibility",
        frozenset({"joined", "invited", "shared"}),
    ),
    "m.room.guest_access": ("guest_access", frozenset({"forbidden"})),
    "m.room.encryption": ("algorithm", frozenset({ALGORITHM})),
}
CREATE_KEYS = frozenset(
    {"preset", "visibility", "invite", "is_direct", "creation_content", "initial_state"}
)
ENCRYPTED_TEXTS = frozenset({"algorithm", "ciphertext", "sender_key", "device_id", "session_id"})
LEVELS = frozenset(
    {
        *("events_default", "state_default", "users_default"),
        *("ban", "kick", "redact", "invite", "historical"),
    }
)


def room_kind(content: Mapping[str, Any]) -> str | None:
    """What the create event says the room is. A room without a kind allows nothing but leaving."""
    kind = content.get(KIND_KEY)
    return kind if isinstance(kind, str) and kind in KINDS else None


def create_content(content: Mapping[str, Any]) -> bool:
    """A room type or additional creators would sit here, and could never be changed again."""
    return (
        set(content) == {KIND_KEY, "room_version"}
        and room_kind(content) is not None
        and isinstance(content["room_version"], str)
    )


def fixed_state(event_type: str, content: Mapping[str, Any]) -> bool:
    """Exactly one key with an allowed value, because any other key would be readable text."""
    rule = STATE_VALUES.get(event_type)
    if rule is None:
        return False
    key, values = rule
    return set(content) == {key} and isinstance(content[key], str) and content[key] in values


def _is_level(value: Any) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def power_levels(content: Mapping[str, Any]) -> bool:
    """The form that Synapse writes for a new room. It names nobody, so all but the creator are equal."""
    events = content.get("events", {})
    return (
        set(content) <= LEVELS | {"events", "users"}
        and content.get("users") == {}
        and _is_level(content.get("users_default"))
        and content["users_default"] == 0
        and all(_is_level(content[key]) for key in LEVELS & set(content))
        and isinstance(events, Mapping)
        and all(re.fullmatch(r"m\.room\.[a-z_]+", name) for name in events)
        and all(_is_level(level) for level in events.values())
    )


def _initial_state(entries: Any) -> bool:
    """Allowed types, each at most once, and guest access among them: the preset would let guests in."""
    if not isinstance(entries, (list, tuple)):
        return False
    seen: set[str] = set()
    for entry in entries:
        if not isinstance(entry, Mapping) or not set(entry) <= {"type", "state_key", "content"}:
            return False
        event_type, content = entry.get("type"), entry.get("content")
        if entry.get("state_key", "") != "" or not isinstance(event_type, str):
            return False
        if event_type in seen or not isinstance(content, Mapping):
            return False
        if not fixed_state(event_type, content):
            return False
        seen.add(event_type)
    return "m.room.guest_access" in seen


def _invitees(value: Any) -> list[str] | None:
    if not isinstance(value, (list, tuple)) or len(value) > PEOPLE_MAX:
        return None
    if not all(isinstance(invitee, str) for invitee in value):
        return None
    return list(value) if len(set(value)) == len(value) else None


def create_request(config: Mapping[str, Any]) -> tuple[str, list[str]] | None:
    """The kind and the invitees of a valid request for a new room, else None.

    Checks the whole request, because a refusal later on would leave a half-made room behind.
    """
    if not isinstance(config, Mapping) or not set(config) <= CREATE_KEYS:
        return None
    if config.get("preset") != "private_chat" or config.get("visibility", "private") != "private":
        return None
    if not isinstance(config.get("is_direct", False), bool):
        return None
    creation = config.get("creation_content")
    if not isinstance(creation, Mapping) or set(creation) != {KIND_KEY}:
        return None
    kind, invitees = room_kind(creation), _invitees(config.get("invite", []))
    if kind is None or invitees is None or not _initial_state(config.get("initial_state")):
        return None
    return kind, invitees


def own_name(user_id: str) -> str:
    """The random part of a Matrix ID, which is also the display name that Synapse gives people."""
    return user_id[1:].split(":", 1)[0]


def member_content(content: Mapping[str, Any], membership: str, target: str) -> bool:
    """For every membership event, one's own leave and a removal included (D-41).

    Everything beyond the membership would be text that reaches someone without encryption, or
    before they agreed to be contacted. Synapse itself adds the name.
    """
    allowed = {"membership", "displayname"} | ({"is_direct"} if membership == "invite" else set())
    if not set(content) <= allowed or content.get("membership") != membership:
        return False
    if not isinstance(content.get("is_direct", False), bool):
        return False
    return "displayname" not in content or content["displayname"] == own_name(target)


def redaction_content(content: Mapping[str, Any], redacts: str | None) -> bool:
    """No reason: it would be readable text."""
    return (
        isinstance(redacts, str) and set(content) == {"redacts"} and content["redacts"] == redacts
    )


def encrypted_content(content: Mapping[str, Any]) -> bool:
    """An encrypted message. The operator can read `m.relates_to`, so a client must put no text there."""
    return (
        set(content) <= ENCRYPTED_TEXTS | {"m.relates_to"}
        and content.get("algorithm") == ALGORITHM
        and isinstance(content.get("ciphertext"), str)
        and all(isinstance(content[key], str) for key in ENCRYPTED_TEXTS & set(content))
        and isinstance(content.get("m.relates_to", {}), Mapping)
    )


# --- Plaintext mode ------------------------------------------------------------------------------
# Readable events, for an installation that has switched encryption off. The forms stay as narrow as
# the client needs, so that nothing else travels in them.

MEDIA_TYPES = frozenset({"m.file", "m.image", "m.audio", "m.video"})
# The writer asked for no card under the links in the text. It can only say yes.
NO_PREVIEW = "my.dayflow.no_preview"
INFO_NUMBERS = frozenset({"size", "w", "h", "duration"})
# Longest emoji, joined sequences included.
REACTION_KEY_MAX = 16


def _media_info(value: Any) -> bool:
    """A thumbnail would name a second file, so it has no place here."""
    return (
        isinstance(value, Mapping)
        and set(value) <= INFO_NUMBERS | {"mimetype"}
        and isinstance(value.get("mimetype", ""), str)
        and all(_is_level(value[key]) for key in INFO_NUMBERS & set(value))
    )


def message_content(content: Mapping[str, Any]) -> bool:
    if not isinstance(content.get("body"), str):
        return False
    msgtype = content.get("msgtype")
    if msgtype == "m.text":
        return set(content) - {NO_PREVIEW} == {"msgtype", "body"} and content.get(NO_PREVIEW, True) is True
    if not isinstance(msgtype, str) or msgtype not in MEDIA_TYPES:
        return False
    url = content.get("url")
    return (
        set(content) <= {"msgtype", "body", "url", "info", "filename"}
        and isinstance(url, str)
        and url.startswith("mxc://")
        and isinstance(content.get("filename", ""), str)
        and _media_info(content.get("info", {}))
    )


def reaction_content(content: Mapping[str, Any]) -> bool:
    relation = content.get("m.relates_to")
    if set(content) != {"m.relates_to"} or not isinstance(relation, Mapping):
        return False
    key = relation.get("key")
    return (
        set(relation) == {"rel_type", "event_id", "key"}
        and relation["rel_type"] == "m.annotation"
        and isinstance(relation["event_id"], str)
        and isinstance(key, str)
        and 0 < len(key) <= REACTION_KEY_MAX
    )

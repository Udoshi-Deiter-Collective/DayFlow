# SPDX-License-Identifier: AGPL-3.0-only
"""Keeps what people publish about themselves from strangers, and free of readable text.

No callback for modules sees these requests, so methods of Synapse are replaced, as in `to_device.py`.
"""

from collections.abc import Iterable, Mapping
from typing import Any

from synapse.module_api import ModuleApi
from synapse.module_api.errors import Codes, SynapseError

from .private_api import checked_method, private_part, store_of

DEVICE_NAME = "device_display_name"


def _without_name(device: Mapping[str, Any]) -> dict[str, Any]:
    unsigned = device.get("unsigned")
    if not isinstance(unsigned, Mapping):
        return dict(device)
    return {**device, "unsigned": {k: v for k, v in unsigned.items() if k != DEVICE_NAME}}


def guard_profiles(api: ModuleApi) -> None:
    """Synapse has settings against a name and a picture, but none against any other field."""
    profiles = private_part(api, "get_profile_handler")
    expected = ("target_user", "requester", "field_name", "new_value")
    checked_method(profiles, "dispatch_set_profile_field", expected)

    async def refuse(**_: Any) -> None:
        raise SynapseError(403, "Profiles cannot be changed.", Codes.FORBIDDEN)

    profiles.dispatch_set_profile_field = refuse


def guard_keys(api: ModuleApi) -> None:
    """Only people who are in a room with someone see their keys or may use one up.

    Otherwise a former contact could still watch someone's devices come and go. As for to-device
    messages, an invitation is not enough. Do not use Synapse's own check that counts invitations
    (MSC4263): it remembers its answers and does not notice when someone leaves (v1.167.1).
    """
    handler = private_part(api, "get_e2e_keys_handler")
    query_devices = checked_method(
        handler, "query_devices", ("query_body", "timeout", "from_user_id", "from_device_id")
    )
    claim_keys = checked_method(
        handler, "claim_one_time_keys", ("query", "user", "timeout", "always_include_fallback_keys")
    )
    share_a_room = checked_method(
        store_of(api), "do_users_share_a_room", ("user_id", "other_user_ids")
    )

    async def visible(asker: str, asked: Iterable[str]) -> set[str]:
        names = set(asked)
        others = sorted(names - {asker})
        # Someone who is in no room yet still needs their own devices.
        return ((await share_a_room(asker, others)) if others else set()) | (names & {asker})

    async def query(
        query_body: dict[str, Any], timeout: int, from_user_id: str, from_device_id: str | None
    ) -> dict[str, Any]:
        asked = query_body.get("device_keys", {})
        allowed = await visible(from_user_id, asked)
        body = {**query_body, "device_keys": {k: v for k, v in asked.items() if k in allowed}}
        answer = await query_devices(body, timeout, from_user_id, from_device_id)
        # A person can write anything into the name of a device.
        devices = {
            user_id: keys
            if user_id == from_user_id
            else {device_id: _without_name(device) for device_id, device in keys.items()}
            for user_id, keys in answer["device_keys"].items()
        }
        # A client takes a missing person for "not answered yet" and asks again at once, without end.
        # Synapse too gives an empty entry for a local name that does not exist.
        hidden: dict[str, Any] = {user_id: {} for user_id in asked if user_id not in allowed}
        return {**answer, "device_keys": {**hidden, **devices}}

    async def claim(
        query: dict[str, Any], user: Any, timeout: int | None, always_include_fallback_keys: bool
    ) -> dict[str, Any]:
        allowed = await visible(user.to_string(), query)
        kept = {name: keys for name, keys in query.items() if name in allowed}
        return await claim_keys(kept, user, timeout, always_include_fallback_keys)

    handler.query_devices = query
    handler.claim_one_time_keys = claim

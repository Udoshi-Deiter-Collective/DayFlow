# SPDX-License-Identifier: AGPL-3.0-only
"""Lets Synapse report new messages to DayFlow's own push gateway and to nothing else.

A pusher makes Synapse tell a server about every message of a person, so its address must not be the
client's choice. No callback for modules sees the request, so the one method that stores a pusher is
replaced. The proxy is not enough: whoever reaches Synapse past it must be refused too.
"""

from typing import Any

from synapse.module_api import ModuleApi
from synapse.module_api.errors import Codes, SynapseError

from .private_api import checked_method, private_part

APP_ID = "my.dayflow.web"
APP_NAME = "DayFlow"
ARGUMENTS = (
    "user_id",
    "kind",
    "app_id",
    "app_display_name",
    "device_display_name",
    "pushkey",
    "lang",
    "data",
)


def allowed(gateway_url: str | None, pusher: dict[str, Any]) -> bool:
    """Only the exact pusher that our client writes. Without a gateway there is none."""
    return (
        gateway_url is not None
        and pusher.get("kind") == "http"
        and pusher.get("app_id") == APP_ID
        # Both names are free text that Synapse would keep, so only ours.
        and pusher.get("app_display_name") == APP_NAME
        and pusher.get("device_display_name") == APP_NAME
        and pusher.get("lang") == "en"
        and pusher.get("profile_tag", "") == ""
        # `event_id_only`: Synapse then sends no sender, room name or content.
        and pusher.get("data") == {"url": gateway_url, "format": "event_id_only"}
    )


def guard_pushers(api: ModuleApi, gateway_url: str | None) -> None:
    pool = private_part(api, "get_pusherpool")
    store = checked_method(pool, "add_or_update_pusher", ARGUMENTS)

    async def guarded(*args: Any, **kwargs: Any) -> Any:
        pusher = {**dict(zip(ARGUMENTS, args)), **kwargs}
        if not allowed(gateway_url, pusher):
            raise SynapseError(403, "This pusher is not allowed.", Codes.FORBIDDEN)
        return await store(*args, **kwargs)

    pool.add_or_update_pusher = guarded

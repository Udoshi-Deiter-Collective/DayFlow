# SPDX-License-Identifier: AGPL-3.0-only
"""Decides who gets which to-device message. Synapse itself lets anyone send anything to anyone.

They carry room keys and verification requests, and no callback for modules sees them (D-28).
"""

import asyncio
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from synapse.module_api import ModuleApi
from synapse.module_api.errors import Codes, SynapseError

from .device_messages import allowed_messages
from .private_api import checked_method, private_part, store_of

logger = logging.getLogger(__name__)

BATCH = 100
Ask = Callable[[str, list[str]], Awaitable[Any]]


def guard_to_device(api: ModuleApi, ask: Ask) -> None:
    """Puts a check before `send_device_message` on Synapse's handler."""
    handler = private_part(api, "get_device_message_handler")
    deliver = checked_method(
        handler, "send_device_message", ("requester", "message_type", "messages")
    )
    share_a_room = checked_method(
        store_of(api), "do_users_share_a_room", ("user_id", "other_user_ids")
    )

    async def permitted(sender: str, targets: list[str]) -> set[str]:
        reply = await ask(sender, targets)
        listed = reply.get("deliverTo") if isinstance(reply, dict) else None
        if not isinstance(listed, list) or not all(isinstance(name, str) for name in listed):
            raise ValueError("malformed reply")
        return set(listed) & set(targets)

    async def reachable(sender: str, others: list[str]) -> set[str]:
        # The relay does not know the rooms, so strangers must be left out before it is asked.
        shared = await share_a_room(sender, others) if others else set()
        asked = sorted(shared & set(others))
        reached: set[str] = set()
        for start in range(0, len(asked), BATCH):
            reached |= await permitted(sender, asked[start : start + BATCH])
        return reached

    async def guarded(requester: Any, message_type: str, messages: dict[str, Any]) -> None:
        if not isinstance(messages, dict):
            raise SynapseError(400, "The messages are not valid.", Codes.BAD_JSON)
        sender = requester.user.to_string()
        # One's own devices get everything: among them, clients also ask for keys and secrets.
        own = {name: m for name, m in messages.items() if name == sender}
        others = {
            name: allowed_messages(message_type, by_device, requester.device_id)
            for name, by_device in messages.items()
            if name != sender
        }
        if any(by_device != messages[name] for name, by_device in others.items()):
            # The client hears nothing of it (D-61). This line is for whoever upgrades the client.
            logger.warning("A device message has a form that is not allowed, left out")
        others = {name: by_device for name, by_device in others.items() if by_device}
        try:
            reached = await reachable(sender, list(others))
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            logger.warning(
                "Policy check failed, denied: action=send_to_device error=%s", type(error).__name__
            )
            # Said aloud and to be tried again, unlike a refusal: if a room key vanished without a
            # word, its receiver could never read the messages that need it (D-42).
            raise SynapseError(503, "Try again shortly.", Codes.UNKNOWN) from None
        # Whoever is left out is not mentioned, or a blocked person could tell.
        kept = {name: m for name, m in others.items() if name in reached}
        await deliver(requester, message_type, {**own, **kept})

    handler.send_device_message = guarded

# SPDX-License-Identifier: AGPL-3.0-only
"""Decides who gets a to-device message. Synapse itself lets anyone send these to anyone.

They carry room keys and verification requests, and no callback for modules sees them (D-28).
"""

import asyncio
import inspect
import logging
from collections.abc import Awaitable, Callable
from typing import Any

from synapse.module_api import ModuleApi
from synapse.module_api.errors import Codes, ConfigError, SynapseError

logger = logging.getLogger(__name__)

BATCH = 100
Ask = Callable[[str, list[str]], Awaitable[Any]]


def _check(owner: Any, name: str, expected: tuple[str, ...]) -> Any:
    """The method, if it still takes what the guard gives it. Else Synapse must not start."""
    method = getattr(owner, name, None)
    try:
        parameters = list(inspect.signature(method).parameters.values())  # type: ignore[arg-type]
    except (TypeError, ValueError):
        raise ConfigError(f"dayflow_policy: Synapse no longer has {name}") from None
    required = [p.name for p in parameters if p.default is inspect.Parameter.empty]
    if tuple(required) != expected or not inspect.iscoroutinefunction(method):
        raise ConfigError(f"dayflow_policy: Synapse has changed {name}")
    return method


def _private_parts(api: ModuleApi) -> tuple[Any, Any]:
    # Private, see README: without these, nothing would hold back messages to strangers.
    try:
        return api._hs.get_device_message_handler(), api._hs.get_datastores().main
    except AttributeError:
        raise ConfigError("dayflow_policy: Synapse has changed its private interface") from None


def guard_to_device(api: ModuleApi, ask: Ask) -> None:
    """Puts a check before `send_device_message` on Synapse's handler."""
    handler, store = _private_parts(api)
    deliver = _check(handler, "send_device_message", ("requester", "message_type", "messages"))
    share_a_room = _check(store, "do_users_share_a_room", ("user_id", "other_user_ids"))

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
        try:
            reached = await reachable(sender, [target for target in messages if target != sender])
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            logger.warning(
                "Policy check failed, denied: action=send_to_device error=%s", type(error).__name__
            )
            # Said aloud and to be tried again, unlike a refusal: if a room key vanished without a
            # word, its receiver could never read the messages that need it (D-42).
            raise SynapseError(503, "Try again shortly.", Codes.UNKNOWN) from None
        # Whoever is left out is not mentioned, or a blocked person could tell.
        kept = {name: m for name, m in messages.items() if name == sender or name in reached}
        await deliver(requester, message_type, kept)

    handler.send_device_message = guarded

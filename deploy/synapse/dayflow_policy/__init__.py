# SPDX-License-Identifier: AGPL-3.0-only
"""Asks the DayFlow relay before Synapse lets people reach each other. No clear yes means no."""

import asyncio
import logging
from dataclasses import dataclass, field
from typing import Any, Literal

from synapse.module_api import (
    NOT_SPAM,
    ModuleApi,
    make_deferred_yieldable,
    run_in_background,
)
from synapse.module_api.errors import Codes, ConfigError
from synapse.types import RoomAlias
from synapse.util.async_helpers import timeout_deferred

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 2.0

Decision = Literal["NOT_SPAM"] | Codes


@dataclass(frozen=True)
class PolicyConfig:
    url: str
    secret: str = field(repr=False)


def _required(config: dict[str, Any], key: str) -> str:
    value = config.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ConfigError(f"dayflow_policy: '{key}' is required and must be text")
    return value


class DayFlowPolicy:
    def __init__(self, config: PolicyConfig, api: ModuleApi) -> None:
        self._config = config
        self._api = api
        api.register_spam_checker_callbacks(
            user_may_invite=self.user_may_invite,
            user_may_create_room=self.user_may_create_room,
            user_may_join_room=self.user_may_join_room,
            user_may_create_room_alias=self.user_may_create_room_alias,
            user_may_publish_room=self.user_may_publish_room,
            user_may_send_3pid_invite=self.user_may_send_3pid_invite,
        )

    @staticmethod
    def parse_config(config: dict[str, Any]) -> PolicyConfig:
        return PolicyConfig(url=_required(config, "url"), secret=_required(config, "secret"))

    async def user_may_invite(self, inviter: str, invitee: str, room_id: str) -> Decision:
        return await self._decide(
            {"action": "invite", "userId": inviter, "targetUserId": invitee, "roomId": room_id}
        )

    async def user_may_create_room(self, user_id: str, room_config: dict[str, Any]) -> Decision:
        # The settings hold the room name and invite list, which Phase 1 has no use for.
        return await self._decide({"action": "create_room", "userId": user_id})

    async def user_may_join_room(self, user_id: str, room_id: str, is_invited: bool) -> Decision:
        return await self._decide(
            {"action": "join_room", "userId": user_id, "roomId": room_id, "invited": is_invited}
        )

    async def user_may_create_room_alias(self, user_id: str, room_alias: RoomAlias) -> Decision:
        return await self._decide({"action": "create_room_alias", "userId": user_id})

    async def user_may_publish_room(self, user_id: str, room_id: str) -> Decision:
        return await self._decide({"action": "publish_room", "userId": user_id, "roomId": room_id})

    async def user_may_send_3pid_invite(
        self, inviter: str, medium: str, address: str, room_id: str
    ) -> Decision:
        # An email address or phone number of someone outside DayFlow must not leave Synapse.
        return await self._decide(
            {"action": "send_3pid_invite", "userId": inviter, "roomId": room_id}
        )

    async def _decide(self, body: dict[str, Any]) -> Decision:
        try:
            reply = await self._ask(body)
            allowed = isinstance(reply, dict) and reply.get("allow") is True
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type: the message or traceback can hold user IDs or the reply.
            logger.warning(
                "Policy check failed, denied: action=%s error=%s",
                body["action"],
                type(error).__name__,
            )
            return Codes.FORBIDDEN
        if allowed:
            return NOT_SPAM
        if not isinstance(reply, dict) or reply.get("allow") is not False:
            logger.warning(
                "Policy check failed, denied: action=%s error=MalformedReply", body["action"]
            )
        return Codes.FORBIDDEN

    async def _ask(self, body: dict[str, Any]) -> Any:
        request = run_in_background(
            self._api.http_client.post_json_get_json,
            self._config.url,
            body,
            headers={b"Authorization": [b"Bearer " + self._config.secret.encode()]},
        )
        # The client's own timeout is 60 seconds and does not cover the response body.
        # `_hs` is private: recheck it on every Synapse upgrade.
        limited = timeout_deferred(
            deferred=request, timeout=TIMEOUT_SECONDS, clock=self._api._hs.get_clock()
        )
        return await make_deferred_yieldable(limited)

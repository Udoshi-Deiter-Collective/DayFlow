# SPDX-License-Identifier: AGPL-3.0-only
"""Accepts, for the people of a chat, the invitation to its room.

In an encrypted chat nothing can be sealed for someone who has only been invited: their keys are not
shown until they have joined, and they may be away. The relay knows who is in the chat and asks here.
Only an open invitation is accepted, so nobody is put anywhere that they were not asked to.
"""

import asyncio
import hmac
import logging
from typing import Any

from synapse.http.site import SynapseRequest
from synapse.module_api import (
    DirectServeJsonResource,
    ModuleApi,
    parse_json_object_from_request,
)
from synapse.module_api.errors import Codes, SynapseError

from .private_api import checked_method, private_part, store_of

logger = logging.getLogger(__name__)

# Not below /_synapse/client: by custom, proxies open that part to everyone.
JOIN_CHAT_PATH = "/_synapse/dayflow/join_chat"


class JoinChat(DirectServeJsonResource):
    def __init__(self, api: ModuleApi, secret: str) -> None:
        super().__init__(clock=private_part(api, "get_clock"))
        self._api = api
        self._expected = b"Bearer " + secret.encode()
        self._rooms_of = checked_method(
            store_of(api),
            "get_rooms_for_local_user_where_membership_is",
            ("user_id", "membership_list"),
        )

    async def _async_render_POST(self, request: SynapseRequest) -> tuple[int, Any]:
        given = request.requestHeaders.getRawHeaders(b"Authorization", [])
        if len(given) != 1 or not hmac.compare_digest(given[0], self._expected):
            raise SynapseError(401, "Not authorized.", Codes.MISSING_TOKEN)
        body = parse_json_object_from_request(request)
        room_id, user_ids = body.get("roomId"), body.get("userIds")
        if (
            set(body) != {"roomId", "userIds"}
            or not isinstance(room_id, str)
            or not isinstance(user_ids, list)
            or not all(isinstance(u, str) and self._api.is_mine(u) for u in user_ids)
        ):
            raise SynapseError(400, "The request is not valid.", Codes.BAD_JSON)
        try:
            for user_id in user_ids:
                await self._join(user_id, room_id)
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type, as everywhere: the message can hold user and room IDs.
            logger.warning("A chat could not be joined: error=%s", type(error).__name__)
            raise SynapseError(503, "Try again shortly.", Codes.UNKNOWN) from None
        return 200, {}

    async def _join(self, user_id: str, room_id: str) -> None:
        invited = await self._rooms_of(user_id, ("invite",))
        if all(room.room_id != room_id for room in invited):
            return
        await self._api.update_room_membership(
            sender=user_id, target=user_id, room_id=room_id, new_membership="join"
        )

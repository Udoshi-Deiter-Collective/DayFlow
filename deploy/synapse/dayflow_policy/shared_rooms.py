# SPDX-License-Identifier: AGPL-3.0-only
"""Tells the relay which rooms two people share, open invitations included.

After a block, the relay takes one of them out of these rooms (D-62). Matrix itself does not say
enough: a sync names nobody in a room that one is only invited to, and leaves out invitations from
people on one's ignore list.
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

from . import structure
from .private_api import checked_method, private_part, store_of

logger = logging.getLogger(__name__)

# Not below /_synapse/client: by custom, proxies open that part to everyone.
PATH = "/_synapse/dayflow/shared_rooms"
MEMBER = "m.room.member"
CREATE = "m.room.create"
PRESENT = ("join", "invite")


class SharedRooms(DirectServeJsonResource):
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
        user_id, other_id = body.get("userId"), body.get("otherUserId")
        if (
            set(body) != {"userId", "otherUserId"}
            or not all(isinstance(name, str) and self._api.is_mine(name) for name in body.values())
            or user_id == other_id
        ):
            raise SynapseError(400, "The request is not valid.", Codes.BAD_JSON)
        try:
            return 200, {"rooms": await self._shared(user_id, other_id)}
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type, as everywhere: the message can hold user and room IDs.
            logger.warning("Shared rooms could not be listed: error=%s", type(error).__name__)
            raise SynapseError(503, "Try again shortly.", Codes.UNKNOWN) from None

    async def _shared(self, user_id: str, other_id: str) -> list[dict[str, Any]]:
        theirs = {room.room_id for room in await self._rooms_of(other_id, PRESENT)}
        return [
            await self._describe(room)
            for room in await self._rooms_of(user_id, PRESENT)
            # Whoever sent an invitation may have left since.
            if room.room_id in theirs or (room.membership == "invite" and room.sender == other_id)
        ]

    async def _describe(self, room: Any) -> dict[str, Any]:
        state = await self._api.get_room_state(room.room_id, [(CREATE, ""), (MEMBER, None)])
        create = state.get((CREATE, ""))
        return {
            "roomId": room.room_id,
            "kind": None if create is None else structure.room_kind(create.content),
            "membership": room.membership,
            "inviterId": room.sender if room.membership == "invite" else None,
            "members": [
                {"userId": user_id, "membership": event.content.get("membership")}
                for (event_type, user_id), event in sorted(state.items())
                if event_type == MEMBER and event.content.get("membership") in PRESENT
            ],
        }

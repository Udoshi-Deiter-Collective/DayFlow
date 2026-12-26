# SPDX-License-Identifier: AGPL-3.0-only
"""Tells the relay who is in a room, if the person who asks has joined it.

The relay decides with it who may enter a call, and asks again while the call goes on. It needs open
invitations too, because the rules for writing count them, and a call has the same rules.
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
CALL_PEOPLE_PATH = "/_synapse/dayflow/call_people"
MEMBER = "m.room.member"
CREATE = "m.room.create"
PRESENT = ("join", "invite")


class CallPeople(DirectServeJsonResource):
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
        user_id, room_id = body.get("userId"), body.get("roomId")
        if (
            set(body) != {"userId", "roomId"}
            or not isinstance(user_id, str)
            or not self._api.is_mine(user_id)
            or not isinstance(room_id, str)
        ):
            raise SynapseError(400, "The request is not valid.", Codes.BAD_JSON)
        try:
            return 200, {"room": await self._room(user_id, room_id)}
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type, as everywhere: the message can hold user and room IDs.
            logger.warning("People of a call could not be listed: error=%s", type(error).__name__)
            raise SynapseError(503, "Try again shortly.", Codes.UNKNOWN) from None

    async def _room(self, user_id: str, room_id: str) -> dict[str, Any] | None:
        """None whenever there is nothing to tell, so that no reason can be told apart."""
        # First, because Synapse has no state to give for a room that does not exist.
        if all(room.room_id != room_id for room in await self._rooms_of(user_id, ("join",))):
            return None
        state = await self._api.get_room_state(room_id, [(CREATE, ""), (MEMBER, None)])
        create = state.get((CREATE, ""))
        kind = None if create is None else structure.room_kind(create.content)
        if kind is None:
            return None
        members = {
            name: event.content.get("membership")
            for (event_type, name), event in sorted(state.items())
            if event_type == MEMBER and event.content.get("membership") in PRESENT
        }
        if members.get(user_id) != "join":
            return None
        return {
            "kind": kind,
            "members": [{"userId": n, "membership": m} for n, m in members.items()],
        }

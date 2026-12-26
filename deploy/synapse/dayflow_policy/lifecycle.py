# SPDX-License-Identifier: AGPL-3.0-only
"""Ends data for the relay: erases one account, or runs the retention that the configuration sets.

Both are asked for with the policy secret, so that no Synapse admin user is needed, and none may
exist: an admin bypasses the contact rules. No proxy may pass these paths on.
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
from synapse.types import create_requester

from .private_api import checked_method, private_part, store_of

logger = logging.getLogger(__name__)

# Not below /_synapse/client: by custom, proxies open that part to everyone.
ERASE_PATH = "/_synapse/dayflow/erase"
RETENTION_PATH = "/_synapse/dayflow/retention"

REDACTION = "m.room.redaction"
# Everything a person can have written. The readable ones exist only where plaintext mode is or was on.
WRITTEN = ["m.room.encrypted", "m.room.message", "m.reaction"]
# More than anyone can send in the year that messages are kept.
EVENTS_PER_ROOM = 1_000_000
MEDIA_PAGE = 100


class _SecretResource(DirectServeJsonResource):
    def __init__(self, api: ModuleApi, secret: str) -> None:
        super().__init__(clock=private_part(api, "get_clock"))
        self._api = api
        self._expected = b"Bearer " + secret.encode()

    async def _async_render_POST(self, request: SynapseRequest) -> tuple[int, Any]:
        given = request.requestHeaders.getRawHeaders(b"Authorization", [])
        if len(given) != 1 or not hmac.compare_digest(given[0], self._expected):
            raise SynapseError(401, "Not authorized.", Codes.MISSING_TOKEN)
        body = parse_json_object_from_request(request)
        try:
            await self._run(body)
        except SynapseError:
            raise
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type, as everywhere: the message can hold user and room IDs.
            logger.warning("Data could not be ended: error=%s", type(error).__name__)
            raise SynapseError(503, "Try again shortly.", Codes.UNKNOWN) from None
        return 200, {}

    async def _run(self, body: dict[str, Any]) -> None:
        raise NotImplementedError


class Erasure(_SecretResource):
    """Redacts the person's messages, deletes their files and deactivates the account.

    In that order: a deactivated account has left its rooms and can redact nothing. Every step can be
    repeated. Messages in rooms that the person had already left stay, as they were sent, until
    retention ends them.
    """

    def __init__(self, api: ModuleApi, secret: str) -> None:
        super().__init__(api, secret)
        store = store_of(api)
        self._rooms_of = checked_method(
            store,
            "get_rooms_for_local_user_where_membership_is",
            ("user_id", "membership_list"),
        )
        self._events_of = checked_method(
            store, "get_events_sent_by_user_in_room", ("user_id", "room_id", "limit")
        )
        self._events = checked_method(store, "get_events_as_list", ("event_ids",))
        self._room_version = checked_method(store, "get_room_version", ("room_id",))
        self._media_of = checked_method(
            store, "get_local_media_by_user_paginate", ("start", "limit", "user_id")
        )
        self._delete_media = checked_method(
            private_part(api, "get_media_repository"), "delete_local_media_ids", ("media_ids",)
        )
        self._deactivate = checked_method(
            private_part(api, "get_deactivate_account_handler"),
            "deactivate_account",
            ("user_id", "erase_data", "requester"),
        )
        # Whose own redactions go through without the relay, which refuses a deleted account.
        self.erasing: set[str] = set()

    async def _run(self, body: dict[str, Any]) -> None:
        user_id = body.get("userId")
        if set(body) != {"userId"} or not isinstance(user_id, str) or not self._api.is_mine(user_id):
            raise SynapseError(400, "The request is not valid.", Codes.BAD_JSON)
        if await self._api.check_user_exists(user_id) is None:
            return  # they never signed in to the homeserver
        info = await self._api.get_userinfo_by_id(user_id)
        is_active = info is None or not info.is_deactivated
        if is_active:
            await self._redact(user_id)
        await self._remove_media(user_id)
        if is_active:
            await self._deactivate(user_id, True, create_requester(user_id), by_admin=False)

    async def _redact(self, user_id: str) -> None:
        self.erasing.add(user_id)
        try:
            for room in await self._rooms_of(user_id, ("join",)):
                await self._redact_room(user_id, room.room_id)
        finally:
            self.erasing.discard(user_id)

    async def _redact_room(self, user_id: str, room_id: str) -> None:
        ids = await self._events_of(user_id, room_id, EVENTS_PER_ROOM, filter=WRITTEN)
        if not ids:
            return
        in_content = (await self._room_version(room_id)).updated_redaction_rules
        for event in await self._events(ids):
            if "redacted_by" in event.unsigned or "redacted_because" in event.unsigned:
                continue
            redaction: dict[str, Any] = {
                "type": REDACTION,
                "room_id": room_id,
                "sender": user_id,
                "content": {"redacts": event.event_id} if in_content else {},
            }
            if not in_content:
                redaction["redacts"] = event.event_id
            await self._api.create_and_send_event_into_room(redaction)

    async def _remove_media(self, user_id: str) -> None:
        ids: list[str] = []
        total = 1
        while len(ids) < total:
            page, total = await self._media_of(len(ids), MEDIA_PAGE, user_id)
            if not page:
                break
            ids.extend(media.media_id for media in page)
        if ids:
            removed, _ = await self._delete_media(ids)
            if len(removed) != len(ids):
                raise RuntimeError("some files could not be deleted")


class Retention(_SecretResource):
    """Runs now what Synapse runs by itself: the purge of old messages and of old files.

    It deletes nothing that the configured lifetimes would not delete. It is there so that retention
    can be checked in storage without waiting a day. The purge of messages may still be running when
    the answer arrives.
    """

    def __init__(self, api: ModuleApi, secret: str) -> None:
        super().__init__(api, secret)
        self._purge_history = checked_method(
            private_part(api, "get_pagination_handler"),
            "purge_history_for_rooms_in_range",
            ("min_ms", "max_ms"),
        )
        self._purge_media = checked_method(
            private_part(api, "get_media_repository"), "_apply_media_retention_rules", ()
        )

    async def _run(self, body: dict[str, Any]) -> None:
        if body:
            raise SynapseError(400, "The request is not valid.", Codes.BAD_JSON)
        await self._purge_media()
        await self._purge_history(None, None)

# SPDX-License-Identifier: AGPL-3.0-only
"""Asks the DayFlow relay before Synapse lets people reach each other. No clear yes means no."""

import asyncio
import logging
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from typing import Any, Literal

from synapse.events import EventBase
from synapse.module_api import (
    NOT_SPAM,
    ModuleApi,
    make_deferred_yieldable,
    run_in_background,
)
from synapse.module_api.errors import Codes, ConfigError
from synapse.types import RoomAlias
from synapse.util.async_helpers import timeout_deferred

from . import structure
from .call_people import CALL_PEOPLE_PATH, CallPeople
from .group_people import GROUP_PEOPLE_PATH, GroupPeople
from .identity import guard_identity
from .lifecycle import ERASE_PATH, RETENTION_PATH, Erasure, Retention
from .lookups import guard_keys, guard_profiles
from .join_chat import JOIN_CHAT_PATH, JoinChat
from .private_api import checked_method, store_of
from .pushers import guard_pushers
from .shared_rooms import PATH, SharedRooms
from .to_device import guard_to_device

logger = logging.getLogger(__name__)

TIMEOUT_SECONDS = 2.0

MEMBER = "m.room.member"
CREATE = "m.room.create"
REDACTION = "m.room.redaction"
ENCRYPTED = "m.room.encrypted"
MESSAGE = "m.room.message"
REACTION = "m.reaction"
ENCRYPTION = "m.room.encryption"
# What may be readable when the installation has switched encryption off.
PLAIN = {MESSAGE: structure.message_content, REACTION: structure.reaction_content}

Decision = Literal["NOT_SPAM"] | Codes
Question = dict[str, Any]
State = Mapping[tuple[str, str], EventBase]
Classify = Callable[[], Awaitable[bool | Question]]


@dataclass(frozen=True)
class PolicyConfig:
    url: str
    secret: str = field(repr=False)
    # DayFlow's push gateway. None: no pusher at all.
    push_url: str | None = None
    # Readable messages and reactions as well as encrypted ones. Off unless set.
    plaintext: bool = False


def _required(config: dict[str, Any], key: str) -> str:
    value = config.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ConfigError(f"dayflow_policy: '{key}' is required and must be text")
    return value


@dataclass(frozen=True)
class Room:
    kind: str
    creator: str
    # Who is in the room or invited, before the event.
    members: Mapping[str, str]
    state: State


def _members(state: State) -> dict[str, str]:
    members = {}
    for (event_type, user_id), event in state.items():
        if event_type != MEMBER:
            continue
        membership = event.content.get("membership")
        if membership in ("join", "invite"):
            members[user_id] = membership
        elif membership != "leave":
            # No rule here lets this happen, so the state is not what the rules expect.
            raise ValueError("unknown membership")
    return members


def _read_room(state: State) -> Room | None:
    """None for a room that says nothing of its kind, or that is larger than any may be."""
    create = state.get((CREATE, ""))
    kind = structure.room_kind(create.content) if create is not None else None
    members = _members(state)
    if create is None or kind is None or len(members) > structure.PEOPLE_MAX:
        return None
    return Room(kind=kind, creator=create.sender, members=members, state=state)


def _question(event: EventBase, room: Room, **more: str) -> Question:
    return {
        "action": "send_event",
        "eventType": event.type,
        "userId": event.sender,
        "roomId": event.room_id,
        "roomKind": room.kind,
        "members": [
            {"userId": user_id, "membership": membership}
            for user_id, membership in room.members.items()
        ],
        **more,
    }


def _member_event(event: EventBase, target: str, room: Room) -> bool | Question:
    """Everything but one's own leave. A ban and a knock have no rule, so they are refused."""
    membership = event.content.get("membership")
    if not isinstance(membership, str):
        return False
    if not structure.member_content(event.content, membership, target):
        return False
    current = room.members.get(target)
    if membership == "invite":
        if current is not None:
            return False
        return _question(event, room, membership="invite", targetUserId=target)
    if membership == "join" and target == event.sender:
        if set(room.state) == {(CREATE, "")}:
            return target == room.creator  # the second event of every room
        if current != "invite":
            return False
        inviter = room.state[(MEMBER, target)].sender
        return _question(event, room, membership="join", inviterUserId=inviter)
    if membership == "leave":
        return room.kind == "group" and event.sender == room.creator and current is not None
    return False


def _state_event(event: EventBase, state_key: str, room: Room) -> bool:
    """What Synapse writes for a new room. Each is set once, by the creator, and then stays."""
    if event.type == structure.POWER_LEVELS:
        is_valid = structure.power_levels(event.content)
    else:
        is_valid = structure.fixed_state(event.type, event.content)
    is_new = state_key == "" and (event.type, "") not in room.state
    return is_valid and is_new and event.sender == room.creator


def _message(event: EventBase, room: Room, plaintext: bool) -> bool | Question:
    if plaintext and event.type in PLAIN:
        # What a room has sealed stays sealed. Reactions are readable everywhere.
        if event.type == MESSAGE and (ENCRYPTION, "") in room.state:
            return False
        return PLAIN[event.type](event.content) and _question(event, room)
    if event.type == ENCRYPTED:
        return structure.encrypted_content(event.content) and _question(event, room)
    if event.type == REDACTION:
        # Without its state, such as the encryption event, a room would lose its protection.
        in_force = {current.event_id for current in room.state.values()}
        is_valid = structure.redaction_content(event.content, event.redacts)
        return is_valid and event.redacts not in in_force and _question(event, room)
    return False


def classify(event: EventBase, state: State, plaintext: bool = False) -> bool | Question:
    """An answer, or the question for the relay. Whatever has no rule here is refused."""
    state_key = event.get_state_key()
    if (
        event.type == MEMBER
        and state_key == event.sender
        and event.content.get("membership") == "leave"
    ):
        # First, and in any room: nobody may be held in a room, also while the relay is down.
        return structure.member_content(event.content, "leave", event.sender)
    if event.type == CREATE:
        return state_key == "" and not state and structure.create_content(event.content)
    room = _read_room(state)
    if room is None:
        return False
    if state_key is None:
        return _message(event, room, plaintext)
    if event.type == MEMBER:
        return _member_event(event, state_key, room)
    return _state_event(event, state_key, room)


def _asking(question: Question) -> Classify:
    async def ask() -> Question:
        return question

    return ask


class DayFlowPolicy:
    def __init__(self, config: PolicyConfig, api: ModuleApi) -> None:
        self._config = config
        self._api = api
        self._find_event = checked_method(store_of(api), "get_event", ("event_id",))
        guard_to_device(api, self._ask_who_may_receive)
        guard_profiles(api)
        guard_keys(api)
        guard_identity(api, self._ask)
        guard_pushers(api, config.push_url)
        api.register_web_resource(PATH, SharedRooms(api, config.secret))
        api.register_web_resource(GROUP_PEOPLE_PATH, GroupPeople(api, config.secret))
        api.register_web_resource(CALL_PEOPLE_PATH, CallPeople(api, config.secret))
        api.register_web_resource(JOIN_CHAT_PATH, JoinChat(api, config.secret))
        self._erasure = Erasure(api, config.secret)
        api.register_web_resource(ERASE_PATH, self._erasure)
        api.register_web_resource(RETENTION_PATH, Retention(api, config.secret))
        # Sees every event of every room, by whatever path it comes (D-23).
        api.register_third_party_rules_callbacks(check_event_allowed=self.check_event_allowed)
        # Second checks, except for a new room: only there a refusal leaves no room behind.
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
        return PolicyConfig(
            url=_required(config, "url"),
            secret=_required(config, "secret"),
            push_url=config.get("push_url") or None,
            plaintext=config.get("plaintext") is True,
        )

    async def check_event_allowed(self, event: EventBase, state: State) -> tuple[bool, None]:
        # An account that is being erased takes back its own messages. The relay has no account to
        # answer for any more.
        if event.type == REDACTION and event.sender in self._erasure.erasing:
            is_valid = structure.redaction_content(event.content, event.redacts)
            return is_valid and await self._redacts_own_message(event), None

        async def question() -> bool | Question:
            answer = classify(event, state, self._config.plaintext)
            if answer is not False and event.type == REDACTION:
                return answer if await self._redacts_own_message(event) else False
            return answer

        return await self._allowed("send_event", question), None

    async def _redacts_own_message(self, event: EventBase) -> bool:
        """Matrix lets the creator of a room delete everything in it, what others wrote included.

        It also accepts any text as the ID of an event that does not exist.
        """
        target = await self._find_event(event.redacts, allow_none=True)
        return (
            target is not None
            # Also with plaintext turned off again: taking back adds nothing that can be read.
            and (target.type == ENCRYPTED or target.type in PLAIN)
            and target.get_state_key() is None
            and target.room_id == event.room_id
            and target.sender == event.sender
        )

    async def user_may_create_room(self, user_id: str, room_config: dict[str, Any]) -> Decision:
        async def question() -> bool | Question:
            request = structure.create_request(room_config)
            if request is None:
                return False
            kind, invitees = request
            return {
                "action": "create_room",
                "userId": user_id,
                "roomKind": kind,
                "invitees": invitees,
            }

        return await self._decide("create_room", question)

    async def user_may_invite(self, inviter: str, invitee: str, room_id: str) -> Decision:
        question = {"userId": inviter, "targetUserId": invitee, "roomId": room_id}
        return await self._decide("invite", _asking({"action": "invite", **question}))

    async def user_may_join_room(self, user_id: str, room_id: str, is_invited: bool) -> Decision:
        question = {"userId": user_id, "roomId": room_id, "invited": is_invited}
        return await self._decide("join_room", _asking({"action": "join_room", **question}))

    async def user_may_create_room_alias(self, user_id: str, room_alias: RoomAlias) -> Decision:
        return Codes.FORBIDDEN

    async def user_may_publish_room(self, user_id: str, room_id: str) -> Decision:
        return Codes.FORBIDDEN

    async def user_may_send_3pid_invite(
        self, inviter: str, medium: str, address: str, room_id: str
    ) -> Decision:
        return Codes.FORBIDDEN

    async def _decide(self, action: str, question: Classify) -> Decision:
        return NOT_SPAM if await self._allowed(action, question) else Codes.FORBIDDEN

    async def _allowed(self, action: str, question: Classify) -> bool:
        """The one place that turns an answer into a yes. Every failure is a no."""
        try:
            asked = await question()
            if isinstance(asked, bool):
                return asked
            reply = await self._ask(asked)
            allow = reply.get("allow") if isinstance(reply, dict) else None
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type: the message or traceback can hold user IDs or the reply.
            logger.warning(
                "Policy check failed, denied: action=%s error=%s", action, type(error).__name__
            )
            return False
        if not isinstance(allow, bool):
            logger.warning("Policy check failed, denied: action=%s error=MalformedReply", action)
        return allow is True

    async def _ask_who_may_receive(self, sender: str, targets: list[str]) -> Any:
        return await self._ask(
            {"action": "send_to_device", "userId": sender, "targetUserIds": targets}
        )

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

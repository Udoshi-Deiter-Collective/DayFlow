# SPDX-License-Identifier: AGPL-3.0-only
"""Lets nobody replace a person's identity keys without the relay's yes.

Synapse would ask for a password here, which no DayFlow account has. So its question is switched
off and this guard takes its place, inside the method that stores the keys. A first setup and the
same keys sent again need no yes. Everything else does, and no clear yes means no.
"""

import asyncio
import logging
import re
from collections.abc import Awaitable, Callable, Mapping
from typing import Any

from synapse.logging.context import make_deferred_yieldable, run_in_background
from synapse.module_api import ModuleApi
from synapse.module_api.errors import Codes, ConfigError, SynapseError
from synapse.util.async_helpers import Linearizer, timeout_deferred

from .private_api import check_columns, checked_method, private_part, store_of

logger = logging.getLogger(__name__)

# As long as a permission of the relay lives. After it, a late report can hit nothing.
CLOSED_SECONDS = 600.0
# Each closed key may have a report under way, so their number per person has a limit.
CLOSED_MAX = 8
FIRST_RETRY_SECONDS = 1.0
LAST_RETRY_SECONDS = 30.0

# The reading of Synapse's records, before the relay is asked. After it, the answer is "unknown".
READ_SECONDS = 1.0
# What a recovery setup leaves in Synapse: stored secrets, and versions of the key backup. A
# deletion empties such a row or marks it, and leaves it there. Only the end of the account
# removes rows (read in Synapse 1.167.1: account_data.py, e2e_room_keys.py, deactivate_account.py).
# `_` stands for any one character in LIKE. That can only find more, which is the safe side.
SETUP_TYPES = ("m.secret_storage.%", "m.cross_signing.%", "m.megolm_backup.%")
READ_COLUMNS = {
    "account_data": ("user_id", "account_data_type"),
    "e2e_room_keys_versions": ("user_id",),
}

PARTS = {"master_key": "master", "self_signing_key": "self_signing", "user_signing_key": "user_signing"}
PUBLIC_KEY = re.compile(r"[A-Za-z0-9+/]{43}")

Ask = Callable[[dict[str, Any]], Awaitable[Any]]


class Unreadable(Exception):
    """What is stored cannot be told. Never the same as nothing stored."""


def public_key(key: Any) -> str | None:
    """The one public key of an identity key, or None if it has another form."""
    keys = key.get("keys") if isinstance(key, Mapping) else None
    if not isinstance(keys, Mapping) or len(keys) != 1:
        return None
    [(name, value)] = keys.items()
    if not isinstance(value, str) or not PUBLIC_KEY.fullmatch(value) or name != f"ed25519:{value}":
        return None
    return value


def has_setup_rows(txn: Any, user_id: str) -> bool:
    """Whether Synapse ever stored a part of a recovery setup for this person. Reads only."""
    types = " OR ".join("account_data_type LIKE ?" for _ in SETUP_TYPES)
    txn.execute(
        f"SELECT 1 FROM account_data WHERE user_id = ? AND ({types}) LIMIT 1",
        (user_id, *SETUP_TYPES),
    )
    if txn.fetchone() is not None:
        return True
    txn.execute("SELECT 1 FROM e2e_room_keys_versions WHERE user_id = ? LIMIT 1", (user_id,))
    return txn.fetchone() is not None


def _refusal() -> SynapseError:
    # One text for every cause, so that the answer says nothing about the relay or the account.
    return SynapseError(403, "The identity keys cannot be replaced.", Codes.FORBIDDEN)


def _lock(clock: Any) -> Linearizer:
    try:
        lock = Linearizer(name="dayflow_identity", clock=clock)
        lock.queue  # the one method that is used
    except (TypeError, AttributeError):
        raise ConfigError("dayflow_policy: Synapse has changed Linearizer") from None
    return lock


class Closed:
    """Keys that were asked about. Each is asked about once, so a late report hits nothing new."""

    def __init__(self, now: Callable[[], float]) -> None:
        self._now = now
        self._until: dict[tuple[str, str], float] = {}

    def _current(self) -> dict[tuple[str, str], float]:
        now = self._now()
        self._until = {key: until for key, until in self._until.items() if until > now}
        return self._until

    def has(self, user_id: str, master: str) -> bool:
        return (user_id, master) in self._current()

    def is_full(self, user_id: str) -> bool:
        return sum(1 for name, _ in self._current() if name == user_id) >= CLOSED_MAX

    def add(self, user_id: str, master: str) -> float:
        until = self._now() + CLOSED_SECONDS
        self._until = {**self._current(), (user_id, master): until}
        return until


def guard_identity(api: ModuleApi, ask: Ask) -> None:
    """Replaces Synapse's question and its upload together, or Synapse does not start."""
    handler = private_part(api, "get_e2e_keys_handler")
    clock = private_part(api, "get_clock")
    is_set_up = checked_method(handler, "check_cross_signing_setup", ("user_id",))
    # Not replaced. It answers the same keys sent again before the guard is reached.
    checked_method(handler, "has_different_keys", ("user_id", "body"))
    upload = checked_method(handler, "upload_signing_keys_for_user", ("user_id", "keys"))
    stored_key = checked_method(store_of(api), "get_e2e_cross_signing_key", ("user_id", "key_type"))
    check_columns(api, READ_COLUMNS)
    lock = _lock(clock)
    closed = Closed(clock.time)

    async def recovery_setup(user_id: str) -> str:
        """`never` only if that was read. An error, a late or an odd answer is `unknown`."""
        try:
            read = run_in_background(
                api.run_db_interaction, "dayflow_recovery_setup", has_setup_rows, user_id
            )
            limited = timeout_deferred(deferred=read, timeout=READ_SECONDS, clock=clock)
            found = await make_deferred_yieldable(limited)
        except (Exception, asyncio.CancelledError) as error:
            logger.warning(
                "The records of a recovery setup could not be read: error=%s", type(error).__name__
            )
            return "unknown"
        if found is True:
            return "exists"
        return "never" if found is False else "unknown"

    async def stored(user_id: str) -> dict[str, Any]:
        """Empty only if there is certainly no identity."""
        state = await is_set_up(user_id)
        if not isinstance(state, tuple) or len(state) != 2 or not isinstance(state[0], bool):
            raise Unreadable
        found = {}
        for name, key_type in PARTS.items():
            key = await stored_key(user_id, key_type)
            if key is None:
                continue
            if public_key(key) is None:
                raise Unreadable
            found[name] = key
        # Two sources, and a part without a master key, must not disagree.
        if state[0] != ("master_key" in found) or (found and "master_key" not in found):
            raise Unreadable
        return found

    async def tell(question: dict[str, Any], field: str) -> bool:
        """Only this exact answer is a yes. Every failure is a no."""
        action = question["action"]
        try:
            reply = await ask(question)
            value = reply.get(field) if isinstance(reply, dict) else None
        # asyncio's CancelledError is not an Exception; Twisted's is.
        except (Exception, asyncio.CancelledError) as error:
            # Only the type: the message can hold the user ID or the reply.
            logger.warning(
                "Policy check failed, denied: action=%s error=%s", action, type(error).__name__
            )
            return False
        if not isinstance(value, bool):
            logger.warning("Policy check failed, denied: action=%s error=MalformedReply", action)
        return value is True

    async def report(user_id: str, master: str, outcome: str, until: float) -> None:
        question = {
            "action": "identity_outcome",
            "userId": user_id,
            "masterKey": master,
            "outcome": outcome,
        }
        delay = FIRST_RETRY_SECONDS
        while not await tell(question, "recorded"):
            if clock.time() + delay >= until:
                logger.warning("An identity outcome was not recorded: outcome=%s", outcome)
                return
            await api.sleep(delay)
            delay = min(delay * 2, LAST_RETRY_SECONDS)

    def close(user_id: str, master: str, outcome: str) -> None:
        """From here on this key is asked about no more, and the relay hears how it ended."""
        until = closed.add(user_id, master)
        api.run_as_background_process(
            "dayflow_identity_outcome", report, user_id, master, outcome, until
        )

    async def still_stored(user_id: str, old: Any) -> bool:
        try:
            return bool(await stored_key(user_id, "master") == old)
        except (Exception, asyncio.CancelledError):
            return False

    async def decide(user_id: str, keys: Any) -> dict[str, Any]:
        try:
            found = await stored(user_id)
        except (Exception, asyncio.CancelledError) as error:
            logger.warning(
                "Policy check failed, denied: action=replace_identity error=%s",
                type(error).__name__,
            )
            raise _refusal() from None
        if not found:
            return await upload(user_id, keys)  # type: ignore[no-any-return]
        if not isinstance(keys, dict):
            raise _refusal()
        sent = {name: keys[name] for name in PARTS if name in keys}
        if all(found.get(name) == key for name, key in sent.items()):
            return {}
        # Without a new master key the question names the stored one, which no permission is for.
        master = public_key(sent.get("master_key", found["master_key"]))
        if master is None or closed.has(user_id, master) or closed.is_full(user_id):
            raise _refusal()
        question = {
            "action": "replace_identity",
            "userId": user_id,
            "masterKey": master,
            # The relay lets an interrupted first setup through only for "never" (D-46).
            "recoverySetup": await recovery_setup(user_id),
        }
        if not await tell(question, "allow"):
            close(user_id, master, "refused")
            raise _refusal()
        try:
            result = await upload(user_id, keys)
        except (Exception, asyncio.CancelledError):
            # "Nothing was changed" is said only if that was read, under the same lock (D-31).
            if await still_stored(user_id, found["master_key"]):
                close(user_id, master, "refused")
            else:
                closed.add(user_id, master)
            raise
        close(user_id, master, "replaced")
        return result  # type: ignore[no-any-return]

    async def guarded(user_id: str, keys: Any) -> dict[str, Any]:
        async with lock.queue(user_id):
            return await decide(user_id, keys)

    async def never_set_up(user_id: str) -> tuple[bool, bool]:
        """Synapse then asks for no password, which nobody has. The guard decides alone."""
        return False, False

    replaced = {"upload_signing_keys_for_user": guarded, "check_cross_signing_setup": never_set_up}
    originals = {name: getattr(handler, name) for name in replaced}
    try:
        # The guard first: without it, the switched-off question would leave an open door.
        for name, method in replaced.items():
            setattr(handler, name, method)
        if any(getattr(handler, name) is not method for name, method in replaced.items()):
            raise AttributeError
    except Exception:
        for name, method in originals.items():
            try:
                setattr(handler, name, method)
            except Exception:
                pass  # Synapse does not start either way
        raise ConfigError("dayflow_policy: Synapse's key upload cannot be guarded") from None

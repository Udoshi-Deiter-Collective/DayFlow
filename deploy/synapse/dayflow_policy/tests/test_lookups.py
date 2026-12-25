# SPDX-License-Identifier: AGPL-3.0-only
"""The guards for profiles, keys and devices, with stand-ins for Synapse's handlers and store."""

import unittest
from collections.abc import Collection, Coroutine
from types import SimpleNamespace
from typing import Any

from synapse.handlers.e2e_keys import E2eKeysHandler
from synapse.handlers.profile import ProfileHandler
from synapse.module_api.errors import ConfigError, SynapseError
from synapse.storage.databases.main import DataStore
from synapse.types import UserID
from twisted.internet import defer

from dayflow_policy.lookups import guard_keys, guard_profiles

ANN, BEN, STRANGER = (f"@{name}:localhost" for name in ("ann", "ben", "stranger"))
INVITED, LEFT, UNKNOWN = (f"@{name}:localhost" for name in ("invited", "left", "unknown"))

SIGNING = ("master_keys", "self_signing_keys", "user_signing_keys")


def device(name: str) -> dict[str, Any]:
    return {"keys": {"ed25519:D": "k"}, "unsigned": {"device_display_name": name, "other": 1}}


class Keys:
    """Answers for everyone who is asked about."""

    def __init__(self) -> None:
        self.asked: list[Any] = []

    async def query_devices(
        self, query_body: Any, timeout: int, from_user_id: str, from_device_id: str | None
    ) -> Any:
        self.asked.append((query_body, timeout, from_user_id, from_device_id))
        names = query_body["device_keys"]
        found = {name: {"D": device("HEY"), "E": {"keys": {}}} for name in names}
        signing = {part: {name: {"usage": [part]} for name in names} for part in SIGNING}
        return {"device_keys": found, **signing, "failures": {}}

    async def claim_one_time_keys(
        self, query: Any, user: Any, timeout: int | None, always_include_fallback_keys: bool
    ) -> Any:
        self.asked.append((query, user, timeout, always_include_fallback_keys))
        return {"one_time_keys": query, "failures": {}}


class Store:
    def __init__(self, error: BaseException | None = None) -> None:
        self.error = error

    async def do_users_share_a_room(
        self, user_id: str, other_user_ids: Collection[str], exclude_room_id: str | None = None
    ) -> set[str]:
        if self.error:
            raise self.error
        return {BEN} & set(other_user_ids)


def api_with(**parts: Any) -> Any:
    store = parts.pop("store", None)
    getters = {name: (lambda value=value: value) for name, value in parts.items()}
    return SimpleNamespace(
        _hs=SimpleNamespace(get_datastores=lambda: SimpleNamespace(main=store), **getters)
    )


def result_of(call: Coroutine[Any, Any, Any]) -> Any:
    results: list[Any] = []
    defer.ensureDeferred(call).addBoth(results.append)
    return getattr(results[0], "value", results[0])


class KeysTest(unittest.TestCase):
    def setUp(self) -> None:
        self.keys = Keys()

    def guard(self, store: Store) -> None:
        guard_keys(api_with(get_e2e_keys_handler=self.keys, store=store))

    def test_a_query_shows_nothing_of_strangers_and_no_device_names(self) -> None:
        self.guard(Store())
        body = {"device_keys": {ANN: [], BEN: ["D"], STRANGER: []}, "x": 1}
        answer = result_of(self.keys.query_devices(body, 5, ANN, "D"))
        self.assertEqual(
            self.keys.asked, [({"device_keys": {ANN: [], BEN: ["D"]}, "x": 1}, 5, ANN, "D")]
        )
        bare = {"D": {"keys": {"ed25519:D": "k"}, "unsigned": {"other": 1}}, "E": {"keys": {}}}
        # With no entry for the stranger, a client would ask again without end.
        self.assertEqual(
            answer["device_keys"],
            {ANN: {"D": device("HEY"), "E": {"keys": {}}}, BEN: bare, STRANGER: {}},
        )
        self.assertEqual(set(answer), {"device_keys", *SIGNING, "failures"})

    def test_everyone_hidden_gets_the_same_empty_entry(self) -> None:
        self.guard(Store())
        hidden = (STRANGER, INVITED, LEFT, UNKNOWN)
        body = {"device_keys": {name: [] for name in (BEN, *hidden)}}
        together = result_of(self.keys.query_devices(body, 5, ANN, "D"))
        seen = {name: keys for name, keys in together["device_keys"].items() if name != BEN}
        self.assertEqual(seen, {name: {} for name in hidden})
        for part in (*SIGNING, "failures"):
            self.assertLessEqual(set(together[part]), {BEN}, part)

        nothing = {part: {} for part in (*SIGNING, "failures")}
        for name in hidden:
            alone = result_of(self.keys.query_devices({"device_keys": {name: ["D"]}}, 5, ANN, "D"))
            self.assertEqual(alone, {"device_keys": {name: {}}, **nothing})
        # Synapse itself was never asked about any of them.
        self.assertEqual(
            [list(asked["device_keys"]) for asked, *_ in self.keys.asked], [[BEN], [], [], [], []]
        )

    def test_a_claim_leaves_out_strangers(self) -> None:
        self.guard(Store())
        wanted = {"D": {"signed_curve25519": 1}}
        ann = UserID.from_string(ANN)
        query = {ANN: wanted, BEN: wanted, STRANGER: wanted}
        result_of(self.keys.claim_one_time_keys(query, ann, 5, always_include_fallback_keys=True))
        self.assertEqual(self.keys.asked, [({ANN: wanted, BEN: wanted}, ann, 5, True)])

    def test_own_devices_need_no_room(self) -> None:
        self.guard(Store(RuntimeError("down")))
        body = {"device_keys": {ANN: []}}
        self.assertIn(ANN, result_of(self.keys.query_devices(body, 5, ANN, "D"))["device_keys"])

    def test_a_failing_room_lookup_gives_nothing(self) -> None:
        self.guard(Store(RuntimeError("down")))
        body = {"device_keys": {ANN: [], BEN: []}}
        failed = result_of(self.keys.query_devices(body, 5, ANN, "D"))
        self.assertIsInstance(failed, RuntimeError)
        self.assertEqual(self.keys.asked, [])


class ProfilesTest(unittest.TestCase):
    def test_no_field_can_be_set(self) -> None:
        handler = object.__new__(ProfileHandler)
        guard_profiles(api_with(get_profile_handler=handler))
        user = UserID.from_string(ANN)
        for name in ("displayname", "avatar_url", "m.tz", "my.note"):
            refused = result_of(
                handler.dispatch_set_profile_field(
                    target_user=user,
                    requester=None,  # type: ignore[arg-type]
                    field_name=name,
                    new_value="HEY",
                    by_admin=True,
                )
            )
            self.assertIsInstance(refused, SynapseError)
            self.assertEqual((refused.code, refused.errcode), (403, "M_FORBIDDEN"))


class StartTest(unittest.TestCase):
    """A Synapse that has changed its private interface must not start with this module."""

    def test_the_pinned_synapse_has_what_the_guards_need(self) -> None:
        keys, store = object.__new__(E2eKeysHandler), object.__new__(DataStore)
        guard_keys(api_with(get_e2e_keys_handler=keys, store=store))
        self.assertLessEqual({"query_devices", "claim_one_time_keys"}, set(vars(keys)))

    def test_missing_or_changed_parts(self) -> None:
        async def changed(query: Any) -> None: ...

        class Changed(Keys):
            claim_one_time_keys = changed  # type: ignore[assignment]

        for api in (
            api_with(),
            api_with(get_e2e_keys_handler=object(), store=Store()),
            api_with(get_e2e_keys_handler=Changed(), store=Store()),
            api_with(get_e2e_keys_handler=Keys(), store=object()),
        ):
            with self.assertRaises(ConfigError):
                guard_keys(api)
        for api in (api_with(), api_with(get_profile_handler=object())):
            with self.assertRaises(ConfigError):
                guard_profiles(api)


if __name__ == "__main__":
    unittest.main()

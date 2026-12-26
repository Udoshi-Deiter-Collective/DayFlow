# SPDX-License-Identifier: AGPL-3.0-only
"""Only DayFlow's own gateway gets a pusher."""

import unittest
from types import SimpleNamespace
from typing import Any

from synapse.module_api.errors import ConfigError, SynapseError

from dayflow_policy.pushers import guard_pushers

GATEWAY = "http://relay:8787/_matrix/push/v1/notify"
OURS: dict[str, Any] = {
    "user_id": "@u:localhost",
    "kind": "http",
    "app_id": "my.dayflow.web",
    "app_display_name": "DayFlow",
    "device_display_name": "DayFlow",
    "pushkey": "k",
    "lang": "en",
    "data": {"url": GATEWAY, "format": "event_id_only"},
}


class Pool:
    def __init__(self) -> None:
        self.stored: list[dict[str, Any]] = []

    async def add_or_update_pusher(
        self,
        user_id: str,
        kind: str,
        app_id: str,
        app_display_name: str,
        device_display_name: str,
        pushkey: str,
        lang: str | None,
        data: dict[str, Any],
        profile_tag: str = "",
        enabled: bool = True,
        device_id: str | None = None,
    ) -> None:
        self.stored.append({"data": data})


def guarded(url: str | None) -> Pool:
    pool = Pool()
    guard_pushers(SimpleNamespace(_hs=SimpleNamespace(get_pusherpool=lambda: pool)), url)
    return pool


class PusherTests(unittest.IsolatedAsyncioTestCase):
    async def test_stores_our_pusher(self) -> None:
        pool = guarded(GATEWAY)
        await pool.add_or_update_pusher(**OURS)
        self.assertEqual(len(pool.stored), 1)

    async def test_refuses_everything_else(self) -> None:
        others: list[dict[str, Any]] = [
            {"data": {"url": "https://evil.example/_matrix/push/v1/notify", "format": "event_id_only"}},
            {"data": {"url": GATEWAY}},
            {"data": {"url": GATEWAY, "format": "event_id_only", "default_payload": {}}},
            {"kind": "email"},
            {"app_id": "other"},
            {"device_display_name": "a note to someone"},
            {"profile_tag": "x"},
        ]
        pool = guarded(GATEWAY)
        for change in others:
            with self.subTest(change=change), self.assertRaises(SynapseError):
                await pool.add_or_update_pusher(**{**OURS, **change})
        self.assertEqual(pool.stored, [])

    async def test_without_a_gateway_refuses_ours_too(self) -> None:
        pool = guarded(None)
        with self.assertRaises(SynapseError):
            await pool.add_or_update_pusher(**OURS)

    def test_does_not_start_if_synapse_changed(self) -> None:
        api = SimpleNamespace(_hs=SimpleNamespace(get_pusherpool=lambda: SimpleNamespace()))
        with self.assertRaises(ConfigError):
            guard_pushers(api, GATEWAY)

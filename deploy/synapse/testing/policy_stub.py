# SPDX-License-Identifier: Apache-2.0
"""Plays the relay's policy endpoint in the integration tests, with a switch for its behavior.

Never part of an installation: `/control` has no protection.
"""

import hmac
import json
import os
import sys
import threading
import time
from dataclasses import dataclass, replace
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

POLICY_PATH = "/v1/internal/messenger/policy"
SLOW_SECONDS = 5.0
MODES = frozenset(
    {
        *("allow", "deny", "slow", "error", "malformed", "truthy"),
        *("deny_invite", "deny_join", "deny_send", "deny_to_device"),
        # Everything of "allow", and a new identity too. No other mode lets one be replaced.
        "allow_reset",
    }
)

ALLOW = b'{"allow": true}'
DENY = b'{"allow": false}'


@dataclass(frozen=True)
class State:
    # A test that forgets to choose must see refusals.
    mode: str = "deny"
    requests: tuple[Any, ...] = ()
    # Every path except /control, so that a request that slipped through the proxy shows up.
    paths: tuple[str, ...] = ()


class Recorder:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._state = State()

    def read(self) -> State:
        with self._lock:
            return self._state

    def reset(self, mode: str) -> None:
        with self._lock:
            self._state = State(mode=mode)

    def add_path(self, path: str) -> None:
        with self._lock:
            self._state = replace(self._state, paths=(*self._state.paths, path))

    def add_request(self, body: Any) -> str:
        with self._lock:
            self._state = replace(self._state, requests=(*self._state.requests, body))
            return self._state.mode


RECORDER = Recorder()


def is_refused(mode: str, body: dict[str, Any]) -> bool:
    action, membership = body.get("action"), body.get("membership")
    return (
        mode == "deny"
        or (action == "replace_identity" and mode != "allow_reset")
        or (mode == "deny_invite" and (action == "invite" or membership == "invite"))
        or (mode == "deny_join" and (action == "join_room" or membership == "join"))
        or (mode == "deny_send" and action == "send_event")
        or (mode == "deny_to_device" and action == "send_to_device")
    )


def answer(mode: str, body: dict[str, Any]) -> tuple[int, bytes]:
    refused = is_refused(mode, body)
    if body.get("action") == "send_to_device":
        # Names on allow, nobody on a refusal.
        names = [] if refused else body.get("targetUserIds")
        reply, truthy = json.dumps({"deliverTo": names}).encode(), b'{"deliverTo": "true"}'
    elif body.get("action") == "identity_outcome":
        reply, truthy = b'{"recorded": true}', b'{"recorded": "true"}'
    else:
        reply, truthy = DENY if refused else ALLOW, b'{"allow": "true"}'
    if mode == "slow":
        time.sleep(SLOW_SECONDS)
    if mode == "malformed":
        return 200, b"allow: true"
    if mode == "truthy":
        return 200, truthy
    return 500 if mode == "error" else 200, reply


class Handler(BaseHTTPRequestHandler):
    def _body(self) -> Any:
        raw = self.rfile.read(int(self.headers.get("Content-Length") or 0))
        try:
            return json.loads(raw)
        except ValueError:
            return None

    def _send(self, status: int, body: bytes) -> None:
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            # Without a length, Synapse takes the answer for a broken one.
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass  # the policy module stopped waiting, as it should in mode slow

    def _unknown(self) -> None:
        RECORDER.add_path(self.path)
        self._send(404, b'{"error": "policy-stub"}')

    def do_GET(self) -> None:
        if self.path != "/control":
            self._unknown()
            return
        state = RECORDER.read()
        reply = {"mode": state.mode, "requests": state.requests, "paths": state.paths}
        self._send(200, json.dumps(reply).encode())

    def do_PUT(self) -> None:
        if self.path != "/control":
            self._unknown()
            return
        body = self._body()
        mode = body.get("mode") if isinstance(body, dict) else None
        if not isinstance(mode, str) or mode not in MODES:
            self._send(400, b'{"error": "unknown mode"}')
            return
        RECORDER.reset(mode)
        self._send(200, b"{}")

    def do_POST(self) -> None:
        if self.path != POLICY_PATH:
            self._unknown()
            return
        RECORDER.add_path(self.path)
        body = self._body()
        expected = f"Bearer {os.environ['DAYFLOW_MATRIX_POLICY_SECRET']}".encode()
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), expected):
            self._send(401, b'{"error": "unauthorized"}')
            return
        mode = RECORDER.add_request(body)
        self._send(*answer(mode, body if isinstance(body, dict) else {}))

    def log_message(self, format: str, *args: Any) -> None:
        pass


if __name__ == "__main__":
    if not os.environ.get("DAYFLOW_MATRIX_POLICY_SECRET"):
        sys.exit("DAYFLOW_MATRIX_POLICY_SECRET is required")
    ThreadingHTTPServer(("0.0.0.0", 8080), Handler).serve_forever()

# SPDX-License-Identifier: AGPL-3.0-only
"""Synapse's two tables that the identity guard reads itself, in a database of their own."""

import sqlite3
import uuid
from types import SimpleNamespace
from typing import Any

from synapse.config.database import DatabaseConnectionConfig
from synapse.storage.engines import create_engine
from twisted.internet import defer

# As Synapse 1.167.1 creates them (schema deltas 27 and 52).
TABLES = """
CREATE TABLE account_data(
    user_id TEXT NOT NULL,
    account_data_type TEXT NOT NULL,
    stream_id BIGINT NOT NULL,
    content TEXT NOT NULL,
    CONSTRAINT account_data_uniqueness UNIQUE (user_id, account_data_type)
);
CREATE TABLE e2e_room_keys_versions(
    user_id TEXT NOT NULL,
    version BIGINT NOT NULL,
    algorithm TEXT NOT NULL,
    auth_data TEXT NOT NULL,
    deleted SMALLINT DEFAULT 0 NOT NULL
);
"""


class Records:
    def __init__(self, tables: str = TABLES) -> None:
        name = f"file:dayflow-{uuid.uuid4().hex}?mode=memory&cache=shared"
        config = {"name": "sqlite3", "args": {"database": name, "uri": True}}
        # Kept open: a database in memory lives as long as one connection to it.
        self.db = sqlite3.connect(name, uri=True)
        self.db.executescript(tables)
        self.statements: list[str] = []
        self.db.set_trace_callback(self.statements.append)
        self.pool = SimpleNamespace(
            _database_config=DatabaseConnectionConfig("master", config),
            engine=create_engine(config),
            server_name="localhost",
        )
        self.reads = 0
        # An exception to fail with, a Deferred to wait for, or any other value to answer with.
        self.instead: Any = None

    def close(self) -> None:
        self.db.close()

    __del__ = close

    def run_db_interaction(self, desc: str, func: Any, *args: Any) -> "defer.Deferred[Any]":
        self.reads += 1
        if isinstance(self.instead, defer.Deferred):
            return self.instead
        if isinstance(self.instead, BaseException):
            return defer.fail(self.instead)
        if self.instead is not None:
            return defer.succeed(self.instead[0])
        try:
            return defer.succeed(func(self.db.cursor(), *args))
        except Exception as error:
            return defer.fail(error)

    def store_data(self, user_id: str, kind: str, content: str = '{"encrypted": {}}') -> None:
        self.db.execute(
            "INSERT OR REPLACE INTO account_data VALUES (?, ?, 1, ?)", (user_id, kind, content)
        )

    def store_backup(self, user_id: str, deleted: int = 0) -> None:
        self.db.execute(
            "INSERT INTO e2e_room_keys_versions VALUES (?, 1, 'm.megolm_backup.v1', '{}', ?)",
            (user_id, deleted),
        )

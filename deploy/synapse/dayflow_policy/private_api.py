# SPDX-License-Identifier: AGPL-3.0-only
"""Access to parts of Synapse that are not made for modules. Each is checked when Synapse starts.

If a part is missing or takes other arguments, Synapse must not start: a guard that quietly guards
nothing is worse than an outage.
"""

import inspect
from collections.abc import Mapping
from typing import Any

from synapse.module_api import ModuleApi
from synapse.module_api.errors import ConfigError
from synapse.storage.database import make_conn


def private_part(api: ModuleApi, getter: str) -> Any:
    try:
        return getattr(api._hs, getter)()
    except AttributeError:
        raise ConfigError("dayflow_policy: Synapse has changed its private interface") from None


def store_of(api: ModuleApi) -> Any:
    try:
        return private_part(api, "get_datastores").main
    except AttributeError:
        raise ConfigError("dayflow_policy: Synapse has changed its private interface") from None


def checked_method(owner: Any, name: str, expected: tuple[str, ...]) -> Any:
    """The method, if it still needs exactly these arguments. Else Synapse must not start."""
    method = getattr(owner, name, None)
    try:
        parameters = list(inspect.signature(method).parameters.values())  # type: ignore[arg-type]
    except (TypeError, ValueError):
        raise ConfigError(f"dayflow_policy: Synapse no longer has {name}") from None
    required = [p.name for p in parameters if p.default is inspect.Parameter.empty]
    if tuple(required) != expected or not inspect.iscoroutinefunction(method):
        raise ConfigError(f"dayflow_policy: Synapse has changed {name}")
    return method


def check_columns(api: ModuleApi, columns: Mapping[str, tuple[str, ...]]) -> None:
    """Tables of Synapse that the module reads itself. Without these columns, no start.

    Asked once, on a connection of its own, before Synapse listens. Nothing is written.
    """
    try:
        pool = store_of(api).db_pool
        connection = make_conn(
            db_config=pool._database_config,
            engine=pool.engine,
            default_txn_name="dayflow_start",
            server_name=pool.server_name,
        )
        try:
            cursor = connection.cursor(txn_name="dayflow_start")
            for table, names in columns.items():
                cursor.execute(f"SELECT {', '.join(names)} FROM {table} WHERE 1 = 0")
        finally:
            connection.close()
    except Exception:
        raise ConfigError("dayflow_policy: Synapse's tables are not as expected") from None

# SPDX-License-Identifier: AGPL-3.0-only
"""Access to parts of Synapse that are not made for modules. Each is checked when Synapse starts.

If a part is missing or takes other arguments, Synapse must not start: a guard that quietly guards
nothing is worse than an outage.
"""

import inspect
from typing import Any

from synapse.module_api import ModuleApi
from synapse.module_api.errors import ConfigError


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

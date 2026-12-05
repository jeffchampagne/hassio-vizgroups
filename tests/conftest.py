"""Load pure vizgroups modules without importing the HA __init__."""

from __future__ import annotations

import importlib.util
import pathlib
import sys
import types

ROOT = pathlib.Path(__file__).resolve().parents[1]
PKG = ROOT / "custom_components" / "vizgroups"


def _load(name: str, path: pathlib.Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


def _ensure_homeassistant_stubs() -> None:
    """Minimal stubs so lovelace_sync/store import without Home Assistant installed."""
    if "homeassistant" in sys.modules and hasattr(sys.modules["homeassistant"], "core"):
        return

    ha = types.ModuleType("homeassistant")
    core = types.ModuleType("homeassistant.core")
    core.HomeAssistant = type("HomeAssistant", (), {})
    core.callback = lambda fn: fn
    exceptions = types.ModuleType("homeassistant.exceptions")

    class HomeAssistantError(Exception):
        """Stub HA error."""

    exceptions.HomeAssistantError = HomeAssistantError
    helpers = types.ModuleType("homeassistant.helpers")
    storage = types.ModuleType("homeassistant.helpers.storage")

    class Store:  # noqa: D401
        def __init__(self, *args, **kwargs) -> None:
            pass

    storage.Store = Store
    cv = types.ModuleType("homeassistant.helpers.config_validation")
    cv.boolean = bool
    config = types.ModuleType("homeassistant.config")
    config.load_yaml_config_file = lambda path: {}

    components = types.ModuleType("homeassistant.components")
    panel_custom = types.ModuleType("homeassistant.components.panel_custom")
    http = types.ModuleType("homeassistant.components.http")
    http.StaticPathConfig = type("StaticPathConfig", (), {"__init__": lambda self, *a, **kw: None})
    websocket_api = types.ModuleType("homeassistant.components.websocket_api")
    websocket_api.ActiveConnection = type("ActiveConnection", (), {})
    websocket_api.async_register_command = lambda hass, handler: None
    websocket_api.event_message = lambda msg_id, event: {"id": msg_id, "type": "event", "event": event}

    def _ws_cmd(schema):
        def _dec(fn):
            fn._ws_schema = schema
            return fn
        return _dec

    websocket_api.websocket_command = _ws_cmd
    websocket_api.require_admin = lambda fn: fn
    websocket_api.async_response = lambda fn: fn

    sys.modules["homeassistant"] = ha
    sys.modules["homeassistant.core"] = core
    sys.modules["homeassistant.exceptions"] = exceptions
    sys.modules["homeassistant.helpers"] = helpers
    sys.modules["homeassistant.helpers.storage"] = storage
    sys.modules["homeassistant.helpers.config_validation"] = cv
    sys.modules["homeassistant.config"] = config
    sys.modules["homeassistant.components"] = components
    sys.modules["homeassistant.components.panel_custom"] = panel_custom
    sys.modules["homeassistant.components.http"] = http
    sys.modules["homeassistant.components.websocket_api"] = websocket_api
    ha.core = core
    ha.exceptions = exceptions
    ha.helpers = helpers
    helpers.storage = storage
    helpers.config_validation = cv
    ha.config = config
    ha.components = components
    components.panel_custom = panel_custom
    components.http = http
    components.websocket_api = websocket_api

    if "yaml" not in sys.modules:
        yaml_mod = types.ModuleType("yaml")
        yaml_mod.safe_load = lambda *args, **kwargs: {}
        yaml_mod.safe_dump = lambda *args, **kwargs: None
        sys.modules["yaml"] = yaml_mod


# Minimal package shell so relative imports inside sync.py work.
if "vizgroups" not in sys.modules:
    pkg = types.ModuleType("vizgroups")
    pkg.__path__ = [str(PKG)]  # type: ignore[attr-defined]
    pkg.__file__ = str(PKG / "__init__.py")
    sys.modules["vizgroups"] = pkg

_ensure_homeassistant_stubs()
_load("vizgroups.const", PKG / "const.py")
_load("vizgroups.membership", PKG / "membership.py")
_load("vizgroups.schemas", PKG / "schemas.py")
_load("vizgroups.models", PKG / "models.py")
_load("vizgroups.site_sync", PKG / "site_sync.py")
_load("vizgroups.sync", PKG / "sync.py")
_load("vizgroups.store", PKG / "store.py")
_load("vizgroups.lovelace_sync", PKG / "lovelace_sync.py")
_load("vizgroups.panel", PKG / "panel.py")

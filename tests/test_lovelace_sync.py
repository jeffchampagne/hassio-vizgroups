"""Unit tests for Lovelace storage key resolution, dashboard lookup, and panel WS loading."""

from __future__ import annotations

import asyncio
import json
from copy import deepcopy
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from homeassistant.exceptions import HomeAssistantError

from vizgroups.const import DOMAIN, INCLUDE_MODE_ALL
from vizgroups.lovelace_sync import LovelaceSyncEngine
from vizgroups.models import Binding, GroupExpression, Locator
from vizgroups.panel import (
    _async_backfill_binding_breadcrumbs,
    ws_dashboard_nodes,
    ws_visibility_audit,
)


class _FakeStorageDashboard:
    """In-memory stand-in for HA's LovelaceStorage."""

    def __init__(
        self,
        config: dict[str, Any],
        *,
        title: str | None = None,
        mode: str = "storage",
    ) -> None:
        self._config = deepcopy(config)
        self.title = title
        self.mode = mode
        self.config = {"title": title} if title else {}
        self.load_calls: list[bool] = []
        self.saved_configs: list[dict[str, Any]] = []

    async def async_load(self, force: bool) -> dict[str, Any]:
        self.load_calls.append(force)
        return self._config

    async def async_save(self, config: dict[str, Any]) -> None:
        self._config = deepcopy(config)
        self.saved_configs.append(deepcopy(config))


class _FakeConnection:
    """Minimal HA websocket ActiveConnection stub."""

    def __init__(self) -> None:
        self.results: list[tuple[int, Any]] = []
        self.errors: list[tuple[int, str, str]] = []

    def send_result(self, msg_id: int, payload: Any = None) -> None:
        self.results.append((msg_id, payload))

    def send_error(self, msg_id: int, code: str, message: str) -> None:
        self.errors.append((msg_id, code, message))


def _engine(
    tmp_path: Path,
    *,
    dashboards: Any | None = None,
    store: Any | None = None,
    options: dict[str, Any] | None = None,
) -> LovelaceSyncEngine:
    hass = MagicMock()
    hass.config.path = lambda *parts: str(tmp_path.joinpath(*parts))
    hass.states.get.return_value = None

    async def _run_in_executor(fn, *args):
        return fn(*args)

    hass.async_add_executor_job = _run_in_executor
    if dashboards is None:

        class EmptyDashMap:
            def items(self):
                return []

            def get(self, key: Any) -> Any:
                return None

        dashboards = EmptyDashMap()
    hass.data = {"lovelace": MagicMock(dashboards=dashboards)}
    if store is None:
        store = MagicMock()
        store.bindings = {}
        store.members_by_group.return_value = {}
        store.async_save = AsyncMock()
    return LovelaceSyncEngine(hass, store=store, options=options or {})


def test_storage_key_candidates_overview_prefers_lovelace_dot_lovelace(
    tmp_path: Path,
) -> None:
    engine = _engine(tmp_path)
    keys = engine._storage_key_candidates(None)
    assert keys[0] == "lovelace.lovelace"
    assert "lovelace" in keys
    assert engine._storage_key_candidates("lovelace") == keys
    assert engine._storage_key_candidates("default") == keys
    assert engine._storage_key_candidates("") == keys


def test_storage_key_candidates_overview_registry_id_dedupes(tmp_path: Path) -> None:
    storage = tmp_path / ".storage"
    storage.mkdir()
    (storage / "lovelace_dashboards").write_text(
        json.dumps(
            {
                "data": {
                    "items": [
                        {
                            "id": "lovelace",
                            "url_path": "lovelace",
                            "title": "Overview",
                            "mode": "storage",
                        }
                    ]
                }
            }
        ),
        encoding="utf-8",
    )
    engine = _engine(tmp_path)
    keys = engine._storage_key_candidates("lovelace")
    assert keys[0] == "lovelace.lovelace"
    assert keys.count("lovelace.lovelace") == 1
    assert "lovelace" in keys


def test_storage_key_candidates_named_dashboard_prefers_registry_id(
    tmp_path: Path,
) -> None:
    storage = tmp_path / ".storage"
    storage.mkdir()
    (storage / "lovelace_dashboards").write_text(
        json.dumps(
            {
                "data": {
                    "items": [
                        {
                            "id": "dashboard_apartment",
                            "url_path": "dashboard-apartment",
                            "title": "Apartment",
                            "mode": "storage",
                        }
                    ]
                }
            }
        ),
        encoding="utf-8",
    )
    engine = _engine(tmp_path)
    keys = engine._storage_key_candidates("dashboard-apartment")
    assert keys[0] == "lovelace.dashboard_apartment"
    assert "lovelace.dashboard_apartment" in keys
    assert "lovelace.dashboard-apartment" in keys


def test_load_storage_prefers_lovelace_dot_lovelace_over_classic_stub(
    tmp_path: Path,
) -> None:
    """Taken-control Overview lives at lovelace.lovelace; prefer it over classic."""
    storage = tmp_path / ".storage"
    storage.mkdir()
    (storage / "lovelace_dashboards").write_text(
        json.dumps(
            {
                "data": {
                    "items": [
                        {
                            "id": "lovelace",
                            "url_path": "lovelace",
                            "title": "Overview",
                            "mode": "storage",
                        }
                    ]
                }
            }
        ),
        encoding="utf-8",
    )
    (storage / "lovelace.lovelace").write_text(
        json.dumps(
            {
                "data": {
                    "config": {
                        "title": "Overview",
                        "views": [
                            {
                                "title": "Building",
                                "type": "sections",
                                "sections": [
                                    {
                                        "title": "Doors",
                                        "visibility": [
                                            {
                                                "condition": "user",
                                                "users": ["u1"],
                                            }
                                        ],
                                        "cards": [],
                                    }
                                ],
                            }
                        ],
                    }
                }
            }
        ),
        encoding="utf-8",
    )
    # Classic stub with empty views must not win when lovelace.lovelace exists.
    (storage / "lovelace").write_text(
        json.dumps({"data": {"config": {"title": "Overview", "views": []}}}),
        encoding="utf-8",
    )

    engine = _engine(tmp_path)
    config = engine._load_storage_file_config("lovelace")
    assert config is not None
    assert len(config["views"]) == 1
    assert config["views"][0]["title"] == "Building"


def test_list_dashboards_merges_registry(tmp_path: Path) -> None:
    storage = tmp_path / ".storage"
    storage.mkdir()
    (storage / "lovelace_dashboards").write_text(
        json.dumps(
            {
                "data": {
                    "items": [
                        {
                            "id": "lovelace",
                            "url_path": "lovelace",
                            "title": "Overview",
                            "mode": "storage",
                        },
                        {
                            "id": "dashboard_apartment",
                            "url_path": "dashboard-apartment",
                            "title": "Apartment",
                            "mode": "storage",
                        },
                    ]
                }
            }
        ),
        encoding="utf-8",
    )

    engine = _engine(tmp_path)
    listed = engine.list_dashboards()
    paths = [d["url_path"] for d in listed]
    assert paths[0] == "lovelace"
    assert "dashboard-apartment" in paths
    apartment = next(d for d in listed if d["url_path"] == "dashboard-apartment")
    assert apartment["title"] == "Apartment"
    assert apartment["mode"] == "storage"
    overview = next(d for d in listed if d["url_path"] == "lovelace")
    assert overview["title"] == "Overview"


def _sample_overview_live() -> dict[str, Any]:
    return {
        "title": "Overview",
        "views": [
            {
                "title": "Building",
                "type": "sections",
                "sections": [
                    {
                        "type": "grid",
                        "cards": [
                            {"type": "heading", "heading": "Other Dashboards"},
                            {
                                "type": "custom:mushroom-template-card",
                                "primary": "Schedules",
                                "visibility": [
                                    {"condition": "user", "users": ["u_old"]}
                                ],
                            },
                            {
                                "type": "custom:mushroom-template-card",
                                "primary": "Artist of the Week",
                                "visibility": [
                                    {"condition": "user", "users": ["u1", "u2"]}
                                ],
                            },
                        ],
                    }
                ],
            }
        ],
    }


def _sample_overview_legacy() -> dict[str, Any]:
    return {
        "title": "Legacy Overview",
        "views": [
            {
                "title": "Building",
                "type": "sections",
                "sections": [
                    {
                        "type": "grid",
                        "cards": [
                            {"type": "heading", "heading": "Other Dashboards"},
                            {
                                "type": "custom:mushroom-template-card",
                                "primary": "Schedules",
                                "visibility": [
                                    {"condition": "user", "users": ["u_legacy"]}
                                ],
                            },
                        ],
                    }
                ],
            }
        ],
    }


def _sample_apartment() -> dict[str, Any]:
    return {
        "title": "Apartment",
        "views": [
            {
                "title": "Living Room",
                "path": "living",
                "cards": [
                    {
                        "type": "entities",
                        "title": "Apartment Lights",
                        "visibility": [{"condition": "user", "users": ["u_apt"]}],
                    }
                ],
            }
        ],
    }


def _attach_runtime(engine: LovelaceSyncEngine) -> Any:
    runtime = MagicMock()
    runtime.hass = engine.hass
    runtime.store = engine.store
    runtime.sync_engine = engine
    engine.hass.data[DOMAIN] = {"entry1": runtime}
    return runtime


def test_get_dashboard_prefers_explicit_lovelace_over_none(tmp_path: Path) -> None:
    """When both 'lovelace' and None exist, Overview resolves to 'lovelace'."""
    live = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    legacy = _FakeStorageDashboard(_sample_overview_legacy(), title="Legacy")
    engine = _engine(tmp_path, dashboards={None: legacy, "lovelace": live})

    for alias in (None, "", "lovelace", "default"):
        assert engine._get_dashboard(alias) is live


def test_get_dashboard_falls_back_to_none_and_empty_when_no_explicit_lovelace(
    tmp_path: Path,
) -> None:
    """Standard HA installs with only None (or '') still resolve Overview."""
    default_dash = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    engine_none = _engine(tmp_path, dashboards={None: default_dash})
    for alias in (None, "", "lovelace", "default"):
        assert engine_none._get_dashboard(alias) is default_dash

    empty_key_dash = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    engine_empty = _engine(tmp_path, dashboards={"": empty_key_dash})
    for alias in (None, "", "lovelace", "default"):
        assert engine_empty._get_dashboard(alias) is empty_key_dash


def test_get_dashboard_custom_path_does_not_fallback_to_overview(
    tmp_path: Path,
) -> None:
    live = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    apt = _FakeStorageDashboard(_sample_apartment(), title="Apartment")
    engine = _engine(
        tmp_path, dashboards={"lovelace": live, "dashboard-apartment": apt}
    )

    assert engine._get_dashboard("dashboard-apartment") is apt
    with pytest.raises(HomeAssistantError):
        engine._get_dashboard("does-not-exist")


def test_list_dashboards_prefers_explicit_lovelace_metadata_regardless_of_order(
    tmp_path: Path,
) -> None:
    """Explicit 'lovelace' dashboard metadata must not be clobbered by legacy None."""
    live = _FakeStorageDashboard(
        _sample_overview_live(), title="Building Overview", mode="storage"
    )
    legacy = _FakeStorageDashboard(
        _sample_overview_legacy(), title="Stale Legacy", mode="yaml"
    )
    apt = _FakeStorageDashboard(_sample_apartment(), title="Apartment", mode="storage")

    # Explicit "lovelace" iterated BEFORE None
    engine = _engine(
        tmp_path,
        dashboards={"lovelace": live, None: legacy, "dashboard-apartment": apt},
    )
    listed = engine.list_dashboards()
    assert [d["url_path"] for d in listed] == ["lovelace", "dashboard-apartment"]
    assert listed[0]["title"] == "Building Overview"
    assert listed[0]["mode"] == "storage"


def test_config_read_save_and_sync_target_explicit_lovelace(tmp_path: Path) -> None:
    """Reads, saves, and syncs target dashboards['lovelace'] when both exist."""
    live = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    legacy = _FakeStorageDashboard(_sample_overview_legacy(), title="Legacy")
    store = MagicMock()
    binding_lovelace = Binding(
        id="b_sched",
        expression=GroupExpression(include=["staff"]),
        dashboard_url_path="lovelace",
        locator=Locator(kind="card", view_index=0, section_index=0, card_index=1),
        label="Schedules",
    )
    binding_default_alias = Binding(
        id="b_aotw",
        expression=GroupExpression(include=["management"]),
        dashboard_url_path="default",
        locator=Locator(kind="card", view_index=0, section_index=0, card_index=2),
        label="Artist of the Week",
    )
    store.bindings = {
        binding_lovelace.id: binding_lovelace,
        binding_default_alias.id: binding_default_alias,
    }
    store.members_by_group.return_value = {
        "staff": ["u_new_staff"],
        "management": ["u_mgr"],
    }
    store.async_save = AsyncMock()

    engine = _engine(tmp_path, dashboards={None: legacy, "lovelace": live}, store=store)

    async def _run() -> None:
        # Read via any Overview alias hits `live`, never `legacy`
        for alias in (None, "", "lovelace", "default"):
            cfg = await engine.async_get_lovelace_config(alias)
            cards = cfg["views"][0]["sections"][0]["cards"]
            assert [c.get("primary") or c.get("heading") for c in cards] == [
                "Other Dashboards",
                "Schedules",
                "Artist of the Week",
            ]
        assert legacy.load_calls == []
        assert len(live.load_calls) == 4

        # Explicit save targets `live` only
        updated = deepcopy(_sample_overview_live())
        updated["title"] = "Updated Overview"
        await engine.async_save_lovelace_config(None, updated)
        assert len(live.saved_configs) == 1
        assert len(legacy.saved_configs) == 0

        # Sync merges "lovelace" + "default" bindings in one pass against `live`
        summary = await engine.async_sync(dashboard="default", dry_run=False)
        assert summary["errors"] == []
        assert len(summary["results"]) == 2
        assert all(r["status"] == "ok" for r in summary["results"])
        assert len(legacy.load_calls) == 0
        assert len(legacy.saved_configs) == 0
        # Live config now has updated user lists on both cards
        live_cards = live._config["views"][0]["sections"][0]["cards"]
        assert live_cards[1]["visibility"] == [
            {"condition": "user", "users": ["u_new_staff"]}
        ]
        assert live_cards[2]["visibility"] == [
            {"condition": "user", "users": ["u_mgr"]}
        ]

    asyncio.run(_run())


def test_config_read_save_and_sync_fallback_to_none_only(tmp_path: Path) -> None:
    """Standard HA install (only None in dashboards) reads, saves, and syncs None."""
    default_dash = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    store = MagicMock()
    binding = Binding(
        id="b_sched",
        expression=GroupExpression(include=["staff"]),
        dashboard_url_path="lovelace",
        locator=Locator(kind="card", view_index=0, section_index=0, card_index=1),
        label="Schedules",
    )
    store.bindings = {binding.id: binding}
    store.members_by_group.return_value = {"staff": ["u_staff_1"]}
    store.async_save = AsyncMock()

    engine = _engine(tmp_path, dashboards={None: default_dash}, store=store)

    async def _run() -> None:
        cfg = await engine.async_get_lovelace_config("lovelace")
        assert len(cfg["views"][0]["sections"][0]["cards"]) == 3

        summary = await engine.async_sync(dry_run=False)
        assert summary["errors"] == []
        assert summary["results"][0]["status"] == "ok"
        assert len(default_dash.saved_configs) == 1
        cards = default_dash._config["views"][0]["sections"][0]["cards"]
        assert cards[1]["visibility"] == [{"condition": "user", "users": ["u_staff_1"]}]

    asyncio.run(_run())


def test_panel_ws_editor_audit_and_backfill_use_live_dashboard(tmp_path: Path) -> None:
    """Visual picker (dashboard_nodes), audit (visibility_audit), and backfill
    all resolve the live dashboard for Overview and custom dashboards."""
    live = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    legacy = _FakeStorageDashboard(_sample_overview_legacy(), title="Legacy")
    apt = _FakeStorageDashboard(_sample_apartment(), title="Apartment")

    store = MagicMock()
    overview_binding = Binding(
        id="b_sched",
        expression=GroupExpression(include=["staff"]),
        dashboard_url_path="lovelace",
        locator=Locator(kind="card", view_index=0, section_index=0, card_index=1),
        label="Schedules",
    )
    apt_binding = Binding(
        id="b_apt",
        expression=GroupExpression(include=["residents"]),
        dashboard_url_path="dashboard-apartment",
        locator=Locator(
            kind="card", view_index=0, view_path="living", card_index=0
        ),
        label="Apartment Lights",
    )
    store.bindings = {
        overview_binding.id: overview_binding,
        apt_binding.id: apt_binding,
    }
    store.async_save = AsyncMock()

    engine = _engine(
        tmp_path,
        dashboards={None: legacy, "lovelace": live, "dashboard-apartment": apt},
        store=store,
    )
    runtime = _attach_runtime(engine)

    async def _run() -> None:
        # 1. Visual picker (ws_dashboard_nodes) on Overview sees "Artist of the Week"
        conn = _FakeConnection()
        await ws_dashboard_nodes(
            engine.hass,
            conn,
            {"id": 1, "type": f"{DOMAIN}/dashboard_nodes", "dashboard_url_path": "lovelace"},
        )
        assert not conn.errors
        _, picker_payload = conn.results[-1]
        assert picker_payload["dashboard_url_path"] == "lovelace"
        card_labels = [
            n["label"] for n in picker_payload["nodes"] if n["kind"] == "card"
        ]
        assert "Artist of the Week" in card_labels
        assert legacy.load_calls == []

        # 2. Force refresh forwards force=True to dashboard.async_load
        await ws_dashboard_nodes(
            engine.hass,
            conn,
            {
                "id": 2,
                "type": f"{DOMAIN}/dashboard_nodes",
                "dashboard_url_path": "default",
                "force": True,
            },
        )
        assert live.load_calls[-1] is True

        # 3. Audit (ws_visibility_audit) on Overview surfaces "Artist of the Week" as outside
        await ws_visibility_audit(
            engine.hass,
            conn,
            {"id": 3, "type": f"{DOMAIN}/visibility_audit", "dashboard_url_path": "lovelace"},
        )
        assert not conn.errors
        _, audit_payload = conn.results[-1]
        by_label = {row["label"]: row for row in audit_payload["elements"]}
        assert "Artist of the Week" in by_label
        assert by_label["Artist of the Week"]["status"] == "outside"
        assert by_label["Schedules"]["status"] == "managed"
        assert legacy.load_calls == []

        # 4. Live edit in HA (simulated via async_save) is immediately visible in picker + audit
        edited_overview = deepcopy(live._config)
        edited_overview["views"][0]["sections"][0]["cards"].append(
            {
                "type": "custom:mushroom-template-card",
                "primary": "Brand New Live Card",
                "visibility": [{"condition": "user", "users": ["u9"]}],
            }
        )
        await live.async_save(edited_overview)

        await ws_dashboard_nodes(
            engine.hass,
            conn,
            {"id": 4, "type": f"{DOMAIN}/dashboard_nodes", "dashboard_url_path": "lovelace"},
        )
        _, live_picker = conn.results[-1]
        assert "Brand New Live Card" in [
            n["label"] for n in live_picker["nodes"] if n["kind"] == "card"
        ]

        # 5. Custom dashboard picker + audit + live edit
        await ws_dashboard_nodes(
            engine.hass,
            conn,
            {
                "id": 5,
                "type": f"{DOMAIN}/dashboard_nodes",
                "dashboard_url_path": "dashboard-apartment",
            },
        )
        _, apt_picker = conn.results[-1]
        assert apt_picker["dashboard_url_path"] == "dashboard-apartment"
        assert "Apartment Lights" in [
            n["label"] for n in apt_picker["nodes"] if n["kind"] == "card"
        ]

        edited_apt = deepcopy(apt._config)
        edited_apt["views"][0]["cards"].append(
            {"type": "entities", "title": "Balcony Fan"}
        )
        await apt.async_save(edited_apt)
        await ws_dashboard_nodes(
            engine.hass,
            conn,
            {
                "id": 6,
                "type": f"{DOMAIN}/dashboard_nodes",
                "dashboard_url_path": "dashboard-apartment",
            },
        )
        _, apt_picker_live = conn.results[-1]
        assert "Balcony Fan" in [
            n["label"] for n in apt_picker_live["nodes"] if n["kind"] == "card"
        ]

        await ws_visibility_audit(
            engine.hass,
            conn,
            {
                "id": 7,
                "type": f"{DOMAIN}/visibility_audit",
                "dashboard_url_path": "dashboard-apartment",
            },
        )
        _, apt_audit = conn.results[-1]
        assert apt_audit["summary"]["managed"] == 1
        assert apt_audit["elements"][0]["label"] == "Apartment Lights"

        # 6. Breadcrumb backfill resolves from live dashboards (never legacy)
        changed = await _async_backfill_binding_breadcrumbs(runtime)
        assert changed is True
        assert overview_binding.breadcrumb == "Building › Other Dashboards › Schedules"
        assert apt_binding.breadcrumb == "Living Room › Apartment Lights"
        assert legacy.load_calls == []

    asyncio.run(_run())


def test_panel_ws_editor_and_audit_fallback_to_none_only(tmp_path: Path) -> None:
    """On stock HA installs with only None in dashboards, picker and audit fall back to None."""
    default_dash = _FakeStorageDashboard(_sample_overview_live(), title="Overview")
    engine = _engine(tmp_path, dashboards={None: default_dash})
    _attach_runtime(engine)

    async def _run() -> None:
        conn = _FakeConnection()
        await ws_dashboard_nodes(
            engine.hass,
            conn,
            {"id": 1, "type": f"{DOMAIN}/dashboard_nodes", "dashboard_url_path": "lovelace"},
        )
        assert not conn.errors
        _, picker_payload = conn.results[-1]
        assert "Artist of the Week" in [
            n["label"] for n in picker_payload["nodes"] if n["kind"] == "card"
        ]

        await ws_visibility_audit(
            engine.hass,
            conn,
            {"id": 2, "type": f"{DOMAIN}/visibility_audit", "dashboard_url_path": "lovelace"},
        )
        assert not conn.errors
        _, audit_payload = conn.results[-1]
        assert audit_payload["summary"]["outside"] == 2

    asyncio.run(_run())


def test_compute_users_for_binding_respects_include_mode(tmp_path: Path) -> None:
    """Sync uses OR by default; include_mode=all opts into intersection."""
    members = {
        "teachers": ["u1", "u2", "u3"],
        "staff": ["u2", "u3", "u4"],
    }
    engine = _engine(tmp_path)
    engine.store.members_by_group.return_value = members

    or_binding = Binding(
        id="b-or",
        expression=GroupExpression(include=["teachers", "staff"]),
        dashboard_url_path="lovelace",
        locator=Locator(kind="card", view_index=0, card_index=0),
    )
    and_binding = Binding(
        id="b-and",
        expression=GroupExpression(
            include=["teachers", "staff"], include_mode=INCLUDE_MODE_ALL
        ),
        dashboard_url_path="lovelace",
        locator=Locator(kind="card", view_index=0, card_index=1),
    )
    assert engine.compute_users_for_binding(or_binding) == ["u1", "u2", "u3", "u4"]
    assert engine.compute_users_for_binding(and_binding) == ["u2", "u3"]


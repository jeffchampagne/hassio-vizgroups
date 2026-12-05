"""Viz Groups admin panel registration + websocket API."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import voluptuous as vol

from homeassistant.components import panel_custom, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv

from .const import (
    CONF_AUTO_SYNC,
    DEFAULT_AUTO_SYNC,
    DOMAIN,
    INCLUDE_MODE_ANY,
    INCLUDE_MODES,
    MERGE_ENSURE_USER_BRANCH,
    MERGE_MODES,
    NAME,
    PANEL_ELEMENT,
    PANEL_ICON,
    PANEL_MODULE_URL,
    PANEL_PATH,
)
from .lovelace_sync import normalize_dashboard_url_path
from .membership import (
    GROUP_KIND_ROLE,
    MEMBER_TYPE_GROUP,
    MEMBER_TYPE_USER,
    flatten_group_users,
    normalize_kind,
    sensor_entity_id,
)
from .models import GroupExpression, Locator, new_binding, new_group, utcnow_iso
from .schemas import ws_save_group_schema
from .site_sync import (
    accept_proposal,
    apply_hub_document,
    build_hub_export_document,
    hub_nudge_message,
    is_hub,
    manual_match,
    mark_local_only_after_edit,
    normalize_site_sync_state,
    propose_auto_matches,
    sanitize_site_sync_for_panel,
    unmatch_site,
)
from .sync import (
    audit_dashboard_user_visibility,
    build_dashboard_preview_tree,
    list_visibility_nodes,
)


def _patch_binding_breadcrumb_serialization() -> None:
    """Ensure Binding.to_dict always emits breadcrumb (config-entry soft reload)."""
    from . import models

    binding_cls = models.Binding
    if getattr(binding_cls, "_vg_breadcrumb_to_dict", False):
        return
    original = binding_cls.to_dict

    def to_dict(self: Any) -> dict[str, Any]:
        data = original(self)
        data["breadcrumb"] = str(
            getattr(self, "breadcrumb", None) or data.get("breadcrumb") or ""
        )
        return data

    binding_cls.to_dict = to_dict  # type: ignore[method-assign]
    binding_cls._vg_breadcrumb_to_dict = True


_patch_binding_breadcrumb_serialization()


class _NoRuntime(RuntimeError):
    """Raised when Viz Groups has no active runtime."""


async def async_register_panel(hass: HomeAssistant) -> None:
    """Serve the Lit panel module and add the sidebar entry once."""
    import logging

    _log = logging.getLogger(__name__)
    bucket = hass.data.setdefault(DOMAIN, {})
    module = Path(__file__).parent / "frontend" / "panel.js"
    static_url = PANEL_MODULE_URL.split("?", 1)[0]
    try:
        await hass.http.async_register_static_paths(
            [StaticPathConfig(static_url, str(module), False)]
        )
    except Exception as err:  # noqa: BLE001
        # Path may already be registered after a soft reload.
        _log.debug("Viz Groups static path register skipped: %s", err)
    if bucket.get("panel"):
        bucket["panel_module_url"] = PANEL_MODULE_URL
        return
    try:
        await panel_custom.async_register_panel(
            hass,
            frontend_url_path=PANEL_PATH,
            webcomponent_name=PANEL_ELEMENT,
            sidebar_title=NAME,
            sidebar_icon=PANEL_ICON,
            module_url=PANEL_MODULE_URL,
            require_admin=True,
            embed_iframe=False,
            config={"domain": DOMAIN},
        )
    except Exception as err:  # noqa: BLE001
        _log.warning("Viz Groups panel register: %s", err)
        # Still mark registered so setup_entry can proceed.
    bucket["panel"] = True
    bucket["panel_module_url"] = PANEL_MODULE_URL


def async_register_websocket(hass: HomeAssistant) -> None:
    """Register admin-only websocket commands for the panel.

    Callers should importlib.reload this module (and sync) before invoking so
    disk updates are picked up. Re-register replaces handlers by command type.
    """
    _patch_binding_breadcrumb_serialization()
    bucket = hass.data.setdefault(DOMAIN, {})
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_list_users)
    websocket_api.async_register_command(hass, ws_save_group)
    websocket_api.async_register_command(hass, ws_delete_group)
    websocket_api.async_register_command(hass, ws_save_binding)
    websocket_api.async_register_command(hass, ws_delete_binding)
    websocket_api.async_register_command(hass, ws_sync)
    websocket_api.async_register_command(hass, ws_dashboard_nodes)
    websocket_api.async_register_command(hass, ws_visibility_audit)
    websocket_api.async_register_command(hass, ws_update_options)
    websocket_api.async_register_command(hass, ws_site_sync_get)
    websocket_api.async_register_command(hass, ws_site_sync_save)
    websocket_api.async_register_command(hass, ws_site_sync_match)
    websocket_api.async_register_command(hass, ws_site_sync_unmatch)
    websocket_api.async_register_command(hass, ws_site_sync_propose)
    websocket_api.async_register_command(hass, ws_site_sync_accept_proposal)
    websocket_api.async_register_command(hass, ws_site_sync_pull)
    websocket_api.async_register_command(hass, ws_site_sync_export)
    websocket_api.async_register_command(hass, ws_site_sync_drive_export)
    websocket_api.async_register_command(hass, ws_site_sync_drive_import)
    bucket["websocket"] = True



def _runtime(hass: HomeAssistant) -> Any:
    bucket = hass.data.get(DOMAIN) or {}
    for key, value in bucket.items():
        if key in ("panel", "websocket"):
            continue
        if hasattr(value, "store"):
            return value
    raise _NoRuntime()


def _disk_binding_breadcrumbs(hass: HomeAssistant) -> dict[str, str]:
    """Read breadcrumb strings from on-disk store (survives soft-reload class skew)."""
    import json

    try:
        raw = Path(hass.config.path(f".storage/{DOMAIN}")).read_text(encoding="utf-8")
        data = json.loads(raw)
        out: dict[str, str] = {}
        for item in (data.get("data") or data).get("bindings") or []:
            bid = item.get("id")
            crumb = str(item.get("breadcrumb") or "").strip()
            if bid and crumb:
                out[str(bid)] = crumb
        return out
    except Exception:  # noqa: BLE001
        return {}


def _looks_like_entity_id(text: str) -> bool:
    """True for ``domain.object_id`` style ids (no spaces)."""
    raw = (text or "").strip()
    if not raw or " " in raw or raw.count(".") != 1:
        return False
    domain, object_id = raw.split(".", 1)
    if not domain or not object_id:
        return False
    return domain.replace("_", "").isalnum() and all(
        ch.isalnum() or ch == "_" for ch in object_id
    )


def _entity_friendly_name(hass: HomeAssistant, entity_id: str) -> str | None:
    """Return HA friendly_name for an entity_id when available."""
    state = hass.states.get(entity_id)
    if state is not None:
        name = state.attributes.get("friendly_name")
        if isinstance(name, str) and name.strip():
            return name.strip()
    try:
        from homeassistant.helpers import entity_registry as er

        reg = er.async_get(hass)
        entry = reg.async_get(entity_id)
        if entry is not None:
            for candidate in (entry.name, entry.original_name):
                if isinstance(candidate, str) and candidate.strip():
                    return candidate.strip()
    except Exception:  # noqa: BLE001
        pass
    return None


def _resolve_display_text(hass: HomeAssistant, text: str) -> str:
    """Prefer friendly names when ``text`` (or breadcrumb segments) are entity ids."""
    raw = (text or "").strip()
    if not raw:
        return raw
    if " › " in raw:
        parts = [
            _resolve_display_text(hass, part) for part in raw.split(" › ")
        ]
        return " › ".join(parts)
    if _looks_like_entity_id(raw):
        friendly = _entity_friendly_name(hass, raw)
        if friendly:
            return friendly
    return raw


def _enrich_label_fields(hass: HomeAssistant, payload: dict[str, Any]) -> dict[str, Any]:
    """Resolve entity-id labels/breadcrumbs in a node/audit/binding dict."""
    if not isinstance(payload, dict):
        return payload
    for key in ("label", "breadcrumb", "snippet", "binding_label"):
        if key in payload and isinstance(payload[key], str) and payload[key]:
            payload[key] = _resolve_display_text(hass, payload[key])
    return payload


def _binding_to_dict(
    binding: Any,
    disk_crumbs: dict[str, str] | None = None,
    hass: HomeAssistant | None = None,
) -> dict[str, Any]:
    """Serialize a binding, always including breadcrumb (soft-reload safe)."""
    data = binding.to_dict()
    crumb = str(
        getattr(binding, "breadcrumb", None) or data.get("breadcrumb") or ""
    ).strip()
    if not crumb and disk_crumbs:
        crumb = disk_crumbs.get(str(data.get("id") or getattr(binding, "id", "")), "")
    label = str(getattr(binding, "label", None) or data.get("label") or "").strip()
    if hass is not None:
        label = _resolve_display_text(hass, label)
        crumb = _resolve_display_text(hass, crumb)
    data["label"] = label
    data["breadcrumb"] = crumb
    if crumb:
        try:
            binding.breadcrumb = crumb
        except Exception:  # noqa: BLE001
            pass
    if label and hass is not None:
        try:
            # Persist friendly name when the stored label was a raw entity_id.
            if _looks_like_entity_id(str(getattr(binding, "label", "") or "")):
                binding.label = label
        except Exception:  # noqa: BLE001
            pass
    return data


async def _async_backfill_binding_breadcrumbs(runtime: Any) -> bool:
    """Fill binding.breadcrumb from Lovelace node paths; return True if saved."""
    from .sync import list_visibility_nodes, locators_match

    by_dash: dict[str, list[Any]] = {}
    for binding in runtime.store.bindings.values():
        path = normalize_dashboard_url_path(binding.dashboard_url_path)
        by_dash.setdefault(path, []).append(binding)

    changed = False
    hass = runtime.hass

    # Always resolve entity-id labels / breadcrumb segments to friendly names.
    for binding in runtime.store.bindings.values():
        current_label = str(getattr(binding, "label", "") or "")
        resolved_label = _resolve_display_text(hass, current_label)
        if resolved_label and resolved_label != current_label:
            binding.label = resolved_label
            changed = True
        current_crumb = str(getattr(binding, "breadcrumb", "") or "")
        resolved_crumb = _resolve_display_text(hass, current_crumb)
        if resolved_crumb and resolved_crumb != current_crumb:
            binding.breadcrumb = resolved_crumb
            changed = True

    for path, bindings in by_dash.items():
        try:
            config = await runtime.sync_engine.async_get_lovelace_config(path)
        except Exception:  # noqa: BLE001
            continue
        nodes = list_visibility_nodes(config)
        for binding in bindings:
            for node in nodes:
                if not locators_match(binding.locator, node.get("locator")):
                    continue
                crumb = _resolve_display_text(
                    hass, str(node.get("breadcrumb") or "")
                )
                if crumb and getattr(binding, "breadcrumb", "") != crumb:
                    binding.breadcrumb = crumb
                    changed = True
                node_label = _resolve_display_text(
                    hass, str(node.get("label") or "")
                )
                current_label = str(getattr(binding, "label", "") or "")
                if node_label and (
                    not current_label
                    or _looks_like_entity_id(current_label)
                    or current_label == str(node.get("label") or "")
                ):
                    if current_label != node_label:
                        binding.label = node_label
                        changed = True
                break
    if changed:
        await runtime.store.async_save()
    return changed



def panel_snapshot(hass: HomeAssistant) -> dict[str, Any]:
    """Build panel payload with friendly names primary."""
    try:
        runtime = _runtime(hass)
    except _NoRuntime:
        return {
            "groups": [],
            "bindings": [],
            "users": [],
            "sync": {},
            "warning": "Viz Groups is not set up yet.",
        }

    users = runtime.list_users_for_panel()
    users_by_id = {u["id"]: u for u in users}
    groups_by_id = {g.id: g for g in runtime.store.groups.values()}
    members_tree = runtime.store.members_tree()
    effective_by_group = runtime.store.members_by_group()
    site_sync = normalize_site_sync_state(runtime.store.site_sync)
    synced_roles = site_sync.get("synced_roles") or {}
    site_sync_enabled = bool(site_sync.get("enabled"))
    hub_site_id = str(site_sync.get("hub_site_id") or "")
    this_is_hub = is_hub(site_sync)
    groups = []
    for group in runtime.store.groups.values():
        role_meta = synced_roles.get(group.id) if site_sync_enabled else None
        local_only_ids = set((role_meta or {}).get("local_only_user_ids") or [])
        member_rows = []
        nested_group_rows = []
        for member in group.members:
            if member.type == MEMBER_TYPE_USER:
                info = users_by_id.get(member.id)
                member_rows.append(
                    {
                        "type": MEMBER_TYPE_USER,
                        "id": member.id,
                        "name": (info or {}).get("name") or member.id,
                        "is_person": bool((info or {}).get("is_person")),
                        "local_only": member.id in local_only_ids,
                        "is_oidc": bool((info or {}).get("is_oidc")),
                    }
                )
            elif member.type == MEMBER_TYPE_GROUP:
                nested = groups_by_id.get(member.id)
                nested_group_rows.append(
                    {
                        "type": MEMBER_TYPE_GROUP,
                        "id": member.id,
                        "name": (nested.name if nested else None) or member.id,
                        "icon": (nested.icon if nested else None) or "mdi:account-group",
                        "kind": nested.kind if nested else None,
                        "missing": nested is None,
                    }
                )
                # Expand one level for editor UI (users + further nested groups).
                child_members = []
                if nested is not None:
                    for child in nested.members:
                        if child.type == MEMBER_TYPE_USER:
                            info = users_by_id.get(child.id)
                            child_members.append(
                                {
                                    "type": MEMBER_TYPE_USER,
                                    "id": child.id,
                                    "name": (info or {}).get("name") or child.id,
                                }
                            )
                        elif child.type == MEMBER_TYPE_GROUP:
                            cg = groups_by_id.get(child.id)
                            child_members.append(
                                {
                                    "type": MEMBER_TYPE_GROUP,
                                    "id": child.id,
                                    "name": (cg.name if cg else None) or child.id,
                                    "icon": (cg.icon if cg else None)
                                    or "mdi:account-group",
                                    "missing": cg is None,
                                }
                            )
                nested_group_rows[-1]["members"] = child_members
                nested_group_rows[-1]["effective_user_count"] = len(
                    flatten_group_users(member.id, members_tree)
                )
        effective_users = effective_by_group.get(group.id, [])
        multi_site = bool(
            site_sync_enabled
            and group.kind == GROUP_KIND_ROLE
            and role_meta is not None
        )
        groups.append(
            {
                **group.to_dict(),
                # Explicit null so the panel can tell untyped from missing key.
                "kind": group.kind,
                "sensor_entity_id": sensor_entity_id(
                    group.id, group.kind, domain=DOMAIN
                ),
                # Typed rows for UI (users + nested groups, direct membership).
                "members": member_rows + nested_group_rows,
                "member_count": len(group.members),
                "effective_user_ids": effective_users,
                "effective_user_count": len(effective_users),
                "nested_groups": nested_group_rows,
                "multi_site": multi_site,
                "sync_diverged": bool((role_meta or {}).get("diverged"))
                if multi_site
                else False,
                "sync_local_only_user_ids": sorted(local_only_ids) if multi_site else [],
                "sync_unmatched_links": list((role_meta or {}).get("unmatched_links") or [])
                if multi_site
                else [],
                "sync_hub_nudge": (
                    hub_nudge_message(hub_site_id)
                    if multi_site and not this_is_hub
                    else None
                ),
            }
        )
    groups.sort(key=lambda g: g["name"].casefold())

    disk_crumbs = _disk_binding_breadcrumbs(hass)
    bindings = [
        _binding_to_dict(b, disk_crumbs, hass) for b in runtime.store.bindings.values()
    ]
    bindings.sort(
        key=lambda b: (b.get("dashboard_url_path") or "", b.get("label") or b["id"])
    )

    dashboards: list[dict[str, Any]] = []
    try:
        dashboards = runtime.sync_engine.list_dashboards()
    except Exception:  # noqa: BLE001
        dashboards = [{"url_path": "lovelace", "title": "Overview", "mode": "storage"}]

    return {
        "groups": groups,
        "bindings": bindings,
        "users": users,
        "dashboards": dashboards,
        "sync": runtime.store.sync_meta.to_dict(),
        "options": dict(runtime.entry.options) if runtime.entry else {},
        "site_sync": sanitize_site_sync_for_panel(site_sync),
        "site_sync_is_hub": this_is_hub,
    }


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/subscribe"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_subscribe(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Push an initial snapshot to the panel."""

    @callback
    def _noop() -> None:
        return None

    connection.subscriptions[msg["id"]] = _noop
    connection.send_result(msg["id"])
    try:
        await _async_backfill_binding_breadcrumbs(_runtime(hass))
    except Exception:  # noqa: BLE001
        pass
    connection.send_message(
        websocket_api.event_message(
            msg["id"], {"event": "snapshot", **panel_snapshot(hass)}
        )
    )


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/list_users"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_list_users(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    try:
        runtime = _runtime(hass)
    except _NoRuntime:
        connection.send_result(msg["id"], [])
        return
    connection.send_result(msg["id"], runtime.list_users_for_panel())


def _apply_ws_members(runtime: Any, group: Any, msg: dict[str, Any]) -> None:
    """Apply members / legacy member_* fields from a websocket save payload."""
    if not any(k in msg for k in ("members", "member_user_ids", "member_group_ids")):
        return
    runtime.store.apply_members_payload(
        group,
        members=msg.get("members") if "members" in msg else None,
        member_user_ids=msg.get("member_user_ids") if "member_user_ids" in msg else None,
        member_group_ids=msg.get("member_group_ids")
        if "member_group_ids" in msg
        else None,
    )


def _refresh_synced_role_markers(runtime: Any, group: Any) -> None:
    """Update local-only / diverge markers after a local Role membership edit."""
    state = normalize_site_sync_state(runtime.store.site_sync)
    if not state.get("enabled"):
        return
    if normalize_kind(getattr(group, "kind", None)) != GROUP_KIND_ROLE:
        return
    synced = state.get("synced_roles") or {}
    if group.id not in synced:
        return
    # Hub edits redefine hub membership — clear local-only until next satellite pull.
    if is_hub(state):
        links = []
        from .site_sync import link_id_for_local_user

        for uid in group.member_user_ids:
            plink = link_id_for_local_user(
                state.get("person_links") or [],
                local_site_id=str(state.get("local_site_id") or ""),
                user_id=uid,
            )
            if plink:
                links.append(plink)
        synced[group.id] = {
            **synced[group.id],
            "hub_member_links": links,
            "local_only_user_ids": [],
            "unmatched_links": [],
            "diverged": False,
            "name": group.name,
            "icon": group.icon,
            "description": group.description,
            "hub_updated": utcnow_iso(),
        }
    else:
        synced[group.id] = mark_local_only_after_edit(
            synced_meta=synced.get(group.id),
            member_user_ids=group.member_user_ids,
            person_links=state.get("person_links") or [],
            local_site_id=str(state.get("local_site_id") or ""),
        )
    state["synced_roles"] = synced
    runtime.store.site_sync = state


@websocket_api.websocket_command(ws_save_group_schema(DOMAIN))
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save_group(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    group_id = (msg.get("group_id") or "").strip() or None
    previous_id = (msg.get("previous_group_id") or "").strip() or None
    kind_provided = "kind" in msg
    kind_value = normalize_kind(msg.get("kind")) if kind_provided else None

    def _apply_kind(group: Any) -> None:
        if kind_provided:
            # Validates Access→Role binding guard; may clear Role parent nests.
            runtime.store.change_kind(group, kind_value)

    # Rename when editing an existing group to a new id.
    if previous_id and group_id and previous_id != group_id:
        try:
            existing = await runtime.store.rename_group(previous_id, group_id)
        except ValueError as err:
            connection.send_error(msg["id"], "rename_failed", str(err))
            return
        existing.name = msg["name"].strip()
        existing.description = (msg.get("description") or "").strip()
        existing.icon = (
            msg.get("icon") or existing.icon or "mdi:account-group"
        ).strip()
        try:
            _apply_kind(existing)
        except ValueError as err:
            connection.send_error(msg["id"], "kind_blocked", str(err))
            return
        _apply_ws_members(runtime, existing, msg)
        existing.updated = utcnow_iso()
        _refresh_synced_role_markers(runtime, existing)
        await runtime.store.upsert_group(existing)
    else:
        lookup_id = previous_id or group_id
        existing = runtime.store.get_group(lookup_id) if lookup_id else None
        if existing:
            existing.name = msg["name"].strip()
            existing.description = (msg.get("description") or "").strip()
            existing.icon = (
                msg.get("icon") or existing.icon or "mdi:account-group"
            ).strip()
            try:
                _apply_kind(existing)
            except ValueError as err:
                connection.send_error(msg["id"], "kind_blocked", str(err))
                return
            _apply_ws_members(runtime, existing, msg)
            existing.updated = utcnow_iso()
            _refresh_synced_role_markers(runtime, existing)
            await runtime.store.upsert_group(existing)
        else:
            # New groups cannot yet be bound; still run change_kind for consistency
            # when a kind is provided (no-op guard on empty bindings).
            group = new_group(
                name=msg["name"].strip(),
                group_id=group_id,
                description=(msg.get("description") or "").strip(),
                icon=(msg.get("icon") or "mdi:account-group").strip(),
                kind=kind_value if kind_provided else None,
                members=msg.get("members"),
                member_user_ids=list(msg.get("member_user_ids") or []),
                member_group_ids=list(msg.get("member_group_ids") or []),
            )
            if runtime.store.get_group(group.id):
                connection.send_error(
                    msg["id"], "exists", f"Group {group.id} already exists"
                )
                return
            try:
                if kind_provided:
                    runtime.store.change_kind(group, kind_value)
            except ValueError as err:
                connection.send_error(msg["id"], "kind_blocked", str(err))
                return
            await runtime.store.upsert_group(group)
    await runtime.async_refresh_sensors()
    await runtime.async_maybe_autosync()
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/delete_group",
        vol.Required("group_id"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_group(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    await runtime.store.delete_group(msg["group_id"])
    await runtime.async_refresh_sensors()
    await runtime.async_maybe_autosync()
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/save_binding",
        vol.Optional("binding_id"): str,
        vol.Required("dashboard_url_path"): str,
        vol.Required("include"): [str],
        vol.Optional("exclude"): [str],
        vol.Optional("include_mode"): vol.In(list(INCLUDE_MODES)),
        vol.Required("locator"): dict,
        vol.Optional("merge_mode"): vol.In(list(MERGE_MODES)),
        vol.Optional("fingerprint"): str,
        vol.Optional("label"): str,
        vol.Optional("breadcrumb"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_save_binding(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    include = list(msg.get("include") or [])
    if not include:
        connection.send_error(
            msg["id"], "include_required", "At least one include group is required"
        )
        return
    binding_id = (msg.get("binding_id") or "").strip() or None
    existing = runtime.store.get_binding(binding_id) if binding_id else None
    expression = GroupExpression(
        include=include,
        exclude=list(msg.get("exclude") or []),
        include_mode=msg.get("include_mode") or INCLUDE_MODE_ANY,
    )
    locator = Locator.from_dict(msg["locator"])
    dashboard_path = normalize_dashboard_url_path(msg["dashboard_url_path"])
    if existing:
        existing.expression = expression
        existing.dashboard_url_path = dashboard_path
        existing.locator = locator
        existing.merge_mode = msg.get("merge_mode") or existing.merge_mode
        if "fingerprint" in msg:
            existing.fingerprint = msg.get("fingerprint") or ""
        if "label" in msg:
            existing.label = msg.get("label") or ""
        if "breadcrumb" in msg:
            existing.breadcrumb = msg.get("breadcrumb") or ""
        existing.updated = utcnow_iso()
        existing.stale = False
        await runtime.store.upsert_binding(existing)
    else:
        binding = new_binding(
            expression=expression,
            dashboard_url_path=dashboard_path,
            locator=locator,
            merge_mode=msg.get("merge_mode") or MERGE_ENSURE_USER_BRANCH,
            fingerprint=msg.get("fingerprint") or "",
            label=msg.get("label") or "",
            breadcrumb=msg.get("breadcrumb") or "",
            binding_id=binding_id,
        )
        await runtime.store.upsert_binding(binding)
    await runtime.async_maybe_autosync()
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/delete_binding",
        vol.Required("binding_id"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_delete_binding(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    await runtime.store.delete_binding(msg["binding_id"])
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/sync",
        vol.Optional("dashboard"): str,
        vol.Optional("dry_run"): cv.boolean,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_sync(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    try:
        await _async_backfill_binding_breadcrumbs(runtime)
    except Exception:  # noqa: BLE001
        pass
    summary = await runtime.sync_engine.async_sync(
        dashboard=msg.get("dashboard"),
        dry_run=msg.get("dry_run"),
    )
    snap = panel_snapshot(hass)
    snap["last_sync_result"] = summary
    connection.send_result(msg["id"], snap)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/dashboard_nodes",
        vol.Required("dashboard_url_path"): str,
        vol.Optional("force", default=False): cv.boolean,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_dashboard_nodes(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    path = normalize_dashboard_url_path(msg["dashboard_url_path"])
    force = bool(msg.get("force", False))
    try:
        config = await runtime.sync_engine.async_get_lovelace_config(
            path, force=force
        )
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "dashboard_error", str(err))
        return
    nodes = list_visibility_nodes(config)
    tree = build_dashboard_preview_tree(config)

    def _walk_tree(items: list[Any]) -> None:
        for item in items:
            if not isinstance(item, dict):
                continue
            _enrich_label_fields(hass, item)
            for key in ("cards", "sections", "children"):
                kids = item.get(key)
                if isinstance(kids, list):
                    _walk_tree(kids)

    for node in nodes:
        _enrich_label_fields(hass, node)
    _walk_tree(tree)
    connection.send_result(
        msg["id"],
        {
            "nodes": nodes,
            "tree": tree,
            "dashboard_url_path": path,
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/visibility_audit",
        vol.Required("dashboard_url_path"): str,
        vol.Optional("force", default=False): cv.boolean,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_visibility_audit(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Scan a dashboard for condition:user visibility vs Viz Groups bindings."""
    runtime = _runtime(hass)
    path = normalize_dashboard_url_path(msg["dashboard_url_path"])
    force = bool(msg.get("force", False))
    try:
        config = await runtime.sync_engine.async_get_lovelace_config(
            path, force=force
        )
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "dashboard_error", str(err))
        return
    report = audit_dashboard_user_visibility(
        config,
        dashboard_url_path=path,
        bindings=list(runtime.store.bindings.values()),
    )
    for row in report.get("elements") or []:
        if isinstance(row, dict):
            _enrich_label_fields(hass, row)
    connection.send_result(msg["id"], report)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/update_options",
        vol.Optional("auto_sync"): cv.boolean,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_update_options(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Update config-entry options from the panel (e.g. auto_sync)."""
    runtime = _runtime(hass)
    entry = runtime.entry
    if entry is None:
        connection.send_error(msg["id"], "no_entry", "Viz Groups has no config entry")
        return
    options = dict(entry.options)
    if "auto_sync" in msg:
        options[CONF_AUTO_SYNC] = bool(msg["auto_sync"])
    hass.config_entries.async_update_entry(entry, options=options)
    runtime.entry = entry
    runtime.sync_engine.options = dict(options)
    connection.send_result(msg["id"], panel_snapshot(hass))


def _merge_site_sync_config(current: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    """Merge a panel save payload into site_sync state (preserve peer tokens)."""
    state = normalize_site_sync_state(current)
    if "enabled" in patch:
        state["enabled"] = bool(patch["enabled"])
    if "local_site_id" in patch:
        state["local_site_id"] = str(patch.get("local_site_id") or "").strip()
    if "hub_site_id" in patch:
        state["hub_site_id"] = str(patch.get("hub_site_id") or "").strip()
    if "transport" in patch:
        state["transport"] = str(patch.get("transport") or state["transport"]).strip()
    if "auto_provision" in patch:
        state["auto_provision"] = bool(patch["auto_provision"])
    if "drive" in patch and isinstance(patch["drive"], dict):
        drive = dict(state.get("drive") or {})
        drive.update(
            {
                k: patch["drive"][k]
                for k in ("enabled", "folder_path")
                if k in patch["drive"]
            }
        )
        state["drive"] = drive
    if "peers" in patch and isinstance(patch["peers"], list):
        old_by_id = {
            str(p.get("site_id") or ""): p for p in (state.get("peers") or [])
        }
        peers: list[dict[str, Any]] = []
        for raw in patch["peers"]:
            if not isinstance(raw, dict):
                continue
            site_id = str(raw.get("site_id") or "").strip()
            if not site_id:
                continue
            prev = old_by_id.get(site_id) or {}
            token = str(raw.get("token") or "").strip()
            if not token:
                token = str(prev.get("token") or "")
            peers.append(
                {
                    "site_id": site_id,
                    "label": str(raw.get("label") or site_id).strip(),
                    "base_url": str(raw.get("base_url") or "").strip().rstrip("/"),
                    "token": token,
                    "has_token": bool(token),
                    "last_sync": raw.get("last_sync", prev.get("last_sync")),
                    "last_error": raw.get("last_error", prev.get("last_error")),
                    "reachable": raw.get("reachable", prev.get("reachable")),
                }
            )
        state["peers"] = peers
    if "person_links" in patch and isinstance(patch["person_links"], list):
        state["person_links"] = list(patch["person_links"])
    return normalize_site_sync_state(state)


async def _async_apply_role_plans(runtime: Any, plans: list[dict[str, Any]]) -> None:
    """Apply hub Role membership plans locally (create missing Role groups)."""
    from .models import MemberRef

    for plan in plans:
        gid = plan["group_id"]
        group = runtime.store.get_group(gid)
        if group is None:
            group = new_group(
                name=plan["name"] or gid,
                group_id=gid,
                description=plan.get("description") or "",
                icon=plan.get("icon") or "mdi:account-group",
                kind=GROUP_KIND_ROLE,
                member_user_ids=list(plan.get("member_user_ids") or []),
            )
        else:
            # Never overwrite Access groups.
            if normalize_kind(group.kind) not in (GROUP_KIND_ROLE, None):
                continue
            group.kind = GROUP_KIND_ROLE
            if plan.get("name"):
                group.name = plan["name"]
            if plan.get("icon"):
                group.icon = plan["icon"]
            if plan.get("description") is not None:
                group.description = plan["description"]
            group.members = [
                MemberRef.user(uid) for uid in (plan.get("member_user_ids") or [])
            ]
            group.updated = utcnow_iso()
        await runtime.store.upsert_group(group)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/site_sync_get"})
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_get(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_save",
        vol.Optional("enabled"): cv.boolean,
        vol.Optional("local_site_id"): str,
        vol.Optional("hub_site_id"): str,
        vol.Optional("transport"): str,
        vol.Optional("auto_provision"): cv.boolean,
        vol.Optional("peers"): list,
        vol.Optional("person_links"): list,
        vol.Optional("drive"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_save(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    patch = {k: v for k, v in msg.items() if k not in ("id", "type")}
    merged = _merge_site_sync_config(runtime.store.site_sync, patch)
    await runtime.store.async_save_site_sync(merged)
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_match",
        vol.Required("local_user_id"): str,
        vol.Required("remote_site_id"): str,
        vol.Required("remote_user_id"): str,
        vol.Optional("label"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_match(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    local_site = str(state.get("local_site_id") or "").strip()
    if not local_site:
        connection.send_error(msg["id"], "no_local_site", "Set this site’s id first")
        return
    try:
        links = manual_match(
            list(state.get("person_links") or []),
            local_site_id=local_site,
            local_user_id=str(msg["local_user_id"]),
            remote_site_id=str(msg["remote_site_id"]),
            remote_user_id=str(msg["remote_user_id"]),
            label=str(msg.get("label") or ""),
        )
    except ValueError as err:
        connection.send_error(msg["id"], "match_failed", str(err))
        return
    state["person_links"] = links
    await runtime.store.async_save_site_sync(state)
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_unmatch",
        vol.Required("person_link_id"): str,
        vol.Optional("site_id"): str,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_unmatch(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    state["person_links"] = unmatch_site(
        list(state.get("person_links") or []),
        person_link_id=str(msg["person_link_id"]),
        site_id=(str(msg["site_id"]) if msg.get("site_id") else None),
    )
    await runtime.store.async_save_site_sync(state)
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_propose",
        vol.Required("remote_site_id"): str,
        vol.Optional("remote_users"): list,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_propose(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Propose auto-matches against a peer user directory (caller-supplied)."""
    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    local_site = str(state.get("local_site_id") or "").strip()
    remote_site = str(msg["remote_site_id"]).strip()
    if not local_site or not remote_site:
        connection.send_error(msg["id"], "sites_required", "Local and remote site ids required")
        return
    remote_users = list(msg.get("remote_users") or [])
    # If the peer is reachable, try pulling its export for identity rows via person_links only.
    result = propose_auto_matches(
        runtime.list_users_for_panel(),
        remote_users,
        local_site_id=local_site,
        remote_site_id=remote_site,
        existing_links=state.get("person_links") or [],
    )
    connection.send_result(msg["id"], result)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_accept_proposal",
        vol.Required("proposal"): dict,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_accept_proposal(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    try:
        state["person_links"] = accept_proposal(
            list(state.get("person_links") or []), msg["proposal"]
        )
    except ValueError as err:
        connection.send_error(msg["id"], "accept_failed", str(err))
        return
    await runtime.store.async_save_site_sync(state)
    connection.send_result(msg["id"], panel_snapshot(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_export",
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_export(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    roles = [g.to_dict() for g in runtime.store.groups.values() if g.kind == GROUP_KIND_ROLE]
    doc = build_hub_export_document(state=state, role_groups=roles)
    connection.send_result(msg["id"], doc)


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_pull",
        vol.Optional("dry_run"): cv.boolean,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_pull(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Pull Role membership from the configured hub over Tailscale HTTP."""
    from .site_sync_transport import async_pull_hub_document

    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    if not state.get("enabled"):
        connection.send_error(msg["id"], "disabled", "Cross-site Role sync is disabled")
        return
    if is_hub(state):
        connection.send_error(
            msg["id"], "is_hub", "This site is the hub — peers pull from here"
        )
        return
    hub_id = str(state.get("hub_site_id") or "").strip()
    peer = next(
        (p for p in (state.get("peers") or []) if p.get("site_id") == hub_id),
        None,
    )
    if not peer or not peer.get("base_url") or not peer.get("token"):
        connection.send_error(
            msg["id"],
            "hub_peer",
            "Add the hub peer with base URL and access token first",
        )
        return
    try:
        document = await async_pull_hub_document(
            hass, base_url=str(peer["base_url"]), token=str(peer["token"])
        )
    except Exception as err:  # noqa: BLE001
        state["last_error"] = str(err)
        peer["last_error"] = str(err)
        peer["reachable"] = False
        await runtime.store.async_save_site_sync(state)
        connection.send_error(msg["id"], "pull_failed", str(err))
        return

    local_members = {
        g.id: list(g.member_user_ids)
        for g in runtime.store.groups.values()
        if g.kind == GROUP_KIND_ROLE
    }
    try:
        applied = apply_hub_document(
            state=state, document=document, local_role_members=local_members
        )
    except ValueError as err:
        connection.send_error(msg["id"], "apply_failed", str(err))
        return

    peer["reachable"] = True
    peer["last_error"] = None
    peer["last_sync"] = utcnow_iso()
    new_state = applied["state"]
    # Preserve tokens from previous peer rows.
    new_state["peers"] = state["peers"]
    dry_run = bool(msg.get("dry_run", False))
    if not dry_run:
        await runtime.store.async_save_site_sync(new_state)
        await _async_apply_role_plans(runtime, applied["plans"])
        await runtime.async_refresh_sensors()
        await runtime.async_maybe_autosync()
    connection.send_result(
        msg["id"],
        {
            "dry_run": dry_run,
            "plans": applied["plans"],
            "snapshot": panel_snapshot(hass),
        },
    )


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_drive_export",
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_drive_export(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Optional Drive scaffold: write hub export JSON to a configured folder."""
    from .site_sync_transport import async_export_drive_file

    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    drive = state.get("drive") or {}
    folder = str(drive.get("folder_path") or "").strip()
    if not folder:
        connection.send_error(
            msg["id"],
            "no_folder",
            "Set a local folder path for Drive-scaffold export first",
        )
        return
    roles = [g.to_dict() for g in runtime.store.groups.values() if g.kind == GROUP_KIND_ROLE]
    doc = build_hub_export_document(state=state, role_groups=roles)
    try:
        path = await async_export_drive_file(hass, doc, folder)
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "export_failed", str(err))
        return
    drive["last_export"] = utcnow_iso()
    drive["enabled"] = True
    state["drive"] = drive
    await runtime.store.async_save_site_sync(state)
    connection.send_result(msg["id"], {"path": path, "snapshot": panel_snapshot(hass)})


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/site_sync_drive_import",
        vol.Optional("dry_run"): cv.boolean,
    }
)
@websocket_api.require_admin
@websocket_api.async_response
async def ws_site_sync_drive_import(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Optional Drive scaffold: import hub JSON from a configured folder."""
    from .site_sync_transport import async_import_drive_file

    runtime = _runtime(hass)
    state = normalize_site_sync_state(runtime.store.site_sync)
    if not state.get("enabled"):
        connection.send_error(msg["id"], "disabled", "Cross-site Role sync is disabled")
        return
    drive = state.get("drive") or {}
    folder = str(drive.get("folder_path") or "").strip()
    if not folder:
        connection.send_error(msg["id"], "no_folder", "Set a local folder path first")
        return
    try:
        document = await async_import_drive_file(hass, folder)
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "import_failed", str(err))
        return
    local_members = {
        g.id: list(g.member_user_ids)
        for g in runtime.store.groups.values()
        if g.kind == GROUP_KIND_ROLE
    }
    try:
        applied = apply_hub_document(
            state=state, document=document, local_role_members=local_members
        )
    except ValueError as err:
        connection.send_error(msg["id"], "apply_failed", str(err))
        return
    dry_run = bool(msg.get("dry_run", False))
    if not dry_run:
        new_state = applied["state"]
        drive["last_import"] = utcnow_iso()
        new_state["drive"] = drive
        await runtime.store.async_save_site_sync(new_state)
        await _async_apply_role_plans(runtime, applied["plans"])
        await runtime.async_refresh_sensors()
        await runtime.async_maybe_autosync()
    connection.send_result(
        msg["id"],
        {
            "dry_run": dry_run,
            "plans": applied["plans"],
            "snapshot": panel_snapshot(hass),
        },
    )

"""Transport helpers for cross-site Role sync (Tailscale primary, Drive scaffold).

Uses Home Assistant's aiohttp session for peer pulls. Tokens stay in HA storage
and are never logged. Public docs/examples use placeholders only.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.helpers.aiohttp_client import async_get_clientsession

from .const import DOMAIN, SITE_SYNC_HTTP_PATH
from .site_sync import (
    drive_export_filename,
    parse_drive_import,
    serialize_drive_export,
)

_LOGGER = logging.getLogger(__name__)


async def async_pull_hub_document(
    hass: HomeAssistant,
    *,
    base_url: str,
    token: str,
    timeout: float = 30.0,
) -> dict[str, Any]:
    """Pull the hub Role sync document over HTTP (Tailscale / LAN peer)."""
    from aiohttp import ClientTimeout

    url = f"{base_url.rstrip('/')}{SITE_SYNC_HTTP_PATH}"
    session = async_get_clientsession(hass)
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
    }
    async with session.get(
        url, headers=headers, timeout=ClientTimeout(total=timeout)
    ) as resp:
        text = await resp.text()
        if resp.status >= 400:
            raise RuntimeError(f"Hub pull failed HTTP {resp.status}: {text[:200]}")
        data = json.loads(text)
    if not isinstance(data, dict):
        raise RuntimeError("Hub returned a non-object JSON payload")
    return data


async def async_export_drive_file(
    hass: HomeAssistant,
    document: dict[str, Any],
    folder_path: str,
) -> str:
    """Write sync JSON into a local folder (Drive sync tool can mirror it).

    No Google API credentials are stored or required in-repo. Operators point a
    Drive/rclone mirror at ``folder_path``.
    """
    folder = Path(folder_path).expanduser()
    if not folder.is_absolute():
        folder = Path(hass.config.path(folder_path))
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / drive_export_filename()
    payload = serialize_drive_export(document)
    await hass.async_add_executor_job(_write_json, target, payload)
    _LOGGER.info("Viz Groups wrote Drive-scaffold export to %s", target)
    return str(target)


async def async_import_drive_file(
    hass: HomeAssistant,
    folder_path: str,
) -> dict[str, Any]:
    """Read sync JSON from a local folder mirrored from Drive."""
    folder = Path(folder_path).expanduser()
    if not folder.is_absolute():
        folder = Path(hass.config.path(folder_path))
    target = folder / drive_export_filename()
    raw = await hass.async_add_executor_job(_read_json, target)
    return parse_drive_import(raw)


def _write_json(path: Path, payload: dict[str, Any]) -> None:
    path.write_text(
        json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8"
    )


def _read_json(path: Path) -> Any:
    if not path.is_file():
        raise FileNotFoundError(f"Missing sync file: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def register_export_http_view(hass: HomeAssistant) -> None:
    """Register authenticated HTTP export endpoint for peer pulls."""
    from homeassistant.components.http import HomeAssistantView

    bucket = hass.data.setdefault(DOMAIN, {})
    if bucket.get("site_sync_http"):
        return

    class VizGroupsSiteSyncExportView(HomeAssistantView):
        """GET Role sync document (admin / long-lived token)."""

        url = SITE_SYNC_HTTP_PATH
        name = f"api:{DOMAIN}:site_sync_export"
        requires_auth = True

        async def get(self, request: Any) -> Any:
            from .panel import _runtime
            from .site_sync import build_hub_export_document, is_hub

            try:
                runtime = _runtime(request.app["hass"])
            except Exception:  # noqa: BLE001
                return self.json({"error": "Viz Groups is not set up"}, status_code=503)
            state = runtime.store.site_sync
            if not state.get("enabled"):
                return self.json(
                    {"error": "Cross-site Role sync is disabled"}, status_code=403
                )
            if not is_hub(state):
                return self.json(
                    {"error": "This site is not the designated hub"}, status_code=403
                )
            roles = [
                g.to_dict()
                for g in runtime.store.groups.values()
                if g.kind == "role"
            ]
            doc = build_hub_export_document(state=state, role_groups=roles)
            return self.json(doc)

    hass.http.register_view(VizGroupsSiteSyncExportView())
    bucket["site_sync_http"] = True

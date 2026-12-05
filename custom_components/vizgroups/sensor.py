"""Group membership sensors for Viz Groups."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .const import ATTR_GROUP_ID, ATTR_MEMBER_NAMES, ATTR_MEMBERS, DOMAIN
from .membership import sensor_entity_id
from .models import Group


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddEntitiesCallback,
) -> None:
    """Set up membership sensors from the runtime."""
    runtime = hass.data[DOMAIN][entry.entry_id]
    runtime.sensor_add_entities = async_add_entities
    entities = [
        GroupMembershipSensor(runtime, group) for group in runtime.store.groups.values()
    ]
    if entities:
        async_add_entities(entities)
    runtime.sensors = {e.group_id: e for e in entities}


class GroupMembershipSensor(SensorEntity):
    """Expose effective member count + members attribute for automations."""

    _attr_has_entity_name = True
    _attr_icon = "mdi:account-group"

    def __init__(self, runtime: Any, group: Group) -> None:
        self._runtime = runtime
        self._group = group
        # unique_id keeps the storage group id (hyphens ok) so reclassify /
        # entity_id renames stay tied to the same registry entry.
        self._attr_unique_id = f"{DOMAIN}_{group.id}"
        self._attr_name = group.name
        self._attr_native_value = len(self._effective_user_ids())
        # Deterministic entity_id includes kind when classified:
        # sensor.vizgroups_role_<id> / sensor.vizgroups_access_<id>
        # Hyphens in group.id are sanitized to underscores for HA object_ids.
        self.entity_id = sensor_entity_id(group.id, group.kind, domain=DOMAIN)

    def _effective_user_ids(self) -> list[str]:
        return self._runtime.store.members_by_group().get(self._group.id, [])

    @property
    def group_id(self) -> str:
        return self._group.id

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        effective = self._effective_user_ids()
        names = self._runtime.display_names_for(effective)
        attrs: dict[str, Any] = {
            ATTR_GROUP_ID: self._group.id,
            ATTR_MEMBERS: list(effective),
            ATTR_MEMBER_NAMES: names,
            "member_user_ids": list(self._group.member_user_ids),
            "member_group_ids": list(self._group.member_group_ids),
            "members_typed": [m.to_dict() for m in self._group.members],
            "description": self._group.description,
            "icon": self._group.icon,
        }
        if self._group.kind is not None:
            attrs["kind"] = self._group.kind
        return attrs

    @callback
    def apply_group(self, group: Group) -> None:
        self._group = group
        self._attr_name = group.name
        self._attr_native_value = len(self._effective_user_ids())
        self._attr_icon = group.icon or "mdi:account-group"
        # Keep entity_id aligned when kind is classified or changed.
        # unique_id stays on storage group.id so the registry entry is stable.
        new_entity_id = sensor_entity_id(group.id, group.kind, domain=DOMAIN)
        if new_entity_id != self.entity_id:
            self._async_set_entity_id(new_entity_id)
        self.async_write_ha_state()

    def _async_set_entity_id(self, new_entity_id: str) -> None:
        """Update entity_id, preferring entity registry when already registered."""
        hass = getattr(self, "hass", None)
        registry_entry = getattr(self, "registry_entry", None)
        if hass is not None and registry_entry is not None:
            from homeassistant.helpers import entity_registry as er

            try:
                er.async_get(hass).async_update_entity(
                    self.entity_id, new_entity_id=new_entity_id
                )
                return
            except Exception:  # noqa: BLE001
                # Fall through if target id is taken or registry rejects.
                pass
        self.entity_id = new_entity_id

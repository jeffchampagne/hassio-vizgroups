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
        self._attr_unique_id = f"{DOMAIN}_{group.id}"
        self._attr_name = group.name
        self._attr_native_value = len(self._effective_user_ids())
        # Deterministic entity_id includes kind when classified:
        # sensor.vizgroups_role_<id> / sensor.vizgroups_access_<id>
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
        self.entity_id = sensor_entity_id(group.id, group.kind, domain=DOMAIN)
        self.async_write_ha_state()

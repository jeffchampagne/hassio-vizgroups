"""Constants for Viz Groups."""

from __future__ import annotations

DOMAIN = "vizgroups"
NAME = "Viz Groups"

PLATFORMS: list[str] = ["sensor"]

STORAGE_KEY = DOMAIN
STORAGE_VERSION = 1

CONF_AUTO_SYNC = "auto_sync"
CONF_DASHBOARDS = "dashboards"
CONF_DRY_RUN = "dry_run"
CONF_NORMALIZE_DUPLICATES = "normalize_duplicates"

DEFAULT_AUTO_SYNC = True
DEFAULT_DRY_RUN = False
DEFAULT_NORMALIZE_DUPLICATES = True

ATTR_GROUP_ID = "group_id"
ATTR_MEMBERS = "members"
ATTR_MEMBER_NAMES = "member_names"
ATTR_INCLUDE = "include"
ATTR_EXCLUDE = "exclude"
ATTR_BINDING_ID = "binding_id"
ATTR_DASHBOARD = "dashboard"
ATTR_USER_ID = "user_id"
ATTR_USER_IDS = "user_ids"
ATTR_IS_MEMBER = "is_member"

EVENT_SYNCED = f"{DOMAIN}_synced"
EVENT_MEMBERSHIP_CHANGED = f"{DOMAIN}_membership_changed"

PANEL_PATH = "vizgroups"
PANEL_ELEMENT = "vizgroups-panel"
PANEL_MODULE_URL = f"/{DOMAIN}/panel.js?v=change-type-transport1"
PANEL_ICON = "mdi:account-group"

# Cross-site Role sync (optional / off by default).
CONF_SITE_SYNC = "site_sync"
DEFAULT_SITE_SYNC_ENABLED = False
DEFAULT_SITE_SYNC_AUTO_PROVISION = False
SITE_SYNC_HTTP_PATH = f"/api/{DOMAIN}/site_sync/export"

# Group kinds (AGDLP-style). Persist as role | permission; UI labels Role / Access.
# Missing kind = legacy untyped until the admin classifies the group.
GROUP_KIND_ROLE = "role"
GROUP_KIND_PERMISSION = "permission"
GROUP_KINDS = (GROUP_KIND_ROLE, GROUP_KIND_PERMISSION)

# Sensor object_id infix matching kind (entity_id = sensor.vizgroups_{infix}{group_id}).
SENSOR_KIND_INFIX_ROLE = "role_"
SENSOR_KIND_INFIX_ACCESS = "access_"

MERGE_REPLACE_USER = "replace_user_condition"
MERGE_ENSURE_USER_BRANCH = "ensure_user_branch"
MERGE_MODES = (MERGE_REPLACE_USER, MERGE_ENSURE_USER_BRANCH)

# Include-group combine mode for a binding expression.
# "any" = union (OR, default); "all" = intersection (AND).
# Keep in sync with membership.INCLUDE_MODE_*.
INCLUDE_MODE_ANY = "any"
INCLUDE_MODE_ALL = "all"
INCLUDE_MODES = (INCLUDE_MODE_ANY, INCLUDE_MODE_ALL)

LOCATOR_KINDS = ("view", "section", "card", "other")

EMPTY_GROUP_POLICY = "fail_closed"

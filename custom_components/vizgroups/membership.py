"""Pure membership math for Viz Groups (no Home Assistant imports)."""

from __future__ import annotations

from typing import Any, Iterable, Mapping, Sequence

MEMBER_TYPE_USER = "user"
MEMBER_TYPE_GROUP = "group"
MEMBER_TYPES = (MEMBER_TYPE_USER, MEMBER_TYPE_GROUP)

# Group kinds (kept here so tests need no HA const). UI label for permission = Access.
GROUP_KIND_ROLE = "role"
GROUP_KIND_PERMISSION = "permission"
GROUP_KINDS = (GROUP_KIND_ROLE, GROUP_KIND_PERMISSION)

SENSOR_KIND_INFIX_ROLE = "role_"
SENSOR_KIND_INFIX_ACCESS = "access_"

# Include-group combine mode (kept here so membership tests need no HA const).
INCLUDE_MODE_ANY = "any"
INCLUDE_MODE_ALL = "all"
INCLUDE_MODES = (INCLUDE_MODE_ANY, INCLUDE_MODE_ALL)


def normalize_kind(value: Any) -> str | None:
    """Return ``role`` / ``permission``, or ``None`` for missing/legacy untyped."""
    if value is None:
        return None
    kind = str(value).strip().lower()
    if not kind:
        return None
    # Accept UI synonyms.
    if kind in ("access", "access_group", "access-group"):
        return GROUP_KIND_PERMISSION
    if kind not in GROUP_KINDS:
        return None
    return kind


def sanitize_object_id_part(value: str) -> str:
    """Make a group-id fragment safe for HA entity object_id.

    Storage group ids may contain hyphens (``_slugify``), but HA object_ids
    only allow ``[a-z0-9_]``. Storage ids themselves are left unchanged.
    """
    return str(value or "").strip().lower().replace("-", "_")


def sensor_object_id(
    group_id: str,
    kind: str | None = None,
    *,
    domain: str = "vizgroups",
) -> str:
    """HA sensor object_id for a group (without ``sensor.`` domain prefix).

    Typed groups encode kind: ``vizgroups_role_<id>`` / ``vizgroups_access_<id>``.
    Untyped/legacy groups keep ``vizgroups_<id>`` until classified.
    Hyphens in ``group_id`` are replaced with underscores for HA validity.
    """
    gid = sanitize_object_id_part(group_id)
    resolved = normalize_kind(kind)
    if resolved == GROUP_KIND_ROLE:
        return f"{domain}_{SENSOR_KIND_INFIX_ROLE}{gid}"
    if resolved == GROUP_KIND_PERMISSION:
        return f"{domain}_{SENSOR_KIND_INFIX_ACCESS}{gid}"
    return f"{domain}_{gid}"


def sensor_entity_id(
    group_id: str,
    kind: str | None = None,
    *,
    domain: str = "vizgroups",
) -> str:
    """Full entity_id ``sensor.vizgroups_(role_|access_|)<sanitized_id>``."""
    return f"sensor.{sensor_object_id(group_id, kind, domain=domain)}"


def group_id_candidates_from_sensor_ref(value: str) -> list[str]:
    """Expand a sensor entity / object id into possible stored group ids.

    Includes both underscored (entity-safe) and hyphenated forms so lookups
    still resolve groups whose storage id contains hyphens.
    """
    needle = str(value or "").strip()
    if not needle:
        return []
    for prefix in ("sensor.vizgroups_", "sensor.groups_", "vizgroups_", "groups_"):
        if needle.startswith(prefix):
            needle = needle.removeprefix(prefix)
            break
    raw = [needle]
    for infix in (SENSOR_KIND_INFIX_ROLE, SENSOR_KIND_INFIX_ACCESS):
        if needle.startswith(infix):
            bare = needle.removeprefix(infix)
            if bare and bare not in raw:
                raw.append(bare)
    candidates: list[str] = []
    for part in raw:
        for variant in (part, part.replace("_", "-"), sanitize_object_id_part(part)):
            if variant and variant not in candidates:
                candidates.append(variant)
    return candidates


def filter_members_for_kind(
    members: Iterable[Any],
    kind: str | None,
) -> list[dict[str, str]]:
    """Enforce membership rules for a kind.

    - Role: users only (nested groups dropped).
    - Permission / untyped: users + nested groups kept.
    """
    refs = normalize_members(members)
    resolved = normalize_kind(kind)
    if resolved == GROUP_KIND_ROLE:
        return [r for r in refs if r["type"] == MEMBER_TYPE_USER]
    return refs


def member_kind_violations(
    members: Iterable[Any],
    kind: str | None,
) -> list[str]:
    """Return short violation codes for illegal membership under ``kind``."""
    resolved = normalize_kind(kind)
    refs = normalize_members(members)
    if resolved == GROUP_KIND_ROLE and any(r["type"] == MEMBER_TYPE_GROUP for r in refs):
        return ["role_nested_groups"]
    return []


def _binding_expression(raw: Any) -> Mapping[str, Any]:
    """Normalize a Binding / dict into an expression mapping."""
    if raw is None:
        return {}
    if isinstance(raw, Mapping):
        expr = raw.get("expression")
        if isinstance(expr, Mapping):
            return expr
        # Already an expression-like mapping.
        if "include" in raw or "exclude" in raw:
            return raw
        return {}
    expr = getattr(raw, "expression", None)
    if expr is None:
        return {}
    if hasattr(expr, "to_dict"):
        return expr.to_dict()
    if isinstance(expr, Mapping):
        return expr
    return {
        "include": list(getattr(expr, "include", []) or []),
        "exclude": list(getattr(expr, "exclude", []) or []),
    }


def binding_uses_group(binding: Any, group_id: str) -> bool:
    """True when include or exclude lists reference ``group_id``."""
    gid = str(group_id or "").strip()
    if not gid:
        return False
    expr = _binding_expression(binding)
    include = [str(x) for x in (expr.get("include") or []) if x]
    exclude = [str(x) for x in (expr.get("exclude") or []) if x]
    return gid in include or gid in exclude


def bindings_using_group(
    group_id: str,
    bindings: Iterable[Any],
) -> list[dict[str, str]]:
    """Compact refs for every binding that includes/excludes ``group_id``.

    Each item: ``id``, ``label`` (friendly when available), optional ``dashboard``.
    """
    gid = str(group_id or "").strip()
    if not gid:
        return []
    out: list[dict[str, str]] = []
    for raw in bindings or []:
        if not binding_uses_group(raw, gid):
            continue
        if isinstance(raw, Mapping):
            bid = str(raw.get("id") or "").strip()
            label = str(raw.get("label") or "").strip()
            breadcrumb = str(raw.get("breadcrumb") or "").strip()
            dashboard = str(raw.get("dashboard_url_path") or "").strip()
        else:
            bid = str(getattr(raw, "id", "") or "").strip()
            label = str(getattr(raw, "label", "") or "").strip()
            breadcrumb = str(getattr(raw, "breadcrumb", "") or "").strip()
            dashboard = str(getattr(raw, "dashboard_url_path", "") or "").strip()
        display = label or breadcrumb or dashboard or bid or "Untitled"
        ref: dict[str, str] = {"id": bid or display, "label": display}
        if dashboard:
            ref["dashboard"] = dashboard
        out.append(ref)
    return out


def access_to_role_block_message(
    binding_refs: Sequence[Mapping[str, Any]],
    *,
    max_list: int = 5,
) -> str:
    """Concise non-technical block when Access→Role while still bound."""
    refs = list(binding_refs or [])
    count = len(refs)
    if count <= 0:
        return "Remove this group from Manage visibility first, then try again."
    labels = [str(r.get("label") or r.get("id") or "Untitled").strip() for r in refs]
    labels = [x for x in labels if x]
    if count == 1:
        return (
            f"Remove this group from Manage visibility first: {labels[0]}."
        )
    if count <= max_list:
        listed = ", ".join(labels)
        return (
            f"Remove this group from Manage visibility first "
            f"({count} places): {listed}."
        )
    return (
        f"Remove this group from Manage visibility first ({count} places). "
        "Clear those visibility settings, then try again."
    )


def role_parents_nesting_group(
    group_id: str,
    groups: Mapping[str, Any],
) -> list[str]:
    """Return Role (or role-like) parent ids that nest ``group_id``.

    Roles are flat (users only). Nesting under a Role is invalid and must be
    cleared when converting the nested group to Access.
    """
    gid = str(group_id or "").strip()
    if not gid:
        return []
    parents: list[str] = []
    for parent_id, raw in (groups or {}).items():
        if str(parent_id) == gid:
            continue
        if isinstance(raw, Mapping):
            kind = normalize_kind(raw.get("kind"))
            members = raw.get("members") or []
        else:
            kind = normalize_kind(getattr(raw, "kind", None))
            members = getattr(raw, "members", None) or []
        # Only Role parents are illegal nests; Access parents nesting a Role is fine.
        if kind != GROUP_KIND_ROLE:
            continue
        nested_ids = member_group_ids(members)
        if gid in nested_ids:
            parents.append(str(parent_id))
    return parents


def normalize_user_ids(user_ids: Iterable[str], *, normalize_duplicates: bool = True) -> list[str]:
    """Dedupe and stably sort user ids."""
    cleaned = [str(uid).strip() for uid in user_ids if uid and str(uid).strip()]
    if not normalize_duplicates:
        return cleaned
    return sorted(set(cleaned))


def normalize_members(
    members: Iterable[Any],
    *,
    normalize_duplicates: bool = True,
) -> list[dict[str, str]]:
    """Normalize typed member refs; preserve first-seen order for mixed types."""
    out: list[dict[str, str]] = []
    seen_user: set[str] = set()
    seen_group: set[str] = set()
    for raw in members or []:
        parsed = coerce_member(raw)
        if parsed is None:
            continue
        mtype = parsed["type"]
        mid = parsed["id"]
        if mtype == MEMBER_TYPE_USER:
            if normalize_duplicates and mid in seen_user:
                continue
            seen_user.add(mid)
        else:
            if normalize_duplicates and mid in seen_group:
                continue
            seen_group.add(mid)
        out.append({"type": mtype, "id": mid})
    return out


def coerce_member(raw: Any) -> dict[str, str] | None:
    """Parse a member ref from dict, string (legacy user id), or object."""
    if raw is None:
        return None
    if isinstance(raw, str):
        mid = raw.strip()
        if not mid:
            return None
        return {"type": MEMBER_TYPE_USER, "id": mid}
    if isinstance(raw, Mapping):
        mtype = str(raw.get("type") or MEMBER_TYPE_USER).strip().lower()
        mid = str(raw.get("id") or "").strip()
        if not mid:
            return None
        if mtype not in MEMBER_TYPES:
            # Unknown type → treat as user id only if it looks like a bare id legacy row
            if "user_id" in raw and raw.get("user_id"):
                return {"type": MEMBER_TYPE_USER, "id": str(raw["user_id"]).strip()}
            return None
        return {"type": mtype, "id": mid}
    # dataclasses / objects with type+id
    mtype = str(getattr(raw, "type", MEMBER_TYPE_USER) or MEMBER_TYPE_USER).strip().lower()
    mid = str(getattr(raw, "id", "") or "").strip()
    if not mid or mtype not in MEMBER_TYPES:
        return None
    return {"type": mtype, "id": mid}


def member_user_ids(members: Iterable[Any]) -> list[str]:
    """Direct user member ids (not nested)."""
    return [
        m["id"]
        for m in normalize_members(members, normalize_duplicates=True)
        if m["type"] == MEMBER_TYPE_USER
    ]


def member_group_ids(members: Iterable[Any]) -> list[str]:
    """Direct nested group member ids."""
    return [
        m["id"]
        for m in normalize_members(members, normalize_duplicates=True)
        if m["type"] == MEMBER_TYPE_GROUP
    ]


def members_from_legacy(
    *,
    member_user_ids_list: Iterable[str] | None = None,
    member_group_ids_list: Iterable[str] | None = None,
    members: Iterable[Any] | None = None,
) -> list[dict[str, str]]:
    """Build typed members from new and/or legacy fields (members wins when present)."""
    if members is not None:
        return normalize_members(members)
    refs: list[dict[str, str]] = []
    for uid in member_user_ids_list or []:
        if uid and str(uid).strip():
            refs.append({"type": MEMBER_TYPE_USER, "id": str(uid).strip()})
    for gid in member_group_ids_list or []:
        if gid and str(gid).strip():
            refs.append({"type": MEMBER_TYPE_GROUP, "id": str(gid).strip()})
    return normalize_members(refs)


def flatten_group_users(
    group_id: str,
    members_tree: Mapping[str, Sequence[Any]],
    *,
    _stack: frozenset[str] | None = None,
) -> list[str]:
    """
    Resolve effective HA user ids for a group, expanding nested group members.

    Cycle policy: if a nested group is already on the resolution stack, skip that
    edge (do not expand again). Missing/unknown groups contribute no users.
    Empty result remains fail-closed for visibility sync.
    """
    gid = str(group_id or "").strip()
    if not gid:
        return []
    stack = _stack or frozenset()
    if gid in stack:
        # Cyclic edge — skip safely (fail closed for this branch).
        return []

    next_stack = stack | {gid}
    collected: set[str] = set()
    for raw in members_tree.get(gid, []) or []:
        parsed = coerce_member(raw)
        if parsed is None:
            continue
        if parsed["type"] == MEMBER_TYPE_USER:
            collected.add(parsed["id"])
            continue
        nested_id = parsed["id"]
        if nested_id in next_stack:
            # Skip cyclic membership edge.
            continue
        collected |= set(
            flatten_group_users(
                nested_id,
                members_tree,
                _stack=next_stack,
            )
        )

    return normalize_user_ids(collected)


def flatten_all_groups(
    members_tree: Mapping[str, Sequence[Any]],
) -> dict[str, list[str]]:
    """Map each group id → effective flattened user ids (cycle-safe)."""
    return {gid: flatten_group_users(gid, members_tree) for gid in members_tree}


def normalize_include_mode(value: str | None) -> str:
    """Return a valid include mode; missing/unknown → ``any`` (OR / union)."""
    mode = str(value or INCLUDE_MODE_ANY).strip().lower()
    if mode not in INCLUDE_MODES:
        return INCLUDE_MODE_ANY
    return mode


def effective_users(
    include_group_ids: Iterable[str],
    exclude_group_ids: Iterable[str],
    members_by_group: Mapping[str, Iterable[str]],
    *,
    include_mode: str | None = INCLUDE_MODE_ANY,
    normalize_duplicates: bool = True,
) -> list[str]:
    """Compute include − ∪(exclude). Empty include → fail-closed empty set.

    Include combine mode:
    - ``any`` (default): ∪(include) — user in any selected include group
    - ``all``: ∩(include) — user must be in every selected include group

    ``members_by_group`` must already be flattened to user ids per group
    (see ``flatten_all_groups`` / ``GroupsStore.members_by_group``).
    """
    include = [str(g) for g in include_group_ids if g]
    exclude = [str(g) for g in exclude_group_ids if g]
    mode = normalize_include_mode(include_mode)

    if not include:
        return []

    if mode == INCLUDE_MODE_ALL:
        result: set[str] | None = None
        for gid in include:
            members = set(
                normalize_user_ids(members_by_group.get(gid, []), normalize_duplicates=True)
            )
            result = members if result is None else (result & members)
        result = result or set()
    else:
        result = set()
        for gid in include:
            result |= set(
                normalize_user_ids(members_by_group.get(gid, []), normalize_duplicates=True)
            )

    excluded: set[str] = set()
    for gid in exclude:
        excluded |= set(normalize_user_ids(members_by_group.get(gid, []), normalize_duplicates=True))

    result -= excluded
    return normalize_user_ids(result, normalize_duplicates=normalize_duplicates)


def is_member(user_id: str, group_members: Iterable[str]) -> bool:
    """Return True if user_id is in the (already flattened) member list."""
    if not user_id:
        return False
    needle = str(user_id).strip()
    return any(str(uid).strip() == needle for uid in group_members if uid)


def overlapping_direct_user_ids(
    parent_members: Iterable[Any],
    nested_group_id: str,
    members_tree: Mapping[str, Sequence[Any]],
) -> list[str]:
    """Direct parent user ids that also appear in a nested group's flatten."""
    direct = set(member_user_ids(parent_members))
    nested = set(flatten_group_users(nested_group_id, members_tree))
    return normalize_user_ids(direct & nested)

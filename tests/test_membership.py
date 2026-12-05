"""Unit tests for OR/AND include + NOT exclude membership math + nested group flatten."""

from __future__ import annotations

import pytest

from vizgroups.membership import (
    GROUP_KIND_PERMISSION,
    GROUP_KIND_ROLE,
    INCLUDE_MODE_ALL,
    INCLUDE_MODE_ANY,
    access_to_role_block_message,
    binding_uses_group,
    bindings_using_group,
    overlapping_direct_user_ids,
    effective_users,
    filter_members_for_kind,
    flatten_all_groups,
    flatten_group_users,
    group_id_candidates_from_sensor_ref,
    is_member,
    member_kind_violations,
    members_from_legacy,
    normalize_include_mode,
    normalize_kind,
    normalize_members,
    normalize_user_ids,
    role_parents_nesting_group,
    sanitize_object_id_part,
    sensor_entity_id,
    sensor_object_id,
)
from vizgroups.models import Group, GroupExpression, MemberRef, new_binding, new_group
from vizgroups.store import GroupsStore


def test_normalize_dedupes_and_sorts() -> None:
    assert normalize_user_ids(["b", "a", "b", "", "a"]) == ["a", "b"]


def test_normalize_include_mode_defaults_to_any() -> None:
    assert normalize_include_mode(None) == INCLUDE_MODE_ANY
    assert normalize_include_mode("") == INCLUDE_MODE_ANY
    assert normalize_include_mode("weird") == INCLUDE_MODE_ANY
    assert normalize_include_mode("ALL") == INCLUDE_MODE_ALL
    assert normalize_include_mode("any") == INCLUDE_MODE_ANY


def test_empty_include_fail_closed() -> None:
    members = {"teachers": ["u1", "u2"], "admins": ["u1"]}
    assert effective_users([], [], members) == []
    assert effective_users([], ["admins"], members) == []
    assert effective_users([], [], members, include_mode=INCLUDE_MODE_ALL) == []


def test_single_include() -> None:
    members = {"teachers": ["u2", "u1", "u2"]}
    assert effective_users(["teachers"], [], members) == ["u1", "u2"]
    assert effective_users(
        ["teachers"], [], members, include_mode=INCLUDE_MODE_ALL
    ) == ["u1", "u2"]


def test_or_union_default() -> None:
    members = {
        "teachers": ["u1", "u2", "u3"],
        "staff": ["u2", "u3", "u4"],
    }
    assert effective_users(["teachers", "staff"], [], members) == [
        "u1",
        "u2",
        "u3",
        "u4",
    ]
    assert effective_users(
        ["teachers", "staff"], [], members, include_mode=INCLUDE_MODE_ANY
    ) == ["u1", "u2", "u3", "u4"]


def test_and_intersection_opt_in() -> None:
    members = {
        "teachers": ["u1", "u2", "u3"],
        "staff": ["u2", "u3", "u4"],
    }
    assert effective_users(
        ["teachers", "staff"], [], members, include_mode=INCLUDE_MODE_ALL
    ) == ["u2", "u3"]


def test_not_exclude() -> None:
    members = {
        "teachers": ["u1", "u2", "u3"],
        "contractors": ["u2"],
    }
    assert effective_users(["teachers"], ["contractors"], members) == ["u1", "u3"]


def test_or_plus_not() -> None:
    members = {
        "teachers": ["u1", "u2", "u3", "u4"],
        "building": ["u2", "u3", "u4", "u5"],
        "contractors": ["u3"],
        "temps": ["u4"],
    }
    assert effective_users(
        ["teachers", "building"], ["contractors", "temps"], members
    ) == ["u1", "u2", "u5"]


def test_and_plus_not() -> None:
    members = {
        "teachers": ["u1", "u2", "u3", "u4"],
        "building": ["u2", "u3", "u4", "u5"],
        "contractors": ["u3"],
        "temps": ["u4"],
    }
    assert effective_users(
        ["teachers", "building"],
        ["contractors", "temps"],
        members,
        include_mode=INCLUDE_MODE_ALL,
    ) == ["u2"]


def test_unknown_include_group_or_skips_empty() -> None:
    members = {"teachers": ["u1"]}
    assert effective_users(["missing"], [], members) == []
    # Missing group contributes nothing to the union; known group still applies.
    assert effective_users(["teachers", "missing"], [], members) == ["u1"]


def test_unknown_include_group_and_is_empty_intersection() -> None:
    members = {"teachers": ["u1"]}
    assert effective_users(
        ["missing"], [], members, include_mode=INCLUDE_MODE_ALL
    ) == []
    assert effective_users(
        ["teachers", "missing"], [], members, include_mode=INCLUDE_MODE_ALL
    ) == []


def test_exclude_unknown_group_noop() -> None:
    members = {"teachers": ["u1", "u2"]}
    assert effective_users(["teachers"], ["nope"], members) == ["u1", "u2"]


def test_is_member() -> None:
    assert is_member("u1", ["u1", "u2"]) is True
    assert is_member("u9", ["u1", "u2"]) is False
    assert is_member("", ["u1"]) is False


def test_all_excluded_fail_closed() -> None:
    members = {"teachers": ["u1", "u2"], "gone": ["u1", "u2"]}
    assert effective_users(["teachers"], ["gone"], members) == []


def test_group_expression_defaults_include_mode_any() -> None:
    legacy = GroupExpression.from_dict({"include": ["a"], "exclude": []})
    assert legacy.include_mode == INCLUDE_MODE_ANY
    assert legacy.to_dict()["include_mode"] == INCLUDE_MODE_ANY

    and_expr = GroupExpression.from_dict(
        {"include": ["a", "b"], "exclude": [], "include_mode": "all"}
    )
    assert and_expr.include_mode == INCLUDE_MODE_ALL
    assert and_expr.to_dict()["include_mode"] == INCLUDE_MODE_ALL

    weird = GroupExpression.from_dict({"include": ["a"], "include_mode": "nope"})
    assert weird.include_mode == INCLUDE_MODE_ANY


def test_normalize_members_typed() -> None:
    assert normalize_members(
        [
            {"type": "user", "id": "u2"},
            {"type": "group", "id": "staff"},
            {"type": "user", "id": "u2"},
            "u1",
            {"type": "group", "id": "staff"},
        ]
    ) == [
        {"type": "user", "id": "u2"},
        {"type": "group", "id": "staff"},
        {"type": "user", "id": "u1"},
    ]


def test_members_from_legacy_prefers_typed() -> None:
    assert members_from_legacy(
        members=[{"type": "group", "id": "a"}],
        member_user_ids_list=["u1"],
        member_group_ids_list=["b"],
    ) == [{"type": "group", "id": "a"}]
    assert members_from_legacy(
        member_user_ids_list=["u1"],
        member_group_ids_list=["staff"],
    ) == [
        {"type": "user", "id": "u1"},
        {"type": "group", "id": "staff"},
    ]


def test_group_model_roundtrip_legacy_and_nested() -> None:
    legacy = Group.from_dict(
        {"id": "teachers", "name": "Teachers", "member_user_ids": ["u1", "u2"]}
    )
    assert [m.to_dict() for m in legacy.members] == [
        {"type": "user", "id": "u1"},
        {"type": "user", "id": "u2"},
    ]
    nested = Group.from_dict(
        {
            "id": "all-staff",
            "name": "All staff",
            "members": [
                {"type": "user", "id": "u9"},
                {"type": "group", "id": "teachers"},
            ],
        }
    )
    payload = nested.to_dict()
    assert payload["member_user_ids"] == ["u9"]
    assert payload["member_group_ids"] == ["teachers"]
    assert Group.from_dict(payload).member_group_ids == ["teachers"]


def test_flatten_nested_groups() -> None:
    tree = {
        "teachers": [
            {"type": "user", "id": "u1"},
            {"type": "user", "id": "u2"},
        ],
        "staff": [
            {"type": "user", "id": "u3"},
            {"type": "group", "id": "teachers"},
        ],
        "campus": [
            {"type": "group", "id": "staff"},
            {"type": "user", "id": "u4"},
        ],
    }
    assert flatten_group_users("campus", tree) == ["u1", "u2", "u3", "u4"]
    assert flatten_all_groups(tree)["staff"] == ["u1", "u2", "u3"]


def test_flatten_missing_nested_group_fail_closed_branch() -> None:
    tree = {
        "campus": [
            {"type": "user", "id": "u1"},
            {"type": "group", "id": "missing"},
        ]
    }
    assert flatten_group_users("campus", tree) == ["u1"]


def test_flatten_cycle_skips_cyclic_edge() -> None:
    """A ↔ B cycle: each still contributes its own users; skip the loop edge."""
    tree = {
        "a": [
            {"type": "user", "id": "ua"},
            {"type": "group", "id": "b"},
        ],
        "b": [
            {"type": "user", "id": "ub"},
            {"type": "group", "id": "a"},
        ],
    }
    assert flatten_group_users("a", tree) == ["ua", "ub"]
    assert flatten_group_users("b", tree) == ["ua", "ub"]


def test_flatten_self_cycle() -> None:
    tree = {
        "loop": [
            {"type": "user", "id": "u1"},
            {"type": "group", "id": "loop"},
        ]
    }
    assert flatten_group_users("loop", tree) == ["u1"]


def test_flatten_triangle_cycle() -> None:
    tree = {
        "a": [{"type": "group", "id": "b"}, {"type": "user", "id": "ua"}],
        "b": [{"type": "group", "id": "c"}, {"type": "user", "id": "ub"}],
        "c": [{"type": "group", "id": "a"}, {"type": "user", "id": "uc"}],
    }
    assert flatten_group_users("a", tree) == ["ua", "ub", "uc"]


def test_effective_users_with_flattened_nested() -> None:
    tree = {
        "teachers": [{"type": "user", "id": "u1"}, {"type": "user", "id": "u2"}],
        "leaders": [{"type": "group", "id": "teachers"}, {"type": "user", "id": "u3"}],
        "blocked": [{"type": "user", "id": "u2"}],
    }
    flat = flatten_all_groups(tree)
    assert effective_users(["leaders"], ["blocked"], flat) == ["u1", "u3"]


def test_phl_aotw_multi_include_is_union() -> None:
    """Regression: Artist of the Week three-group include must OR, not AND."""
    members = {
        "aotw-manage-artists": ["tracy", "vtiya", "jchampagne"],
        "aotw-local-admins": ["jchampagne"],
        "aotw-social-media-managers": ["tracy", "vtiya", "jchampagne"],
    }
    assert effective_users(
        [
            "aotw-manage-artists",
            "aotw-local-admins",
            "aotw-social-media-managers",
        ],
        [],
        members,
    ) == ["jchampagne", "tracy", "vtiya"]
    # Opt-in AND still intersects to the admin-only user.
    assert effective_users(
        [
            "aotw-manage-artists",
            "aotw-local-admins",
            "aotw-social-media-managers",
        ],
        [],
        members,
        include_mode=INCLUDE_MODE_ALL,
    ) == ["jchampagne"]


def test_member_user_ids_setter_preserves_nested() -> None:
    group = Group(
        id="x",
        name="X",
        members=[MemberRef.user("u1"), MemberRef.group("staff")],
    )
    group.member_user_ids = ["u2", "u3"]
    assert group.member_user_ids == ["u2", "u3"]
    assert group.member_group_ids == ["staff"]


def test_overlapping_direct_user_ids_with_nested_flatten() -> None:
    tree = {
        "building": [
            {"type": "user", "id": "u1"},
            {"type": "user", "id": "u2"},
        ],
        "leaders": [
            {"type": "user", "id": "u1"},
            {"type": "user", "id": "u9"},
            {"type": "group", "id": "building"},
        ],
    }
    parent_members = [
        {"type": "user", "id": "u1"},
        {"type": "user", "id": "u9"},
    ]
    assert overlapping_direct_user_ids(parent_members, "building", tree) == ["u1"]
    assert overlapping_direct_user_ids(parent_members, "missing", tree) == []


def test_normalize_kind_no_silent_default() -> None:
    assert normalize_kind(None) is None
    assert normalize_kind("") is None
    assert normalize_kind("weird") is None
    assert normalize_kind("role") == GROUP_KIND_ROLE
    assert normalize_kind("permission") == GROUP_KIND_PERMISSION
    assert normalize_kind("access") == GROUP_KIND_PERMISSION
    assert normalize_kind("ACCESS_GROUP") == GROUP_KIND_PERMISSION


def test_legacy_group_stays_untyped() -> None:
    legacy = Group.from_dict(
        {"id": "teachers", "name": "Teachers", "member_user_ids": ["u1"]}
    )
    assert legacy.kind is None
    assert "kind" not in legacy.to_dict()


def test_group_kind_roundtrip() -> None:
    role = Group.from_dict(
        {
            "id": "teachers",
            "name": "Teachers",
            "kind": "role",
            "members": [{"type": "user", "id": "u1"}],
        }
    )
    assert role.kind == GROUP_KIND_ROLE
    assert role.to_dict()["kind"] == GROUP_KIND_ROLE

    access = new_group(
        name="AOTW editors",
        kind="permission",
        members=[{"type": "group", "id": "teachers"}],
    )
    assert access.kind == GROUP_KIND_PERMISSION
    assert access.icon == "mdi:shield-key"
    assert access.member_group_ids == ["teachers"]


def test_role_filters_nested_groups() -> None:
    mixed = [
        {"type": "user", "id": "u1"},
        {"type": "group", "id": "staff"},
    ]
    assert filter_members_for_kind(mixed, GROUP_KIND_ROLE) == [
        {"type": "user", "id": "u1"}
    ]
    assert member_kind_violations(mixed, GROUP_KIND_ROLE) == ["role_nested_groups"]
    # Access / untyped keep nests; users on Access are soft-allowed (no violation).
    assert filter_members_for_kind(mixed, GROUP_KIND_PERMISSION) == mixed
    assert member_kind_violations(mixed, GROUP_KIND_PERMISSION) == []
    assert filter_members_for_kind(mixed, None) == mixed


def test_new_group_role_drops_nested_members() -> None:
    group = new_group(
        name="Teachers",
        kind="role",
        members=[
            {"type": "user", "id": "u1"},
            {"type": "group", "id": "staff"},
        ],
    )
    assert [m.to_dict() for m in group.members] == [{"type": "user", "id": "u1"}]


def test_sensor_entity_id_includes_kind() -> None:
    assert sensor_entity_id("teachers", GROUP_KIND_ROLE) == (
        "sensor.vizgroups_role_teachers"
    )
    assert sensor_entity_id("aotw", GROUP_KIND_PERMISSION) == (
        "sensor.vizgroups_access_aotw"
    )
    # Untyped / legacy keeps prior pattern until classified.
    assert sensor_entity_id("teachers", None) == "sensor.vizgroups_teachers"


def test_sanitize_object_id_part_replaces_hyphens() -> None:
    assert sanitize_object_id_part("aotw-global-admins") == "aotw_global_admins"
    assert sanitize_object_id_part("Teachers") == "teachers"
    assert sanitize_object_id_part("already_ok") == "already_ok"


def test_sensor_entity_id_sanitizes_hyphenated_group_ids() -> None:
    """HA rejects hyphens in object_id; storage group id may still use them."""
    gid = "aotw-global-admins"
    assert sensor_object_id(gid, None) == "vizgroups_aotw_global_admins"
    assert sensor_entity_id(gid, None) == "sensor.vizgroups_aotw_global_admins"
    assert sensor_entity_id(gid, GROUP_KIND_ROLE) == (
        "sensor.vizgroups_role_aotw_global_admins"
    )
    assert sensor_entity_id(gid, GROUP_KIND_PERMISSION) == (
        "sensor.vizgroups_access_aotw_global_admins"
    )
    # Reclassify only changes kind infix; sanitized id stays stable.
    assert "aotw-global-admins" not in sensor_entity_id(gid, GROUP_KIND_ROLE)


def test_hyphenated_group_storage_id_unchanged() -> None:
    group = new_group(
        name="AOTW Global Admins",
        group_id="aotw-global-admins",
        kind="role",
        members=[{"type": "user", "id": "u1"}],
    )
    assert group.id == "aotw-global-admins"
    assert group.to_dict()["id"] == "aotw-global-admins"
    assert sensor_entity_id(group.id, group.kind) == (
        "sensor.vizgroups_role_aotw_global_admins"
    )


def test_group_id_candidates_from_typed_sensor() -> None:
    assert group_id_candidates_from_sensor_ref(
        "sensor.vizgroups_role_teachers"
    ) == ["role_teachers", "role-teachers", "teachers"]
    assert group_id_candidates_from_sensor_ref(
        "sensor.vizgroups_access_aotw"
    ) == ["access_aotw", "access-aotw", "aotw"]
    assert group_id_candidates_from_sensor_ref("sensor.vizgroups_teachers") == [
        "teachers"
    ]


def test_group_id_candidates_resolve_hyphenated_storage_ids() -> None:
    candidates = group_id_candidates_from_sensor_ref(
        "sensor.vizgroups_role_aotw_global_admins"
    )
    assert "aotw-global-admins" in candidates
    assert "aotw_global_admins" in candidates
    legacy = group_id_candidates_from_sensor_ref(
        "sensor.vizgroups_aotw_global_admins"
    )
    assert "aotw-global-admins" in legacy


def test_role_member_user_ids_setter_drops_nests() -> None:
    group = Group(
        id="teachers",
        name="Teachers",
        kind=GROUP_KIND_ROLE,
        members=[MemberRef.user("u1"), MemberRef.group("staff")],
    )
    group.member_user_ids = ["u2"]
    assert group.member_user_ids == ["u2"]
    assert group.member_group_ids == []


def test_or_and_empty_still_hold_with_kinds() -> None:
    """OR/AND/empty fail-closed unchanged when groups are typed."""
    tree = {
        "teachers": [{"type": "user", "id": "u1"}, {"type": "user", "id": "u2"}],
        "aotw": [{"type": "group", "id": "teachers"}, {"type": "user", "id": "u3"}],
        "blocked": [{"type": "user", "id": "u2"}],
    }
    flat = flatten_all_groups(tree)
    assert effective_users(["aotw"], [], flat) == ["u1", "u2", "u3"]
    assert effective_users(["aotw", "teachers"], [], flat, include_mode=INCLUDE_MODE_ALL) == [
        "u1",
        "u2",
    ]
    assert effective_users(["aotw"], ["blocked"], flat) == ["u1", "u3"]
    assert effective_users([], [], flat) == []


def test_bindings_using_group_include_and_exclude() -> None:
    bindings = [
        {
            "id": "b1",
            "label": "Apartment of the Week",
            "dashboard_url_path": "lovelace",
            "expression": {"include": ["aotw"], "exclude": []},
        },
        {
            "id": "b2",
            "label": "Open Doors",
            "expression": {"include": ["staff"], "exclude": ["aotw"]},
        },
        {
            "id": "b3",
            "label": "Other",
            "expression": {"include": ["staff"], "exclude": []},
        },
    ]
    assert binding_uses_group(bindings[0], "aotw") is True
    assert binding_uses_group(bindings[2], "aotw") is False
    refs = bindings_using_group("aotw", bindings)
    assert [r["id"] for r in refs] == ["b1", "b2"]
    assert refs[0]["label"] == "Apartment of the Week"


def test_access_to_role_block_message_lists_or_counts() -> None:
    one = [{"id": "b1", "label": "AOTW"}]
    assert access_to_role_block_message(one) == (
        "Remove this group from Manage visibility first: AOTW."
    )
    three = [
        {"id": "b1", "label": "A"},
        {"id": "b2", "label": "B"},
        {"id": "b3", "label": "C"},
    ]
    assert access_to_role_block_message(three) == (
        "Remove this group from Manage visibility first (3 places): A, B, C."
    )
    many = [{"id": f"b{i}", "label": f"L{i}"} for i in range(6)]
    msg = access_to_role_block_message(many)
    assert "6 places" in msg
    assert "L0" not in msg


def test_role_parents_nesting_group_only_roles() -> None:
    groups = {
        "teachers": {
            "kind": "role",
            "members": [{"type": "group", "id": "aotw"}],
        },
        "access-shell": {
            "kind": "permission",
            "members": [{"type": "group", "id": "aotw"}],
        },
        "aotw": {"kind": "role", "members": [{"type": "user", "id": "u1"}]},
    }
    assert role_parents_nesting_group("aotw", groups) == ["teachers"]


def test_store_change_kind_blocks_access_to_role_when_bound() -> None:
    store = GroupsStore(hass=object())  # type: ignore[arg-type]
    access = new_group(
        name="AOTW editors",
        group_id="aotw",
        kind=GROUP_KIND_PERMISSION,
        members=[{"type": "group", "id": "teachers"}],
    )
    store.groups[access.id] = access
    store.bindings["b1"] = new_binding(
        expression=GroupExpression(include=["aotw"], exclude=[]),
        dashboard_url_path="lovelace",
        locator={"kind": "card", "view_index": 0, "card_index": 0},
        label="Apartment of the Week",
        binding_id="b1",
    )
    with pytest.raises(ValueError, match="Manage visibility"):
        store.change_kind(access, GROUP_KIND_ROLE)
    assert access.kind == GROUP_KIND_PERMISSION
    assert access.member_group_ids == ["teachers"]


def test_store_change_kind_role_to_access_clears_role_parents() -> None:
    store = GroupsStore(hass=object())  # type: ignore[arg-type]
    teachers = new_group(
        name="Teachers",
        group_id="teachers",
        kind=GROUP_KIND_ROLE,
        members=[{"type": "user", "id": "u1"}],
    )
    # Illegal Role→Role nest (legacy / bypass); must clear on Role→Access.
    teachers.members = [MemberRef.user("u1"), MemberRef.group("staff")]
    staff = new_group(
        name="Staff",
        group_id="staff",
        kind=GROUP_KIND_ROLE,
        members=[{"type": "user", "id": "u2"}],
    )
    store.groups[teachers.id] = teachers
    store.groups[staff.id] = staff

    store.change_kind(staff, GROUP_KIND_PERMISSION)
    assert staff.kind == GROUP_KIND_PERMISSION
    assert teachers.member_group_ids == []
    assert teachers.member_user_ids == ["u1"]


def test_store_change_kind_access_to_role_ok_when_unbound() -> None:
    store = GroupsStore(hass=object())  # type: ignore[arg-type]
    access = new_group(
        name="AOTW editors",
        group_id="aotw",
        kind=GROUP_KIND_PERMISSION,
        members=[
            {"type": "user", "id": "u1"},
            {"type": "group", "id": "teachers"},
        ],
    )
    store.groups[access.id] = access
    store.change_kind(access, GROUP_KIND_ROLE)
    assert access.kind == GROUP_KIND_ROLE
    assert access.member_user_ids == ["u1"]
    assert access.member_group_ids == []

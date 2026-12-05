"""Unit tests for optional cross-site Role sync (pure logic)."""

from __future__ import annotations

from vizgroups.site_sync import (
    MATCH_MANUAL,
    MATCH_OIDC_SUB,
    accept_proposal,
    apply_hub_document,
    build_hub_export_document,
    compute_role_apply_plan,
    empty_site_sync_state,
    extract_user_identity,
    hub_nudge_message,
    identities_from_credentials,
    is_hub,
    manual_match,
    mark_local_only_after_edit,
    normalize_site_sync_state,
    parse_drive_import,
    propose_auto_matches,
    sanitize_site_sync_for_panel,
    serialize_drive_export,
    unmatch_site,
)


def test_default_site_sync_is_disabled() -> None:
    state = empty_site_sync_state()
    assert state["enabled"] is False
    assert state["auto_provision"] is False
    assert state["transport"] == "tailscale"
    assert state["peers"] == []
    assert state["person_links"] == []


def test_normalize_accepts_partial_payload() -> None:
    state = normalize_site_sync_state(
        {
            "enabled": True,
            "local_site_id": "site-a",
            "hub_site_id": "site-b",
            "peers": [
                {
                    "site_id": "site-b",
                    "label": "Site B",
                    "base_url": "http://site-b.example.com:8123",
                    "token": "secret-token",
                }
            ],
        }
    )
    assert state["enabled"] is True
    assert state["local_site_id"] == "site-a"
    assert state["peers"][0]["has_token"] is True
    panel = sanitize_site_sync_for_panel(state)
    assert "token" not in panel["peers"][0]
    assert panel["peers"][0]["has_token"] is True


def test_is_hub() -> None:
    assert is_hub({"local_site_id": "site-b", "hub_site_id": "site-b"})
    assert not is_hub({"local_site_id": "site-a", "hub_site_id": "site-b"})
    assert not is_hub({"local_site_id": "", "hub_site_id": "site-b"})


def test_identities_from_oidc_credentials() -> None:
    row = identities_from_credentials(
        user_id="u-local",
        name="Alex Teacher",
        credentials=[
            {
                "auth_provider_type": "auth_oidc",
                "data": {"sub": "hashed-sub-alex"},
            }
        ],
    )
    assert row["oidc_sub"] == "hashed-sub-alex"
    assert row["id"] == "u-local"


def test_identities_from_homeassistant_username() -> None:
    row = identities_from_credentials(
        user_id="u2",
        name="Local Alex",
        credentials=[
            {
                "auth_provider_type": "homeassistant",
                "data": {"username": "alex"},
            }
        ],
    )
    assert row["username"] == "alex"
    assert row["oidc_sub"] == ""


def test_propose_auto_match_prefers_unique_oidc_sub() -> None:
    local = [
        extract_user_identity(
            {"id": "la", "name": "Alex", "oidc_sub": "sub-alex", "username": "alex"}
        ),
        extract_user_identity(
            {"id": "lb", "name": "Blake", "oidc_sub": "sub-blake"}
        ),
    ]
    remote = [
        extract_user_identity(
            {"id": "ra", "name": "Alex Remote", "oidc_sub": "sub-alex"}
        ),
        extract_user_identity(
            {"id": "rb", "name": "Blake Remote", "oidc_sub": "sub-blake"}
        ),
    ]
    result = propose_auto_matches(
        local,
        remote,
        local_site_id="site-a",
        remote_site_id="site-b",
    )
    assert len(result["proposals"]) == 2
    keys = {p["match_key"] for p in result["proposals"]}
    assert keys == {MATCH_OIDC_SUB}
    assert result["suggestions"] == []


def test_propose_never_auto_links_display_name() -> None:
    local = [extract_user_identity({"id": "l1", "name": "Jeff"})]
    remote = [extract_user_identity({"id": "r1", "name": "Jeff"})]
    result = propose_auto_matches(
        local, remote, local_site_id="site-a", remote_site_id="site-b"
    )
    assert result["proposals"] == []
    assert len(result["suggestions"]) == 1
    assert result["suggestions"][0]["match_key"] == "fuzzy_display_name"


def test_propose_username_when_unique() -> None:
    local = [
        extract_user_identity({"id": "l1", "name": "A", "username": "alex"})
    ]
    remote = [
        extract_user_identity({"id": "r1", "name": "A", "username": "Alex"})
    ]
    result = propose_auto_matches(
        local, remote, local_site_id="site-a", remote_site_id="site-b"
    )
    assert len(result["proposals"]) == 1
    assert result["proposals"][0]["match_key"] == "exact_username"


def test_manual_match_and_unmatch() -> None:
    links = manual_match(
        [],
        local_site_id="site-a",
        local_user_id="la",
        remote_site_id="site-b",
        remote_user_id="rb",
        label="Alex",
    )
    assert len(links) == 1
    assert links[0]["sites"]["site-a"]["match"] == MATCH_MANUAL
    assert links[0]["sites"]["site-b"]["user_id"] == "rb"
    pid = links[0]["person_link_id"]

    # Unmatch one site → dissolve when empty.
    after = unmatch_site(links, person_link_id=pid, site_id="site-b")
    assert len(after) == 1
    assert "site-b" not in after[0]["sites"]
    dissolved = unmatch_site(after, person_link_id=pid, site_id="site-a")
    assert dissolved == []

    # Dissolve whole link.
    links2 = manual_match(
        [],
        local_site_id="site-a",
        local_user_id="la",
        remote_site_id="site-b",
        remote_user_id="rb",
    )
    assert unmatch_site(links2, person_link_id=links2[0]["person_link_id"]) == []


def test_accept_proposal_extends_existing_link() -> None:
    links = manual_match(
        [],
        local_site_id="site-a",
        local_user_id="la",
        remote_site_id="site-b",
        remote_user_id="rb",
        label="Alex",
    )
    extended = accept_proposal(
        links,
        {
            "local_site_id": "site-a",
            "local_user_id": "la",
            "remote_site_id": "site-c",
            "remote_user_id": "rc",
            "match": "oidc_sub:sub-alex",
            "label": "Alex",
        },
    )
    assert len(extended) == 1
    assert set(extended[0]["sites"]) == {"site-a", "site-b", "site-c"}


def test_hub_export_uses_person_links_not_raw_only() -> None:
    state = normalize_site_sync_state(
        {
            "enabled": True,
            "local_site_id": "site-b",
            "hub_site_id": "site-b",
            "person_links": [
                {
                    "person_link_id": "plink-alex",
                    "label": "Alex",
                    "sites": {
                        "site-b": {"user_id": "hub-alex", "match": "oidc_sub:x"},
                        "site-a": {"user_id": "sat-alex", "match": "oidc_sub:x"},
                    },
                }
            ],
        }
    )
    roles = [
        {
            "id": "teachers",
            "name": "Teachers",
            "kind": "role",
            "member_user_ids": ["hub-alex", "hub-guest"],
            "icon": "mdi:school",
            "updated": "2026-01-01T00:00:00+00:00",
        },
        {
            "id": "aotw",
            "name": "AOTW editors",
            "kind": "permission",
            "member_user_ids": ["hub-alex"],
        },
    ]
    doc = build_hub_export_document(state=state, role_groups=roles)
    assert doc["kind"] == "vizgroups_role_sync"
    assert len(doc["roles"]) == 1
    role = doc["roles"][0]
    assert role["id"] == "teachers"
    assert role["member_links"] == ["plink-alex"]
    assert role["unmatched_local_users"] == ["hub-guest"]


def test_apply_hub_maps_links_and_keeps_local_only() -> None:
    state = normalize_site_sync_state(
        {
            "enabled": True,
            "local_site_id": "site-a",
            "hub_site_id": "site-b",
            "person_links": [
                {
                    "person_link_id": "plink-alex",
                    "label": "Alex",
                    "sites": {
                        "site-a": {"user_id": "sat-alex", "match": "oidc_sub:x"},
                        "site-b": {"user_id": "hub-alex", "match": "oidc_sub:x"},
                    },
                }
            ],
            "synced_roles": {
                "teachers": {
                    "hub_member_links": [],
                    "local_only_user_ids": ["sat-tablet"],
                    "diverged": True,
                }
            },
        }
    )
    document = {
        "kind": "vizgroups_role_sync",
        "hub_site_id": "site-b",
        "roles": [
            {
                "id": "teachers",
                "name": "Teachers",
                "kind": "role",
                "member_links": ["plink-alex", "plink-missing"],
                "updated": "2026-02-01T00:00:00+00:00",
            }
        ],
        "person_links": state["person_links"],
    }
    result = apply_hub_document(
        state=state,
        document=document,
        local_role_members={"teachers": ["sat-alex", "sat-tablet"]},
    )
    plan = result["plans"][0]
    assert plan["mapped_user_ids"] == ["sat-alex"]
    assert "sat-tablet" in plan["local_only_user_ids"]
    assert "plink-missing" in plan["unmatched_links"]
    assert plan["diverged"] is True
    assert "sat-alex" in plan["member_user_ids"]
    assert "sat-tablet" in plan["member_user_ids"]
    assert result["state"]["synced_roles"]["teachers"]["diverged"] is True


def test_apply_rejects_when_disabled() -> None:
    try:
        apply_hub_document(
            state=empty_site_sync_state(),
            document={"kind": "vizgroups_role_sync", "roles": []},
        )
        assert False, "expected ValueError"
    except ValueError as err:
        assert "disabled" in str(err).lower()


def test_compute_plan_unmatched_without_local_user() -> None:
    plan = compute_role_apply_plan(
        hub_role={"id": "staff", "member_links": ["plink-x"], "name": "Staff"},
        person_links=[
            {
                "person_link_id": "plink-x",
                "sites": {
                    "site-b": {"user_id": "hub-x", "match": "manual"},
                    # site-a missing → unmatched on satellite
                },
            }
        ],
        local_site_id="site-a",
        existing_local_user_ids=[],
    )
    assert plan["mapped_user_ids"] == []
    assert plan["unmatched_links"] == ["plink-x"]
    assert plan["diverged"] is True


def test_mark_local_only_after_satellite_edit() -> None:
    meta = mark_local_only_after_edit(
        synced_meta={
            "hub_member_links": ["plink-alex"],
            "local_only_user_ids": [],
            "diverged": False,
        },
        member_user_ids=["sat-alex", "sat-guest"],
        person_links=[
            {
                "person_link_id": "plink-alex",
                "sites": {"site-a": {"user_id": "sat-alex", "match": "oidc_sub:x"}},
            }
        ],
        local_site_id="site-a",
    )
    assert meta["local_only_user_ids"] == ["sat-guest"]
    assert meta["diverged"] is True


def test_hub_nudge_uses_hub_site_name() -> None:
    msg = hub_nudge_message("site-b")
    assert "site-b" in msg
    assert "everywhere" in msg


def test_drive_roundtrip_helpers() -> None:
    doc = {
        "kind": "vizgroups_role_sync",
        "hub_site_id": "site-b",
        "roles": [{"id": "teachers", "member_links": []}],
    }
    exported = serialize_drive_export(doc)
    assert exported["transport_hint"] == "drive"
    parsed = parse_drive_import(exported)
    assert parsed["roles"][0]["id"] == "teachers"


def test_access_groups_not_in_export() -> None:
    state = normalize_site_sync_state(
        {"enabled": True, "local_site_id": "site-b", "hub_site_id": "site-b"}
    )
    doc = build_hub_export_document(
        state=state,
        role_groups=[
            {"id": "access-1", "name": "Editors", "kind": "permission", "members": []}
        ],
    )
    assert doc["roles"] == []

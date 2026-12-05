"""Cross-site Role membership sync — pure logic (no Home Assistant imports).

Optional / off by default. Syncs Role groups only via person links.
Access/permission groups and dashboard bindings stay site-local.

Public-repo safe: examples use placeholders like site-a / example.com.
"""

from __future__ import annotations

from copy import deepcopy
from typing import Any, Iterable, Mapping
from uuid import uuid4

from .membership import GROUP_KIND_ROLE, MEMBER_TYPE_USER, normalize_kind
from .models import utcnow_iso

SITE_SYNC_SCHEMA_VERSION = 1

TRANSPORT_TAILSCALE = "tailscale"
TRANSPORT_DRIVE = "drive"
TRANSPORTS = (TRANSPORT_TAILSCALE, TRANSPORT_DRIVE)

MATCH_OIDC_SUB = "oidc_sub"
MATCH_USERNAME = "exact_username"
MATCH_EMAIL = "exact_email"
MATCH_MANUAL = "manual"
MATCH_DISPLAY_SUGGEST = "fuzzy_display_name"

AUTO_MATCH_KEYS = (MATCH_OIDC_SUB, MATCH_USERNAME, MATCH_EMAIL)


def new_person_link_id() -> str:
    return f"plink-{uuid4().hex[:12]}"


def empty_site_sync_state() -> dict[str, Any]:
    """Default site-sync payload (feature off)."""
    return {
        "schema_version": SITE_SYNC_SCHEMA_VERSION,
        "enabled": False,
        "local_site_id": "",
        "hub_site_id": "",
        "transport": TRANSPORT_TAILSCALE,
        "auto_provision": False,
        "peers": [],
        "person_links": [],
        "synced_roles": {},
        "drive": {
            "enabled": False,
            # Optional local folder path for export/import scaffolding (no cloud secrets).
            "folder_path": "",
            "last_export": None,
            "last_import": None,
        },
        "last_pull": None,
        "last_error": None,
    }


def normalize_site_sync_state(raw: Any) -> dict[str, Any]:
    """Coerce stored / inbound site_sync JSON into a stable shape."""
    base = empty_site_sync_state()
    if not isinstance(raw, Mapping):
        return base
    data = dict(raw)
    base["schema_version"] = int(data.get("schema_version") or SITE_SYNC_SCHEMA_VERSION)
    base["enabled"] = bool(data.get("enabled", False))
    base["local_site_id"] = str(data.get("local_site_id") or "").strip()
    base["hub_site_id"] = str(data.get("hub_site_id") or "").strip()
    transport = str(data.get("transport") or TRANSPORT_TAILSCALE).strip().lower()
    base["transport"] = transport if transport in TRANSPORTS else TRANSPORT_TAILSCALE
    base["auto_provision"] = bool(data.get("auto_provision", False))
    base["peers"] = [
        _normalize_peer(p) for p in (data.get("peers") or []) if isinstance(p, Mapping)
    ]
    base["person_links"] = [
        _normalize_person_link(p)
        for p in (data.get("person_links") or [])
        if isinstance(p, Mapping)
    ]
    synced: dict[str, Any] = {}
    for gid, meta in (data.get("synced_roles") or {}).items():
        if not gid or not isinstance(meta, Mapping):
            continue
        synced[str(gid)] = _normalize_synced_role(meta)
    base["synced_roles"] = synced
    drive = data.get("drive") if isinstance(data.get("drive"), Mapping) else {}
    base["drive"] = {
        "enabled": bool(drive.get("enabled", False)),
        "folder_path": str(drive.get("folder_path") or "").strip(),
        "last_export": drive.get("last_export"),
        "last_import": drive.get("last_import"),
    }
    base["last_pull"] = data.get("last_pull")
    base["last_error"] = data.get("last_error")
    return base


def _normalize_peer(raw: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "site_id": str(raw.get("site_id") or "").strip(),
        "label": str(raw.get("label") or raw.get("site_id") or "").strip(),
        # Placeholder-friendly peer base URL (e.g. http://site-b.example.com:8123).
        "base_url": str(raw.get("base_url") or "").strip().rstrip("/"),
        # Token lives only in HA .storage for this instance — never commit real tokens.
        "has_token": bool(raw.get("has_token") or raw.get("token") or raw.get("access_token")),
        "token": str(raw.get("token") or raw.get("access_token") or ""),
        "last_sync": raw.get("last_sync"),
        "last_error": raw.get("last_error"),
        "reachable": raw.get("reachable"),
    }


def _normalize_person_link(raw: Mapping[str, Any]) -> dict[str, Any]:
    sites_in = raw.get("sites") if isinstance(raw.get("sites"), Mapping) else {}
    sites: dict[str, dict[str, str]] = {}
    for site_id, entry in sites_in.items():
        sid = str(site_id).strip()
        if not sid or not isinstance(entry, Mapping):
            continue
        user_id = str(entry.get("user_id") or "").strip()
        if not user_id:
            continue
        match = str(entry.get("match") or MATCH_MANUAL).strip() or MATCH_MANUAL
        sites[sid] = {"user_id": user_id, "match": match}
    return {
        "person_link_id": str(raw.get("person_link_id") or new_person_link_id()),
        "label": str(raw.get("label") or "").strip(),
        "sites": sites,
        "updated": str(raw.get("updated") or utcnow_iso()),
    }


def _normalize_synced_role(raw: Mapping[str, Any]) -> dict[str, Any]:
    return {
        "hub_updated": raw.get("hub_updated"),
        "hub_member_links": [
            str(x) for x in (raw.get("hub_member_links") or []) if x
        ],
        "local_only_user_ids": [
            str(x) for x in (raw.get("local_only_user_ids") or []) if x
        ],
        "unmatched_links": [
            str(x) for x in (raw.get("unmatched_links") or []) if x
        ],
        "diverged": bool(raw.get("diverged", False)),
        "name": str(raw.get("name") or ""),
        "icon": str(raw.get("icon") or "mdi:account-group"),
        "description": str(raw.get("description") or ""),
    }


def sanitize_site_sync_for_panel(state: Mapping[str, Any]) -> dict[str, Any]:
    """Snapshot for UI — strip peer tokens."""
    out = normalize_site_sync_state(state)
    peers = []
    for peer in out["peers"]:
        peers.append(
            {
                "site_id": peer["site_id"],
                "label": peer["label"],
                "base_url": peer["base_url"],
                "has_token": bool(peer.get("token") or peer.get("has_token")),
                "last_sync": peer.get("last_sync"),
                "last_error": peer.get("last_error"),
                "reachable": peer.get("reachable"),
            }
        )
    out["peers"] = peers
    return out


def extract_user_identity(user_row: Mapping[str, Any]) -> dict[str, Any]:
    """Normalize a local/remote user row for matching.

    Expected optional keys: id, name, username, email, oidc_sub, provider.
    """
    uid = str(user_row.get("id") or "").strip()
    name = str(user_row.get("name") or "").strip()
    username = str(user_row.get("username") or "").strip()
    email = str(user_row.get("email") or "").strip()
    oidc_sub = str(user_row.get("oidc_sub") or "").strip()
    provider = str(user_row.get("provider") or "").strip().lower()
    return {
        "id": uid,
        "name": name,
        "username": username,
        "email": email,
        "oidc_sub": oidc_sub,
        "provider": provider,
        "username_cf": username.casefold() if username else "",
        "email_cf": email.casefold() if email else "",
        "name_cf": name.casefold() if name else "",
    }


def identities_from_credentials(
    *,
    user_id: str,
    name: str = "",
    credentials: Iterable[Any] | None = None,
) -> dict[str, Any]:
    """Build an identity row from HA-like credential objects/dicts."""
    oidc_sub = ""
    username = ""
    email = ""
    provider = ""
    for cred in credentials or []:
        if isinstance(cred, Mapping):
            ptype = str(
                cred.get("auth_provider_type")
                or cred.get("type")
                or ""
            ).strip().lower()
            data = cred.get("data") if isinstance(cred.get("data"), Mapping) else {}
        else:
            ptype = str(
                getattr(cred, "auth_provider_type", None)
                or getattr(cred, "type", "")
                or ""
            ).strip().lower()
            raw_data = getattr(cred, "data", None)
            data = raw_data if isinstance(raw_data, Mapping) else {}
        if not provider:
            provider = ptype
        if "oidc" in ptype:
            sub = data.get("sub")
            if isinstance(sub, str) and sub.strip():
                oidc_sub = sub.strip()
            # Email may appear transiently on some stacks; hass-oidc-auth usually omits it.
            for key in ("email", "username"):
                val = data.get(key)
                if isinstance(val, str) and "@" in val and not email:
                    email = val.strip()
        if ptype in ("homeassistant", "hassio", "command_line", "trusted_networks"):
            uname = data.get("username")
            if isinstance(uname, str) and uname.strip():
                username = uname.strip()
                if "@" in username and not email:
                    email = username
    return extract_user_identity(
        {
            "id": user_id,
            "name": name,
            "username": username,
            "email": email,
            "oidc_sub": oidc_sub,
            "provider": provider,
        }
    )


def propose_auto_matches(
    local_users: Iterable[Mapping[str, Any]],
    remote_users: Iterable[Mapping[str, Any]],
    *,
    local_site_id: str,
    remote_site_id: str,
    existing_links: Iterable[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Propose cross-site links.

    Auto-accept candidates: unique oidc_sub, then unique username/email.
    Display-name matches are suggestions only (never auto).
    """
    local = [extract_user_identity(u) for u in local_users]
    remote = [extract_user_identity(u) for u in remote_users]
    linked_local: set[str] = set()
    linked_remote: set[str] = set()
    for link in existing_links or []:
        sites = link.get("sites") if isinstance(link, Mapping) else None
        if not isinstance(sites, Mapping):
            continue
        loc = sites.get(local_site_id) if isinstance(sites.get(local_site_id), Mapping) else None
        rem = sites.get(remote_site_id) if isinstance(sites.get(remote_site_id), Mapping) else None
        if loc and loc.get("user_id"):
            linked_local.add(str(loc["user_id"]))
        if rem and rem.get("user_id"):
            linked_remote.add(str(rem["user_id"]))

    proposals: list[dict[str, Any]] = []
    suggestions: list[dict[str, Any]] = []
    ambiguous: list[dict[str, Any]] = []

    def _index(users: list[dict[str, Any]], key: str) -> dict[str, list[dict[str, Any]]]:
        out: dict[str, list[dict[str, Any]]] = {}
        for u in users:
            val = u.get(key) or ""
            if not val:
                continue
            out.setdefault(str(val), []).append(u)
        return out

    local_by_sub = _index(local, "oidc_sub")
    remote_by_sub = _index(remote, "oidc_sub")
    local_by_user = _index(local, "username_cf")
    remote_by_user = _index(remote, "username_cf")
    local_by_email = _index(local, "email_cf")
    remote_by_email = _index(remote, "email_cf")

    used_local: set[str] = set(linked_local)
    used_remote: set[str] = set(linked_remote)

    def _try_key(
        key_name: str,
        local_idx: dict[str, list[dict[str, Any]]],
        remote_idx: dict[str, list[dict[str, Any]]],
    ) -> None:
        for key, rem_list in remote_idx.items():
            loc_list = local_idx.get(key) or []
            rem_free = [u for u in rem_list if u["id"] not in used_remote]
            loc_free = [u for u in loc_list if u["id"] not in used_local]
            if not rem_free or not loc_free:
                continue
            if len(rem_free) == 1 and len(loc_free) == 1:
                loc_u, rem_u = loc_free[0], rem_free[0]
                used_local.add(loc_u["id"])
                used_remote.add(rem_u["id"])
                proposals.append(
                    {
                        "confidence": "auto",
                        "match": f"{key_name}:{key}" if key_name == MATCH_OIDC_SUB else key_name,
                        "match_key": key_name,
                        "local_user_id": loc_u["id"],
                        "remote_user_id": rem_u["id"],
                        "label": loc_u["name"] or rem_u["name"] or loc_u["id"],
                        "local_site_id": local_site_id,
                        "remote_site_id": remote_site_id,
                    }
                )
            else:
                ambiguous.append(
                    {
                        "confidence": "ambiguous",
                        "match_key": key_name,
                        "key": key,
                        "local_user_ids": [u["id"] for u in loc_free],
                        "remote_user_ids": [u["id"] for u in rem_free],
                        "local_site_id": local_site_id,
                        "remote_site_id": remote_site_id,
                    }
                )

    _try_key(MATCH_OIDC_SUB, local_by_sub, remote_by_sub)
    _try_key(MATCH_USERNAME, local_by_user, remote_by_user)
    _try_key(MATCH_EMAIL, local_by_email, remote_by_email)

    # Display-name suggestions only.
    remote_by_name = _index(remote, "name_cf")
    for loc_u in local:
        if loc_u["id"] in used_local or not loc_u["name_cf"]:
            continue
        rem_hits = [
            u
            for u in (remote_by_name.get(loc_u["name_cf"]) or [])
            if u["id"] not in used_remote
        ]
        if not rem_hits:
            continue
        suggestions.append(
            {
                "confidence": "suggest",
                "match_key": MATCH_DISPLAY_SUGGEST,
                "local_user_id": loc_u["id"],
                "remote_user_ids": [u["id"] for u in rem_hits],
                "label": loc_u["name"],
                "local_site_id": local_site_id,
                "remote_site_id": remote_site_id,
                "note": "Suggested — confirm. Display names are never auto-linked.",
            }
        )

    unmatched_remote = [
        {"id": u["id"], "name": u["name"], "site_id": remote_site_id}
        for u in remote
        if u["id"] not in used_remote
    ]
    unmatched_local = [
        {"id": u["id"], "name": u["name"], "site_id": local_site_id}
        for u in local
        if u["id"] not in used_local
    ]
    return {
        "proposals": proposals,
        "suggestions": suggestions,
        "ambiguous": ambiguous,
        "unmatched_local": unmatched_local,
        "unmatched_remote": unmatched_remote,
    }


def accept_proposal(
    links: list[dict[str, Any]],
    proposal: Mapping[str, Any],
) -> list[dict[str, Any]]:
    """Apply an auto/manual match proposal into person_links (immutable-ish copy)."""
    local_site = str(proposal.get("local_site_id") or "").strip()
    remote_site = str(proposal.get("remote_site_id") or "").strip()
    local_uid = str(proposal.get("local_user_id") or "").strip()
    remote_uid = str(proposal.get("remote_user_id") or "").strip()
    if not (local_site and remote_site and local_uid and remote_uid):
        raise ValueError("Match requires local/remote site and user ids")
    match_raw = str(proposal.get("match") or proposal.get("match_key") or MATCH_MANUAL)
    label = str(proposal.get("label") or "").strip()
    out = [deepcopy(x) for x in links]
    # Prefer extending an existing link that already has one of these users.
    for link in out:
        sites = link.setdefault("sites", {})
        loc = sites.get(local_site)
        rem = sites.get(remote_site)
        if (loc and loc.get("user_id") == local_uid) or (
            rem and rem.get("user_id") == remote_uid
        ):
            sites[local_site] = {"user_id": local_uid, "match": match_raw}
            sites[remote_site] = {"user_id": remote_uid, "match": match_raw}
            if label and not link.get("label"):
                link["label"] = label
            link["updated"] = utcnow_iso()
            return out
    out.append(
        {
            "person_link_id": new_person_link_id(),
            "label": label or local_uid,
            "sites": {
                local_site: {"user_id": local_uid, "match": match_raw},
                remote_site: {"user_id": remote_uid, "match": match_raw},
            },
            "updated": utcnow_iso(),
        }
    )
    return out


def manual_match(
    links: list[dict[str, Any]],
    *,
    local_site_id: str,
    local_user_id: str,
    remote_site_id: str,
    remote_user_id: str,
    label: str = "",
) -> list[dict[str, Any]]:
    return accept_proposal(
        links,
        {
            "local_site_id": local_site_id,
            "local_user_id": local_user_id,
            "remote_site_id": remote_site_id,
            "remote_user_id": remote_user_id,
            "label": label,
            "match": MATCH_MANUAL,
            "match_key": MATCH_MANUAL,
        },
    )


def unmatch_site(
    links: list[dict[str, Any]],
    *,
    person_link_id: str,
    site_id: str | None = None,
) -> list[dict[str, Any]]:
    """Remove one site from a link, or dissolve the whole link when site_id is None."""
    out: list[dict[str, Any]] = []
    for link in links:
        if link.get("person_link_id") != person_link_id:
            out.append(deepcopy(link))
            continue
        if site_id is None:
            continue  # dissolve
        sites = dict(link.get("sites") or {})
        sites.pop(str(site_id), None)
        if not sites:
            continue
        updated = deepcopy(link)
        updated["sites"] = sites
        updated["updated"] = utcnow_iso()
        out.append(updated)
    return out


def link_id_for_local_user(
    links: Iterable[Mapping[str, Any]],
    *,
    local_site_id: str,
    user_id: str,
) -> str | None:
    for link in links:
        sites = link.get("sites") if isinstance(link, Mapping) else None
        if not isinstance(sites, Mapping):
            continue
        entry = sites.get(local_site_id)
        if isinstance(entry, Mapping) and str(entry.get("user_id") or "") == user_id:
            return str(link.get("person_link_id") or "") or None
    return None


def local_user_for_link(
    links: Iterable[Mapping[str, Any]],
    *,
    local_site_id: str,
    person_link_id: str,
) -> str | None:
    for link in links:
        if str(link.get("person_link_id") or "") != person_link_id:
            continue
        sites = link.get("sites") if isinstance(link, Mapping) else None
        if not isinstance(sites, Mapping):
            return None
        entry = sites.get(local_site_id)
        if isinstance(entry, Mapping):
            uid = str(entry.get("user_id") or "").strip()
            return uid or None
        return None
    return None


def is_hub(state: Mapping[str, Any]) -> bool:
    local = str(state.get("local_site_id") or "").strip()
    hub = str(state.get("hub_site_id") or "").strip()
    return bool(local and hub and local == hub)


def build_hub_export_document(
    *,
    state: Mapping[str, Any],
    role_groups: Iterable[Mapping[str, Any]],
) -> dict[str, Any]:
    """Build the hub Role sync document (person-link membership, not raw HA user ids)."""
    state_n = normalize_site_sync_state(state)
    site_id = state_n["local_site_id"]
    links = state_n["person_links"]
    roles_out: list[dict[str, Any]] = []
    for group in role_groups:
        kind = normalize_kind(group.get("kind"))
        if kind != GROUP_KIND_ROLE:
            continue
        gid = str(group.get("id") or "").strip()
        if not gid:
            continue
        member_links: list[str] = []
        unmatched_users: list[str] = []
        for mid in group.get("member_user_ids") or []:
            uid = str(mid).strip()
            if not uid:
                continue
            plink = link_id_for_local_user(links, local_site_id=site_id, user_id=uid)
            if plink:
                if plink not in member_links:
                    member_links.append(plink)
            else:
                unmatched_users.append(uid)
        # Also accept typed members.
        for member in group.get("members") or []:
            if isinstance(member, Mapping):
                if str(member.get("type") or "") != MEMBER_TYPE_USER:
                    continue
                uid = str(member.get("id") or "").strip()
            else:
                continue
            if not uid:
                continue
            plink = link_id_for_local_user(links, local_site_id=site_id, user_id=uid)
            if plink:
                if plink not in member_links:
                    member_links.append(plink)
            elif uid not in unmatched_users:
                unmatched_users.append(uid)
        roles_out.append(
            {
                "id": gid,
                "name": str(group.get("name") or gid),
                "icon": str(group.get("icon") or "mdi:account-group"),
                "description": str(group.get("description") or ""),
                "kind": GROUP_KIND_ROLE,
                "member_links": member_links,
                "unmatched_local_users": unmatched_users,
                "updated": str(group.get("updated") or utcnow_iso()),
            }
        )
    return {
        "schema_version": SITE_SYNC_SCHEMA_VERSION,
        "kind": "vizgroups_role_sync",
        "hub_site_id": site_id,
        "exported": utcnow_iso(),
        "person_links": links,
        "roles": roles_out,
    }


def compute_role_apply_plan(
    *,
    hub_role: Mapping[str, Any],
    person_links: Iterable[Mapping[str, Any]],
    local_site_id: str,
    existing_local_user_ids: Iterable[str] | None = None,
    preserve_local_only: Iterable[str] | None = None,
) -> dict[str, Any]:
    """Plan local Role membership from a hub role row."""
    links = list(person_links)
    hub_member_links = [str(x) for x in (hub_role.get("member_links") or []) if x]
    mapped_users: list[str] = []
    unmatched_links: list[str] = []
    for plink in hub_member_links:
        uid = local_user_for_link(
            links, local_site_id=local_site_id, person_link_id=plink
        )
        if uid:
            if uid not in mapped_users:
                mapped_users.append(uid)
        else:
            unmatched_links.append(plink)

    existing = {str(x) for x in (existing_local_user_ids or []) if x}
    mapped_set = set(mapped_users)
    # Local-only = currently local but not mapped from hub, or explicitly preserved.
    preserve = {str(x) for x in (preserve_local_only or []) if x}
    inferred_local_only = sorted((existing - mapped_set) | preserve)
    # Hub-linked users are never local-only.
    local_only = [uid for uid in inferred_local_only if uid not in mapped_set]

    final_users = list(mapped_users)
    for uid in local_only:
        if uid not in final_users:
            final_users.append(uid)

    diverged = bool(local_only or unmatched_links or (existing - mapped_set - set(local_only)))
    # Diverged if membership (ignoring order) differs from hub-mapped + declared local-only.
    expected = set(mapped_users) | set(local_only)
    if existing and existing != expected:
        diverged = True
    if unmatched_links:
        diverged = True
    if local_only:
        diverged = True

    return {
        "group_id": str(hub_role.get("id") or ""),
        "name": str(hub_role.get("name") or hub_role.get("id") or ""),
        "icon": str(hub_role.get("icon") or "mdi:account-group"),
        "description": str(hub_role.get("description") or ""),
        "hub_member_links": hub_member_links,
        "mapped_user_ids": mapped_users,
        "local_only_user_ids": local_only,
        "unmatched_links": unmatched_links,
        "member_user_ids": final_users,
        "diverged": diverged,
        "hub_updated": hub_role.get("updated"),
    }


def apply_hub_document(
    *,
    state: Mapping[str, Any],
    document: Mapping[str, Any],
    local_role_members: Mapping[str, Iterable[str]] | None = None,
) -> dict[str, Any]:
    """Merge a hub export into local site_sync state + per-role apply plans.

    Does not mutate HA groups — caller applies ``plans``.
    Access groups / bindings are intentionally ignored.
    """
    state_n = normalize_site_sync_state(state)
    if not state_n["enabled"]:
        raise ValueError("Cross-site Role sync is disabled")
    if str(document.get("kind") or "") not in ("vizgroups_role_sync", ""):
        # Allow missing kind for hand-built fixtures; reject wrong kinds.
        if document.get("kind") is not None:
            raise ValueError("Unsupported sync document kind")
    hub_site = str(document.get("hub_site_id") or state_n["hub_site_id"]).strip()
    if state_n["hub_site_id"] and hub_site and state_n["hub_site_id"] != hub_site:
        raise ValueError(
            f"Document hub {hub_site!r} does not match configured hub "
            f"{state_n['hub_site_id']!r}"
        )

    # Prefer hub-authored person links when present; keep local-only site entries.
    incoming_links = [
        _normalize_person_link(p)
        for p in (document.get("person_links") or [])
        if isinstance(p, Mapping)
    ]
    if incoming_links:
        merged_links = _merge_person_links(state_n["person_links"], incoming_links)
    else:
        merged_links = list(state_n["person_links"])

    local_site = state_n["local_site_id"]
    local_members = {
        str(k): [str(x) for x in (v or []) if x]
        for k, v in (local_role_members or {}).items()
    }
    plans: list[dict[str, Any]] = []
    synced_roles: dict[str, Any] = dict(state_n["synced_roles"])
    for role in document.get("roles") or []:
        if not isinstance(role, Mapping):
            continue
        if normalize_kind(role.get("kind")) not in (GROUP_KIND_ROLE, None):
            # Only Role rows; skip Access if a peer accidentally included them.
            if normalize_kind(role.get("kind")) is not None:
                continue
        gid = str(role.get("id") or "").strip()
        if not gid:
            continue
        prev = synced_roles.get(gid) or {}
        plan = compute_role_apply_plan(
            hub_role=role,
            person_links=merged_links,
            local_site_id=local_site,
            existing_local_user_ids=local_members.get(gid),
            preserve_local_only=prev.get("local_only_user_ids") or [],
        )
        # Recompute diverge against the planned final set.
        plan["diverged"] = bool(
            plan["local_only_user_ids"] or plan["unmatched_links"]
        )
        plans.append(plan)
        synced_roles[gid] = {
            "hub_updated": plan["hub_updated"],
            "hub_member_links": plan["hub_member_links"],
            "local_only_user_ids": plan["local_only_user_ids"],
            "unmatched_links": plan["unmatched_links"],
            "diverged": plan["diverged"],
            "name": plan["name"],
            "icon": plan["icon"],
            "description": plan["description"],
        }

    new_state = dict(state_n)
    new_state["person_links"] = merged_links
    new_state["synced_roles"] = synced_roles
    new_state["hub_site_id"] = hub_site or state_n["hub_site_id"]
    new_state["last_pull"] = utcnow_iso()
    new_state["last_error"] = None
    return {"state": new_state, "plans": plans, "document": document}


def _merge_person_links(
    local_links: list[dict[str, Any]],
    hub_links: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    by_id: dict[str, dict[str, Any]] = {
        str(l["person_link_id"]): deepcopy(l) for l in local_links
    }
    for hub in hub_links:
        pid = str(hub["person_link_id"])
        if pid not in by_id:
            by_id[pid] = deepcopy(hub)
            continue
        cur = by_id[pid]
        sites = dict(cur.get("sites") or {})
        for site_id, entry in (hub.get("sites") or {}).items():
            sites[site_id] = dict(entry)
        cur["sites"] = sites
        if hub.get("label"):
            cur["label"] = hub["label"]
        cur["updated"] = utcnow_iso()
    return list(by_id.values())


def mark_local_only_after_edit(
    *,
    synced_meta: Mapping[str, Any] | None,
    member_user_ids: Iterable[str],
    person_links: Iterable[Mapping[str, Any]],
    local_site_id: str,
) -> dict[str, Any]:
    """After a non-hub local Role edit, refresh local-only + diverge markers."""
    meta = _normalize_synced_role(synced_meta or {})
    hub_links = list(meta.get("hub_member_links") or [])
    hub_users: set[str] = set()
    for plink in hub_links:
        uid = local_user_for_link(
            person_links, local_site_id=local_site_id, person_link_id=plink
        )
        if uid:
            hub_users.add(uid)
    members = [str(x) for x in member_user_ids if x]
    local_only = [uid for uid in members if uid not in hub_users]
    unmatched = [
        plink
        for plink in hub_links
        if local_user_for_link(
            person_links, local_site_id=local_site_id, person_link_id=plink
        )
        is None
    ]
    missing_hub = [uid for uid in hub_users if uid not in set(members)]
    diverged = bool(local_only or unmatched or missing_hub)
    return {
        **meta,
        "local_only_user_ids": local_only,
        "unmatched_links": unmatched,
        "diverged": diverged,
    }


def drive_export_filename() -> str:
    return "vizgroups-roles.json"


def serialize_drive_export(document: Mapping[str, Any]) -> dict[str, Any]:
    """Drive/Git fallback payload — same schema as Tailscale hub export."""
    out = dict(document)
    out["transport_hint"] = TRANSPORT_DRIVE
    return out


def parse_drive_import(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, Mapping):
        raise ValueError("Drive import must be a JSON object")
    if raw.get("kind") not in (None, "vizgroups_role_sync"):
        raise ValueError("Not a Viz Groups Role sync document")
    if "roles" not in raw:
        raise ValueError("Sync document missing roles")
    return dict(raw)


def hub_nudge_message(hub_site_id: str | None) -> str:
    hub = (hub_site_id or "").strip() or "the hub site"
    return (
        f"This Role syncs across sites. Local edits are allowed here, but for "
        f"changes everywhere edit on {hub}."
    )

/**
 * Viz Groups admin panel (Lit).
 * Friendly names primary; user IDs as subtitle on detail rows only.
 * Visibility is UX, not ACL.
 *
 * UX: edit bindings + visual dashboard preview picker; editable group IDs;
 * MDI icon picker (loads HA /static/mdi/iconList.json for full-set search).
 * Live hotfix 2026-11-24: member autosave + picker under selected target + table friendly names.
 * Live 2026-11-24: Convert audit Manual Dashboard Config → Viz Groups (PR #10 + normalizeLocator).
 * Live 2026-11-24: Manage visibility breadcrumbs (PR #13).
 * Live 2026-11-24: Sortable table headers show affordance on all columns (sort2).
 */
import {
  LitElement,
  html,
  css,
  nothing,
} from "https://unpkg.com/lit@3.2.1/index.js?module";

const DOMAIN = "vizgroups";

const ICON_RESULT_LIMIT = 120;

/** sessionStorage key prefix for table column sort prefs (asc/desc). */
const SORT_PREF_PREFIX = "vizgroups.sort.";

/** Group kinds: Role (people) vs Access/permission (dashboard visibility). */
const GROUP_KIND_ROLE = "role";
const GROUP_KIND_PERMISSION = "permission";
const GROUPS_FILTER_PREF = "vizgroups.groupsFilter";
const MIGRATION_DISMISS_PREF = "vizgroups.migrationDismissed";
const BIND_SHOW_ROLES_PREF = "vizgroups.bindShowRoles";

/**
 * Suggested icons shown when the browse filter is empty.
 * Full search uses Home Assistant's /static/mdi/iconList.json (same set as ha-icon-picker).
 */
const MDI_ICON_SUGGESTIONS = [
  "mdi:account",
  "mdi:account-circle",
  "mdi:account-group",
  "mdi:account-multiple",
  "mdi:account-school",
  "mdi:account-tie",
  "mdi:account-hard-hat",
  "mdi:account-cog",
  "mdi:account-key",
  "mdi:account-lock",
  "mdi:account-star",
  "mdi:account-supervisor",
  "mdi:badge-account",
  "mdi:briefcase-account",
  "mdi:card-account-details",
  "mdi:human-male-female",
  "mdi:account-child",
  "mdi:baby-face",
  "mdi:face-man",
  "mdi:face-woman",
  "mdi:home",
  "mdi:home-account",
  "mdi:home-group",
  "mdi:home-variant",
  "mdi:office-building",
  "mdi:school",
  "mdi:teacher",
  "mdi:bookshelf",
  "mdi:hammer-wrench",
  "mdi:toolbox",
  "mdi:wrench",
  "mdi:shield-account",
  "mdi:shield-check",
  "mdi:shield-lock",
  "mdi:lock",
  "mdi:key",
  "mdi:key-variant",
  "mdi:eye",
  "mdi:eye-off",
  "mdi:eye-check",
  "mdi:view-dashboard",
  "mdi:view-grid",
  "mdi:monitor-dashboard",
  "mdi:tablet-dashboard",
  "mdi:door",
  "mdi:door-open",
  "mdi:gate",
  "mdi:lightbulb",
  "mdi:lightbulb-group",
  "mdi:lamps",
  "mdi:ceiling-light",
  "mdi:sofa",
  "mdi:bed",
  "mdi:bathtub",
  "mdi:stove",
  "mdi:fridge",
  "mdi:television",
  "mdi:music",
  "mdi:camera",
  "mdi:video",
  "mdi:bell",
  "mdi:bell-ring",
  "mdi:calendar",
  "mdi:clock",
  "mdi:clock-outline",
  "mdi:weather-night",
  "mdi:weather-sunny",
  "mdi:moon-waning-crescent",
  "mdi:star",
  "mdi:heart",
  "mdi:handshake",
  "mdi:account-plus",
  "mdi:account-minus",
  "mdi:account-remove",
  "mdi:account-check",
  "mdi:account-cancel",
  "mdi:crowd",
  "mdi:family",
  "mdi:human-greeting",
  "mdi:map-marker",
  "mdi:domain",
  "mdi:store",
  "mdi:car",
  "mdi:bike",
  "mdi:run",
  "mdi:walk",
  "mdi:coffee",
  "mdi:food",
  "mdi:party-popper",
  "mdi:gift",
  "mdi:tag",
  "mdi:tag-multiple",
  "mdi:folder-account",
  "mdi:clipboard-account",
  "mdi:file-account",
  "mdi:cog",
  "mdi:cog-outline",
  "mdi:information",
  "mdi:help-circle",
  "mdi:alert",
  "mdi:check-circle",
  "mdi:close-circle",
];

/** @type {Array<{id: string, name: string, keywords: string[], haystack: string}>|null} */
let _mdiIconIndex = null;
/** True when the index came from HA's /static/mdi/iconList.json (not curated fallback). */
let _mdiIconFromHa = false;
/** @type {Promise<Array<{id: string, name: string, keywords: string[], haystack: string}>>|null} */
let _mdiIconLoadPromise = null;

function _iconEntryFromName(iconId, keywords = []) {
  const id = iconId.startsWith("mdi:") || iconId.includes(":")
    ? iconId
    : `mdi:${iconId}`;
  const name = id.includes(":") ? id.split(":").slice(1).join(":") : id;
  const kw = (keywords || []).map((k) => String(k).toLowerCase());
  const haystack = [name, ...kw].join(" ").toLowerCase();
  return { id, name, keywords: kw, haystack };
}

function _fallbackIconIndex() {
  return MDI_ICON_SUGGESTIONS.map((id) => _iconEntryFromName(id));
}

/**
 * Load the same MDI catalog Home Assistant's icon picker uses
 * (`hass_frontend/static/mdi/iconList.json` → `/static/mdi/iconList.json`),
 * plus any custom icon sets that expose getIconList().
 */
async function loadMdiIconIndex() {
  if (_mdiIconIndex) return _mdiIconIndex;
  if (_mdiIconLoadPromise) return _mdiIconLoadPromise;

  _mdiIconLoadPromise = (async () => {
    const byId = new Map();
    let fromHa = false;
    const add = (entry) => {
      if (!entry?.id || byId.has(entry.id)) return;
      byId.set(entry.id, entry);
    };

    try {
      const res = await fetch("/static/mdi/iconList.json", {
        credentials: "same-origin",
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (!Array.isArray(data)) {
        throw new Error("iconList.json was not an array");
      }
      for (const icon of data) {
        if (typeof icon === "string") {
          add(_iconEntryFromName(icon));
        } else if (icon && typeof icon === "object" && icon.name) {
          add(_iconEntryFromName(icon.name, icon.keywords));
        }
      }
      fromHa = byId.size > 0;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(
        "Viz Groups: could not load /static/mdi/iconList.json; using curated fallback",
        err,
      );
      for (const entry of _fallbackIconIndex()) add(entry);
    }

    try {
      const custom = window.customIcons || {};
      await Promise.all(
        Object.keys(custom).map(async (prefix) => {
          const helper = custom[prefix];
          if (!helper || typeof helper.getIconList !== "function") return;
          try {
            const list = await helper.getIconList();
            if (!Array.isArray(list)) return;
            for (const icon of list) {
              const name = typeof icon === "string" ? icon : icon?.name;
              if (!name) continue;
              const keywords =
                typeof icon === "object" && Array.isArray(icon.keywords)
                  ? icon.keywords
                  : [];
              add(_iconEntryFromName(`${prefix}:${name}`, keywords));
            }
          } catch (err) {
            // eslint-disable-next-line no-console
            console.warn(`Viz Groups: custom icon list failed for ${prefix}`, err);
          }
        }),
      );
    } catch (_err) {
      /* customIcons optional */
    }

    if (!byId.size) {
      for (const entry of _fallbackIconIndex()) add(entry);
      fromHa = false;
    }

    _mdiIconFromHa = fromHa;
    _mdiIconIndex = Array.from(byId.values()).sort((a, b) =>
      a.id.localeCompare(b.id),
    );
    return _mdiIconIndex;
  })();

  try {
    return await _mdiIconLoadPromise;
  } catch (err) {
    _mdiIconLoadPromise = null;
    _mdiIconFromHa = false;
    _mdiIconIndex = _fallbackIconIndex();
    return _mdiIconIndex;
  }
}

class VizGroupsPanel extends LitElement {
  static properties = {
    hass: { attribute: false },
    narrow: { type: Boolean },
    _view: { state: true },
    _data: { state: true },
    _error: { state: true },
    _selectedGroupId: { state: true },
    _draft: { state: true },
    _bindingDraft: { state: true },
    _busy: { state: true },
    _groupIdManual: { state: true },
    _iconFilter: { state: true },
    _iconPickerOpen: { state: true },
    _iconCatalogReady: { state: true },
    _iconCatalogCount: { state: true },
    _iconCatalogError: { state: true },
    _nodes: { state: true },
    _previewTree: { state: true },
    _nodesBusy: { state: true },
    _pickerStep: { state: true },
    _previewViewIndex: { state: true },
    _hoverKey: { state: true },
    _selectedNodeLabel: { state: true },
    _selectedNodeSubtitle: { state: true },
    _selectedNodeKey: { state: true },
    _advancedLocatorOpen: { state: true },
    _excludeOpen: { state: true },
    _userSearch: { state: true },
    _addMemberFilter: { state: true },
    _auditDashboard: { state: true },
    _auditBusy: { state: true },
    _auditReport: { state: true },
    _auditExpanded: { state: true },
    _refreshAuditAfterSave: { state: true },
    _clipStatus: { state: true },
    _pasteOpen: { state: true },
    _pasteDraft: { state: true },
    _expandedNested: { state: true },
    _overlapPrompt: { state: true },
    _groupsSort: { state: true },
    _bindingsSort: { state: true },
    _auditSort: { state: true },
    _groupsKindFilter: { state: true },
    _migrationChoices: { state: true },
    _migrationDismissed: { state: true },
    _userAddPrompt: { state: true },
    _bindShowRoles: { state: true },
    _bindRoleAckPrompt: { state: true },
    _changeKindPrompt: { state: true },
    _advancedGroupOpen: { state: true },
    _siteSyncDraft: { state: true },
    _siteSyncSection: { state: true },
    _matchDraft: { state: true },
    _proposeResult: { state: true },
    _proposeRemoteSite: { state: true },
    _proposeRemoteUsersJson: { state: true },
  };

  static styles = css`
    :host {
      /* Bridge to Home Assistant theme tokens (light + dark). */
      --hg-text: var(--primary-text-color);
      --hg-text-secondary: var(--secondary-text-color);
      --hg-primary: var(--primary-color);
      --hg-on-primary: var(--text-primary-color, #fff);
      --hg-bg: var(--primary-background-color);
      --hg-bg-secondary: var(--secondary-background-color, var(--card-background-color));
      --hg-card: var(--card-background-color);
      --hg-divider: var(--divider-color);
      --hg-error: var(--error-color);
      --hg-warning: var(--warning-color, var(--accent-color, #ff9800));
      --hg-disabled: var(--disabled-text-color, var(--disabled-color));
      --hg-hover: color-mix(in srgb, var(--hg-primary) 12%, transparent);
      --hg-hover-strong: color-mix(in srgb, var(--hg-primary) 20%, transparent);
      --hg-ring: color-mix(in srgb, var(--hg-primary) 28%, transparent);
      --hg-radius: var(--ha-card-border-radius, 12px);
      --hg-font: var(--ha-font-family-body, Roboto, Noto Sans, system-ui, -apple-system, sans-serif);
      --hg-font-display: var(--ha-font-family-heading, var(--hg-font));
      display: block;
      font-family: var(--hg-font);
      color: var(--hg-text);
      background: var(--hg-bg);
      min-height: 100vh;
      box-sizing: border-box;
    }
    * { box-sizing: border-box; }
    .shell {
      display: grid;
      grid-template-columns: 220px 1fr;
      min-height: 100vh;
      max-width: 1280px;
      margin: 0 auto;
    }
    @media (max-width: 900px) {
      .shell { grid-template-columns: 1fr; }
      nav.side { border-right: 0; border-bottom: 1px solid var(--hg-divider); }
      .layout-2 { grid-template-columns: 1fr !important; }
    }
    nav.side {
      padding: 28px 18px;
      border-right: 1px solid var(--hg-divider);
      background: var(--hg-bg-secondary);
    }
    .brand {
      font-family: var(--hg-font-display);
      font-size: 1.65rem;
      line-height: 1.1;
      color: var(--hg-text);
      margin: 0 0 28px;
      font-weight: 500;
    }
    .brand-sub {
      font-size: 0.75rem;
      color: var(--hg-text-secondary);
      letter-spacing: 0.04em;
      text-transform: uppercase;
      margin-bottom: 28px;
    }
    .nav-btn {
      display: block; width: 100%; text-align: left; border: 0;
      background: transparent; font: inherit; color: var(--hg-text);
      padding: 10px 12px; border-radius: 10px; cursor: pointer; margin-bottom: 4px;
    }
    .nav-btn:hover { background: var(--hg-hover); }
    .nav-btn.active { background: var(--hg-primary); color: var(--hg-on-primary); }
    main { padding: 28px 32px 48px; }
    .hero h1 {
      font-family: var(--hg-font-display); font-weight: 500;
      font-size: clamp(1.75rem, 2.8vw, 2.35rem); margin: 0 0 8px; color: var(--hg-text);
    }
    .hero p { margin: 0; color: var(--hg-text-secondary); line-height: 1.45; }
    .toolbar { display: flex; gap: 10px; align-items: center; margin: 18px 0; flex-wrap: wrap; }
    .spacer { flex: 1; }
    .btn {
      font: inherit; border: 1px solid transparent; border-radius: 999px;
      padding: 9px 16px; cursor: pointer;
    }
    .btn-primary { background: var(--hg-primary); color: var(--hg-on-primary); }
    .btn-ghost {
      background: transparent; border-color: var(--hg-divider); color: var(--hg-text);
    }
    .btn-ghost:hover { background: var(--hg-hover); }
    .btn-danger {
      background: transparent;
      border-color: color-mix(in srgb, var(--hg-error) 40%, transparent);
      color: var(--hg-error);
    }
    .btn-sm { padding: 6px 12px; font-size: 0.85rem; }
    .btn-x {
      width: 30px; height: 30px; padding: 0; border-radius: 8px;
      display: inline-grid; place-items: center;
      font-size: 1.15rem; line-height: 1; font-weight: 700;
    }
    .btn:disabled { opacity: 0.55; cursor: not-allowed; color: var(--hg-disabled); }
    .panel {
      background: var(--hg-card); border: 1px solid var(--hg-divider);
      border-radius: var(--hg-radius); overflow: hidden;
    }
    table { width: 100%; border-collapse: collapse; font-size: 0.95rem; }
    th {
      text-align: left; font-size: 0.72rem; letter-spacing: 0.07em; text-transform: uppercase;
      color: var(--hg-text-secondary); padding: 14px 16px; border-bottom: 1px solid var(--hg-divider);
    }
    th.sortable {
      cursor: pointer; user-select: none; white-space: nowrap;
    }
    th.sortable:hover { color: var(--hg-text); }
    th.sortable.sorted { color: var(--hg-text); }
    th.sortable .sort-ind {
      display: inline-block; margin-left: 6px; font-size: 0.85em;
      opacity: 0.85; text-transform: none; letter-spacing: 0;
    }
    th.sortable:not(.sorted) .sort-ind {
      opacity: 0.4;
    }
    td { padding: 14px 16px; border-bottom: 1px solid var(--hg-divider); vertical-align: middle; }
    tr:last-child td { border-bottom: 0; }
    tr.row-click { cursor: pointer; }
    tr.row-click:hover { background: var(--hg-hover); }
    .pill {
      display: inline-flex; align-items: center; gap: 6px; font-size: 0.78rem;
      padding: 4px 10px; border-radius: 999px;
      background: var(--hg-hover); color: var(--hg-text); font-weight: 500;
    }
    .pill.warn {
      background: color-mix(in srgb, var(--hg-warning) 18%, transparent);
      color: var(--hg-warning);
    }
    .pill.ok {
      background: color-mix(in srgb, var(--success-color, #4caf50) 18%, transparent);
      color: var(--success-color, #4caf50);
    }
    .pill.nested {
      background: color-mix(in srgb, var(--accent-color, #00bcd4) 18%, transparent);
      color: var(--accent-color, #00838f);
    }
    .pill.nested ha-icon { --mdc-icon-size: 14px; width: 14px; height: 14px; }
    .pill.kind-role {
      background: color-mix(in srgb, var(--hg-primary) 16%, transparent);
      color: var(--hg-primary);
    }
    .pill.kind-role ha-icon { --mdc-icon-size: 14px; width: 14px; height: 14px; }
    .pill.kind-access {
      background: color-mix(in srgb, var(--accent-color, #00897b) 18%, transparent);
      color: var(--accent-color, #00695c);
    }
    .pill.kind-access ha-icon { --mdc-icon-size: 14px; width: 14px; height: 14px; }
    .pill.kind-untyped {
      background: color-mix(in srgb, var(--hg-warning) 16%, transparent);
      color: var(--hg-warning);
    }
    .pill.kind-untyped ha-icon { --mdc-icon-size: 14px; width: 14px; height: 14px; }
    .pill.user-exception {
      background: color-mix(in srgb, var(--hg-warning) 14%, transparent);
      color: var(--hg-warning);
    }
    .filter-tabs {
      display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 0 0 14px;
    }
    .filter-tabs button {
      font: inherit; cursor: pointer; border-radius: 999px; padding: 7px 14px;
      border: 1px solid var(--hg-divider); background: var(--hg-card); color: var(--hg-text-secondary);
    }
    .filter-tabs button.active {
      border-color: var(--hg-primary); background: var(--hg-hover); color: var(--hg-text); font-weight: 600;
    }
    .kind-chooser {
      display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 8px;
    }
    @media (max-width: 720px) {
      .kind-chooser { grid-template-columns: 1fr; }
    }
    .kind-choice {
      text-align: left; font: inherit; cursor: pointer; padding: 18px; border-radius: var(--hg-radius);
      border: 1px solid var(--hg-divider); background: var(--hg-card); color: var(--hg-text);
      display: flex; flex-direction: column; gap: 8px; min-height: 140px;
    }
    .kind-choice:hover { border-color: var(--hg-primary); background: var(--hg-hover); }
    .kind-choice .kind-choice-icon {
      width: 40px; height: 40px; border-radius: 10px; display: grid; place-items: center;
    }
    .kind-choice.role .kind-choice-icon {
      background: color-mix(in srgb, var(--hg-primary) 16%, transparent); color: var(--hg-primary);
    }
    .kind-choice.access .kind-choice-icon {
      background: color-mix(in srgb, var(--accent-color, #00897b) 18%, transparent);
      color: var(--accent-color, #00695c);
    }
    .kind-choice ha-icon { --mdc-icon-size: 22px; width: 22px; height: 22px; }
    .kind-choice strong { font-size: 1.1rem; }
    .kind-choice span { color: var(--hg-text-secondary); font-size: 0.9rem; line-height: 1.4; }
    .migration-banner {
      margin: 0 0 16px; padding: 16px 18px; border-radius: var(--hg-radius);
      border: 1px solid color-mix(in srgb, var(--hg-warning) 35%, var(--hg-divider));
      background: color-mix(in srgb, var(--hg-warning) 8%, var(--hg-card));
    }
    .migration-banner h2 {
      font-family: var(--hg-font-display); font-size: 1.15rem; margin: 0 0 6px; font-weight: 500;
    }
    .migration-banner p { margin: 0 0 12px; color: var(--hg-text-secondary); font-size: 0.9rem; }
    .migration-row {
      display: grid; grid-template-columns: minmax(0, 1.4fr) auto; gap: 12px;
      align-items: center; padding: 10px 0; border-top: 1px solid var(--hg-divider);
    }
    .migration-row:first-of-type { border-top: 0; }
    .migration-radios { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .migration-radios label {
      display: inline-flex; align-items: center; gap: 6px; font-size: 0.85rem; cursor: pointer;
    }
    .has-tip {
      position: relative;
    }
    .has-tip::after {
      content: attr(data-tip);
      position: absolute;
      right: 0;
      bottom: calc(100% + 8px);
      z-index: 80;
      min-width: 12rem;
      max-width: min(18rem, calc(100vw - 2rem));
      padding: 8px 10px;
      border-radius: 8px;
      background: var(--hg-text);
      color: var(--hg-card);
      font-size: 0.78rem;
      font-weight: 500;
      line-height: 1.35;
      white-space: normal;
      text-align: left;
      box-shadow: 0 6px 18px color-mix(in srgb, var(--hg-text) 18%, transparent);
      opacity: 0;
      pointer-events: none;
      transform: translateY(4px);
      transition: opacity 0.12s ease, transform 0.12s ease;
    }
    .has-tip:hover::after, .has-tip:focus-visible::after {
      opacity: 1;
      transform: translateY(0);
    }
    .layout-2 { display: grid; grid-template-columns: minmax(180px, 0.72fr) minmax(0, 1.28fr); gap: 18px; }
    .layout-3 {
      display: grid; grid-template-columns: minmax(200px, 0.85fr) 1fr 1fr; gap: 18px; align-items: start;
    }
    @media (max-width: 1100px) {
      .layout-3 { grid-template-columns: 1fr; }
    }
    /* Members + Users lists hug content up to the viewport, then scroll inside. */
    .panel-col-body { max-height: calc(100vh - 12rem); overflow: auto; }
    .layout-3 .user-picker.panel-col-body { max-height: calc(100vh - 12rem); }
    .member-list .row-actions { margin-left: auto; }
    .section-title {
      font-family: var(--hg-font-display); font-size: 1.25rem; margin: 0 0 12px;
      color: var(--hg-text); font-weight: 500;
    }
    .field { margin-bottom: 14px; }
    .field label {
      display: block; font-size: 0.75rem; letter-spacing: 0.06em; text-transform: uppercase;
      color: var(--hg-text-secondary); margin-bottom: 6px;
    }
    .field .hint {
      display: block; margin-top: 6px; font-size: 0.78rem; color: var(--hg-text-secondary);
      text-transform: none; letter-spacing: 0;
    }
    .field input, .field textarea, .field select {
      width: 100%; font: inherit; padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--hg-divider); background: var(--hg-card); color: var(--hg-text);
    }
    .field input:focus, .field textarea:focus, .field select:focus {
      outline: none; border-color: var(--hg-primary); box-shadow: 0 0 0 3px var(--hg-ring);
    }
    .field input:disabled {
      opacity: 0.7; background: var(--hg-bg-secondary); color: var(--hg-disabled);
    }
    .member-list { list-style: none; margin: 0; padding: 0; overflow: visible; }
    .member-list li {
      display: flex; align-items: center; gap: 12px; padding: 10px 12px;
      border-bottom: 1px solid var(--hg-divider);
      position: relative;
    }
    .member-list li:last-child { border-bottom: 0; }
    .member-list li:hover,
    .member-list li:focus-within { z-index: 60; }
    .members-col-head {
      position: relative;
      z-index: 1;
      padding: 18px 18px 8px;
    }
    .panel-col-body.members-body {
      overflow: auto;
      position: relative;
      z-index: 2;
    }
    /* Remove-X tip paints above the Group Members heading */
    .member-list .btn-x.has-tip::after {
      z-index: 120;
      bottom: calc(100% + 8px);
      right: 0;
      left: auto;
      min-width: 10rem;
    }
    .avatar {
      width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center;
      font-size: 0.8rem; font-weight: 600; color: var(--hg-text);
      background: var(--hg-hover-strong); flex-shrink: 0;
    }
    .avatar.group {
      border-radius: 10px;
      background: color-mix(in srgb, var(--accent-color, #00bcd4) 22%, transparent);
      color: var(--accent-color, #00838f);
    }
    .avatar.group ha-icon { --mdc-icon-size: 18px; width: 18px; height: 18px; }
    .member-list li.member-group {
      background: color-mix(in srgb, var(--accent-color, #00bcd4) 8%, transparent);
      flex-wrap: wrap;
    }
    .member-list li.member-group > .member-row {
      display: flex; align-items: center; gap: 12px; width: 100%;
    }
    .member-list .nested-members {
      list-style: none; margin: 4px 0 0 46px; padding: 0; width: calc(100% - 46px);
      border-left: 2px solid color-mix(in srgb, var(--accent-color, #00bcd4) 35%, transparent);
    }
    .member-list .nested-members li {
      padding: 6px 10px; border-bottom: 0; opacity: 0.92;
    }
    .expand-btn {
      border: 0; background: transparent; color: var(--hg-text-secondary);
      cursor: pointer; padding: 4px; border-radius: 6px; font: inherit;
    }
    .expand-btn:hover { background: var(--hg-hover); color: var(--hg-text); }
    .picker-section-title {
      font-size: 0.72rem; letter-spacing: 0.07em; text-transform: uppercase;
      color: var(--hg-text-secondary); padding: 10px 12px 4px; margin: 0;
    }
    .member-meta { flex: 1; min-width: 0; }
    .member-meta strong { display: block; font-weight: 600; color: var(--hg-text); }
    .member-meta span { font-size: 0.8rem; color: var(--hg-text-secondary); word-break: break-all; }
    .sensor-item { display: block; padding: 14px 0; border-bottom: 1px solid var(--hg-divider); }
    .sensor-item:last-child { border-bottom: 0; }
    .sensor-entity {
      margin-top: 4px; font-size: 0.85rem; color: var(--hg-text-secondary);
    }
    .sensor-more {
      margin-top: 8px;
    }
    .sensor-more > summary {
      cursor: pointer; list-style: none; display: inline-flex; align-items: center; gap: 6px;
      font-size: 0.82rem; color: var(--hg-text-secondary); user-select: none;
    }
    .sensor-more > summary::-webkit-details-marker { display: none; }
    .sensor-more > summary::before {
      content: "";
      width: 0.4em; height: 0.4em;
      border-right: 2px solid var(--hg-text-secondary);
      border-bottom: 2px solid var(--hg-text-secondary);
      transform: rotate(-45deg);
      transition: transform 0.15s ease;
    }
    .sensor-more[open] > summary::before { transform: rotate(45deg); }
    .audit-toggle {
      display: inline-flex; align-items: flex-start; gap: 8px;
      background: none; border: 0; padding: 0; margin: 0;
      color: inherit; font: inherit; text-align: left; cursor: pointer; width: 100%;
    }
    .audit-chevron {
      flex: 0 0 auto; width: 0.4em; height: 0.4em; margin-top: 0.45em;
      border-right: 2px solid var(--hg-text-secondary);
      border-bottom: 2px solid var(--hg-text-secondary);
      transform: rotate(-45deg);
      transition: transform 0.15s ease;
    }
    .audit-chevron.open { transform: rotate(45deg); }
    .audit-toggle-label { min-width: 0; flex: 1; }
    tr.audit-detail td {
      padding-top: 0; background: color-mix(in srgb, var(--hg-primary) 4%, transparent);
    }
    .audit-users-block { padding: 4px 0 8px 1.25rem; }
    .audit-users-head {
      display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
      margin: 0 0 8px;
    }
    .audit-users-subhead {
      font-size: 0.78rem; font-weight: 600; letter-spacing: 0.02em;
      text-transform: uppercase; color: var(--hg-text-secondary);
      margin: 0;
    }
    .clip-status {
      font-size: 0.78rem; color: var(--hg-primary); font-weight: 500;
    }
    .editor-col-head {
      display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
      padding: 18px 18px 8px;
      position: relative;
      z-index: 40;
      overflow: visible;
    }
    .editor-col-head .section-title { margin: 0; flex: 1; }
    /* Tip below Paste — when layout-3 stacks, Members sits above and would cover an upward tip. */
    .editor-col-head .has-tip { position: relative; z-index: 41; }
    .editor-col-head .has-tip::after {
      top: calc(100% + 8px);
      bottom: auto;
      right: 0;
      left: auto;
      z-index: 90;
      transform: translateY(-4px);
    }
    .editor-col-head .has-tip:hover::after,
    .editor-col-head .has-tip:focus-visible::after {
      transform: translateY(0);
    }
    .panel.panel-flush {
      overflow: visible;
    }
    .paste-box {
      margin: 0 18px 12px; padding: 12px; border: 1px solid var(--hg-divider);
      border-radius: 12px; background: var(--hg-bg-secondary, var(--hg-card));
    }
    .paste-box textarea {
      width: 100%; min-height: 96px; resize: vertical; font: inherit;
      box-sizing: border-box;
    }
    .paste-box .toolbar { margin: 10px 0 0; }
    .overlap-modal-backdrop {
      position: fixed; inset: 0; z-index: 1000;
      background: color-mix(in srgb, var(--hg-text) 45%, transparent);
      display: flex; align-items: center; justify-content: center;
      padding: 24px; box-sizing: border-box;
    }
    .overlap-modal {
      width: min(440px, 100%);
      background: var(--hg-card); color: var(--hg-text);
      border: 1px solid var(--hg-divider); border-radius: 14px;
      box-shadow: 0 16px 48px color-mix(in srgb, var(--hg-text) 18%, transparent);
      padding: 20px 22px;
    }
    .overlap-modal h3 {
      margin: 0 0 10px; font-family: var(--hg-font-display);
      font-size: 1.2rem; font-weight: 500;
    }
    .overlap-modal p {
      margin: 0 0 10px; color: var(--hg-text-secondary); line-height: 1.45;
      font-size: 0.92rem;
    }
    .overlap-modal ul {
      margin: 0 0 16px; padding: 0 0 0 1.1em;
      color: var(--hg-text); font-size: 0.92rem; line-height: 1.45;
    }
    .overlap-modal .toolbar {
      display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end;
    }
    .audit-users { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
    .audit-users li { display: flex; align-items: center; gap: 10px; }
    .audit-users .member-meta strong { font-weight: 600; }
    .audit-users .member-meta span { font-size: 0.8rem; color: var(--hg-text-secondary); word-break: break-all; }
    .audit-source { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .audit-source .pill,
    .audit-source .btn {
      text-transform: none;
      letter-spacing: normal;
    }
    .sensor-attrs { margin: 8px 0 0; padding: 0; list-style: none; display: grid; gap: 4px; }
    .sensor-attrs li {
      display: grid; grid-template-columns: 8.5rem 1fr; gap: 10px;
      border: 0; padding: 0; font-size: 0.82rem; color: var(--hg-text);
    }
    .sensor-attrs .k { color: var(--hg-text-secondary); }
    .sensor-attrs .v { word-break: break-word; color: var(--hg-text); }
    .user-search { padding: 0 18px 8px; }
    .user-search input { width: 100%; }
    .user-picker { display: grid; gap: 8px; max-height: 280px; overflow: auto; padding: 8px; }
    .user-option {
      display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px;
      border: 1px solid var(--hg-divider); background: var(--hg-card); cursor: pointer;
      color: var(--hg-text); width: 100%; text-align: left; font: inherit;
    }
    .user-option.selected, .user-option:hover {
      border-color: var(--hg-primary); background: var(--hg-hover);
    }
    .callout {
      border-left: 3px solid var(--hg-primary); padding: 12px 14px; background: var(--hg-hover);
      border-radius: 0 10px 10px 0; color: var(--hg-text); font-size: 0.92rem; margin-top: 14px;
    }
    .callout.warn {
      border-left-color: var(--hg-warning);
      background: color-mix(in srgb, var(--hg-warning) 12%, transparent);
    }
    .error {
      margin: 12px 0; padding: 10px 12px; border-radius: 10px;
      background: color-mix(in srgb, var(--hg-error) 14%, transparent); color: var(--hg-error);
    }
    .yaml-block {
      background: var(--code-editor-background-color, var(--hg-bg-secondary));
      color: var(--hg-text); border: 1px solid var(--hg-divider);
      border-radius: var(--hg-radius); padding: 18px 20px;
      font-family: var(--ha-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 0.82rem; line-height: 1.55; overflow-x: auto; white-space: pre;
    }
    .stat-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin: 18px 0; }
    .stat {
      padding: 16px 18px; border-radius: var(--hg-radius); border: 1px solid var(--hg-divider);
      background: var(--hg-card);
    }
    .stat .n { font-family: var(--hg-font-display); font-size: 2rem; color: var(--hg-text); font-weight: 500; }
    .stat .l { font-size: 0.78rem; color: var(--hg-text-secondary); margin-top: 6px; text-transform: uppercase; }
    .chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .row-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }
    .icon-field { display: flex; gap: 10px; align-items: stretch; }
    .icon-preview {
      width: 46px; flex-shrink: 0; border-radius: 10px; border: 1px solid var(--hg-divider);
      background: var(--hg-card); display: grid; place-items: center; color: var(--hg-text);
    }
    .icon-preview ha-icon, .icon-preview .icon-fallback { --mdc-icon-size: 24px; font-size: 1.25rem; }
    .icon-picker {
      margin-top: 10px; border: 1px solid var(--hg-divider); border-radius: 12px;
      background: var(--hg-card); overflow: hidden;
    }
    .icon-picker-toolbar { padding: 10px; border-bottom: 1px solid var(--hg-divider); }
    .icon-meta {
      padding: 0 12px 8px; font-size: 0.75rem; color: var(--hg-text-secondary); line-height: 1.35;
    }
    .icon-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
      gap: 6px; max-height: 220px; overflow: auto; padding: 10px;
    }
    .icon-cell {
      display: flex; flex-direction: column; align-items: center; gap: 4px;
      padding: 8px 4px; border-radius: 10px; border: 1px solid transparent;
      background: transparent; cursor: pointer; font: inherit; color: var(--hg-text);
    }
    .icon-cell:hover, .icon-cell.selected {
      border-color: var(--hg-primary); background: var(--hg-hover); color: var(--hg-text);
    }
    .icon-cell ha-icon, .icon-cell .icon-fallback { --mdc-icon-size: 22px; font-size: 1.15rem; }
    .icon-cell span {
      font-size: 0.62rem; line-height: 1.2; text-align: center; word-break: break-all;
      color: var(--hg-text-secondary); max-width: 100%;
    }
    .icon-empty { padding: 16px; color: var(--hg-text-secondary); font-size: 0.85rem; text-align: center; }
    .selected-node {
      margin-top: 10px; padding: 12px 14px; border-radius: 12px;
      border: 1px solid color-mix(in srgb, var(--hg-primary) 35%, var(--hg-divider));
      background: var(--hg-hover);
    }
    .selected-node .k {
      font-size: 0.72rem; letter-spacing: 0.06em; text-transform: uppercase;
      color: var(--hg-text-secondary);
    }
    .selected-node .sub { margin-top: 4px; font-size: 0.82rem; color: var(--hg-text-secondary); line-height: 1.35; }
    .selected-node strong { color: var(--hg-text); }
    .toggle-row {
      display: inline-flex; align-items: center; gap: 8px; font-size: 0.88rem; color: var(--hg-text);
    }
    .toggle-row input { accent-color: var(--hg-primary); width: 16px; height: 16px; }
    details.advanced {
      margin-top: 12px; border: 1px solid var(--hg-divider); border-radius: 12px; padding: 10px 12px;
      background: var(--hg-bg-secondary);
    }
    details.advanced > summary {
      cursor: pointer; font-size: 0.85rem; color: var(--hg-text); font-weight: 600;
    }
    .dash-grid {
      display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 10px; margin-top: 10px;
    }
    .dash-tile {
      display: flex; flex-direction: column; gap: 8px; text-align: left;
      padding: 14px; border-radius: var(--hg-radius); border: 1px solid var(--hg-divider);
      background: var(--hg-card); cursor: pointer; font: inherit; color: var(--hg-text);
      min-height: 96px;
    }
    .dash-tile:hover, .dash-tile.selected {
      border-color: var(--hg-primary); background: var(--hg-hover);
      box-shadow: 0 0 0 3px var(--hg-ring);
    }
    .dash-tile strong { font-size: 0.98rem; }
    .dash-tile span { font-size: 0.78rem; color: var(--hg-text-secondary); }
    .preview-shell {
      margin-top: 12px; border: 1px solid var(--hg-divider); border-radius: 16px;
      background: var(--hg-card); overflow: hidden;
    }
    .preview-toolbar {
      display: flex; gap: 8px; flex-wrap: wrap; align-items: center;
      padding: 12px 14px; border-bottom: 1px solid var(--hg-divider);
      background: var(--hg-bg-secondary);
    }
    .preview-toolbar .title { font-weight: 600; color: var(--hg-text); }
    .view-tabs {
      display: flex; gap: 6px; flex-wrap: wrap; padding: 10px 12px;
      border-bottom: 1px solid var(--hg-divider);
    }
    .view-tab {
      border: 1px solid var(--hg-divider); background: var(--hg-card); color: var(--hg-text);
      border-radius: 999px; padding: 7px 12px; font: inherit; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .view-tab:hover { border-color: var(--hg-primary); background: var(--hg-hover); }
    .view-tab.active {
      background: var(--hg-primary); color: var(--hg-on-primary); border-color: transparent;
    }
    .view-tab.selected-target { box-shadow: 0 0 0 2px var(--hg-ring); }
    .preview-canvas { padding: 14px; max-height: 520px; overflow: auto; }
    .preview-view-frame {
      border: 2px dashed transparent; border-radius: 16px; padding: 8px;
      transition: border-color 0.15s ease, background 0.15s ease;
    }
    .preview-view-frame:hover, .preview-view-frame.hot {
      border-color: color-mix(in srgb, var(--hg-primary) 45%, transparent);
      background: var(--hg-hover);
    }
    .preview-view-frame.selected {
      border-style: solid; border-color: var(--hg-primary); background: var(--hg-hover);
    }
    .preview-view-hit {
      display: flex; justify-content: space-between; align-items: center; gap: 8px;
      width: 100%; border: 0; background: transparent; font: inherit; color: inherit;
      cursor: pointer; padding: 4px 6px 10px; text-align: left;
    }
    .preview-view-hit .hint { font-size: 0.75rem; color: var(--hg-text-secondary); }
    .section-grid {
      display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 12px;
    }
    .preview-section {
      border: 1px solid var(--hg-divider); border-radius: 14px; padding: 10px;
      background: var(--hg-bg-secondary); cursor: pointer;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
    }
    .preview-section:hover, .preview-section.hot {
      border-color: var(--hg-primary); box-shadow: 0 0 0 3px var(--hg-ring);
      transform: translateY(-1px);
    }
    .preview-section.selected {
      border-color: var(--hg-primary); box-shadow: 0 0 0 3px var(--hg-ring);
    }
    .preview-section-head {
      display: flex; justify-content: space-between; gap: 8px; align-items: center;
      margin-bottom: 8px; font-size: 0.78rem; color: var(--hg-text-secondary);
      text-transform: uppercase; letter-spacing: 0.05em;
    }
    .preview-cards { display: grid; gap: 8px; }
    .preview-card {
      display: grid; grid-template-columns: 28px 1fr; gap: 10px; align-items: start;
      text-align: left; width: 100%; border: 1px solid var(--hg-divider); border-radius: 12px;
      padding: 10px 12px; background: var(--hg-card); cursor: pointer; font: inherit;
      color: var(--hg-text);
      transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.12s ease;
    }
    .preview-card:hover, .preview-card.hot {
      border-color: var(--hg-primary); box-shadow: 0 0 0 3px var(--hg-ring);
      transform: translateY(-1px);
    }
    .preview-card.selected {
      border-color: var(--hg-primary); background: var(--hg-hover);
      box-shadow: 0 0 0 3px var(--hg-ring);
    }
    .preview-card strong { display: block; font-size: 0.92rem; color: var(--hg-text); }
    .preview-card .snip {
      display: block; margin-top: 3px; font-size: 0.78rem; color: var(--hg-text-secondary); line-height: 1.35;
    }
    .preview-card .meta {
      display: block; margin-top: 4px; font-size: 0.7rem; color: var(--hg-text-secondary);
    }
    .preview-empty { padding: 28px; text-align: center; color: var(--hg-text-secondary); }
    .vis-pill {
      font-size: 0.65rem; padding: 2px 7px; border-radius: 999px;
      background: color-mix(in srgb, var(--hg-warning) 18%, transparent); color: var(--hg-warning);
    }
    .bind-sheet {
      margin-top: 14px; border: 1px solid color-mix(in srgb, var(--hg-primary) 30%, var(--hg-divider));
      border-radius: 16px; background: var(--hg-card); padding: 16px 16px 14px;
      box-shadow: 0 8px 24px color-mix(in srgb, var(--hg-text) 8%, transparent);
    }
    .bind-sheet h3 {
      margin: 0 0 4px; font-family: var(--hg-font-display); font-size: 1.25rem;
      color: var(--hg-text); font-weight: 500;
    }
    .bind-sheet h4 {
      margin: 0 0 8px; font-family: var(--hg-font-display); font-size: 1.05rem;
      color: var(--hg-text); font-weight: 500; line-height: 1.3;
    }
    .bind-sheet .target-line {
      font-size: 0.88rem; color: var(--hg-text-secondary); margin: 0 0 14px; line-height: 1.4;
    }
    .group-chip-grid { display: flex; flex-wrap: wrap; gap: 8px; }
    .group-chip {
      display: inline-flex; align-items: center; gap: 8px;
      border: 1px solid var(--hg-divider); border-radius: 999px; padding: 8px 14px;
      background: var(--hg-card); cursor: pointer; font: inherit; color: var(--hg-text);
      transition: border-color 0.15s ease, background 0.15s ease, box-shadow 0.15s ease;
    }
    .group-chip:hover { border-color: var(--hg-primary); background: var(--hg-hover); }
    .group-chip.on {
      border-color: var(--hg-primary); background: var(--hg-hover-strong);
      box-shadow: 0 0 0 3px var(--hg-ring); color: var(--hg-text); font-weight: 600;
    }
    .group-chip.warn.on {
      border-color: var(--hg-warning);
      background: color-mix(in srgb, var(--hg-warning) 16%, transparent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--hg-warning) 22%, transparent);
      color: var(--hg-warning);
    }
    .group-chip .dot {
      width: 8px; height: 8px; border-radius: 50%; background: var(--hg-divider);
    }
    .group-chip.on .dot { background: var(--hg-primary); }
    .group-chip.warn.on .dot { background: var(--hg-warning); }
    .add-member-filters {
      display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px;
    }
    .add-member-filters .group-chip {
      padding: 6px 12px; font-size: 0.85rem;
    }
    details.exclude-block {
      margin: 12px 0 4px; border-top: 1px dashed var(--hg-divider); padding-top: 10px;
    }
    details.exclude-block > summary {
      cursor: pointer; color: var(--hg-text-secondary); font-size: 0.88rem; list-style: none;
    }
    details.exclude-block > summary::-webkit-details-marker { display: none; }
    details.exclude-toggle {
      margin: 14px 0 4px;
    }
    details.exclude-toggle > summary {
      list-style: none;
      display: inline-flex; align-items: center; gap: 8px;
      font: inherit; cursor: pointer; user-select: none;
      border: 1px solid var(--hg-divider); border-radius: 999px;
      padding: 9px 16px; background: transparent; color: var(--hg-text);
    }
    details.exclude-toggle > summary::-webkit-details-marker { display: none; }
    details.exclude-toggle > summary::before {
      content: "";
      width: 0.45em; height: 0.45em;
      border-right: 2px solid var(--hg-text-secondary);
      border-bottom: 2px solid var(--hg-text-secondary);
      transform: rotate(-45deg);
      transition: transform 0.15s ease;
    }
    details.exclude-toggle[open] > summary {
      background: var(--hg-hover);
      border-color: color-mix(in srgb, var(--hg-warning) 40%, var(--hg-divider));
    }
    details.exclude-toggle[open] > summary::before {
      transform: rotate(45deg);
    }
    details.exclude-toggle > summary:hover {
      background: var(--hg-hover);
    }
    code {
      font-family: var(--ha-font-family-code, ui-monospace, SFMono-Regular, Menlo, monospace);
      font-size: 0.9em;
    }
    .pill.multi-site {
      background: color-mix(in srgb, var(--hg-primary) 16%, transparent);
      color: var(--hg-primary);
      gap: 4px;
    }
    .pill.multi-site ha-icon { --mdc-icon-size: 14px; width: 14px; height: 14px; }
    .pill.diverged {
      background: color-mix(in srgb, var(--hg-warning) 22%, transparent);
      color: var(--hg-warning);
    }
    .pill.local-only {
      background: color-mix(in srgb, var(--hg-warning) 18%, transparent);
      color: var(--hg-text);
      font-size: 0.75rem;
    }
    .pill.oidc {
      background: color-mix(in srgb, var(--hg-primary) 12%, transparent);
      font-size: 0.75rem;
    }
    .sync-warn {
      margin: 0 0 14px;
      padding: 12px 14px;
      border-radius: var(--hg-radius);
      border: 1px solid color-mix(in srgb, var(--hg-warning) 45%, var(--hg-divider));
      background: color-mix(in srgb, var(--hg-warning) 12%, transparent);
      color: var(--hg-text);
      font-size: 0.9rem;
      line-height: 1.4;
    }
    .site-form {
      display: grid;
      gap: 12px;
      margin-bottom: 16px;
    }
    .site-form .row-2 {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 12px;
    }
    @media (max-width: 700px) {
      .site-form .row-2 { grid-template-columns: 1fr; }
    }
    .peer-card {
      border: 1px solid var(--hg-divider);
      border-radius: var(--hg-radius);
      padding: 12px;
      margin-bottom: 10px;
      background: var(--hg-card);
    }
    .peer-card .toolbar { margin-top: 8px; }
    .link-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      padding: 10px 0;
      border-bottom: 1px solid var(--hg-divider);
    }
    .link-row:last-child { border-bottom: 0; }
    .toggle-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin: 8px 0 14px;
    }
  `;

  constructor() {
    super();
    this._view = "groups";
    this._data = null;
    this._error = "";
    this._selectedGroupId = null;
    this._draft = null;
    this._bindingDraft = null;
    this._busy = false;
    this._expandedNested = {};
    this._unsub = null;
    this._groupIdManual = false;
    this._iconFilter = "";
    this._iconPickerOpen = false;
    this._iconCatalogReady = false;
    this._iconCatalogCount = 0;
    this._iconCatalogError = false;
    this._nodes = [];
    this._previewTree = [];
    this._nodesBusy = false;
    this._pickerStep = "closed"; // closed | dashboards | preview | groups
    this._previewViewIndex = 0;
    this._hoverKey = "";
    this._selectedNodeLabel = "";
    this._selectedNodeSubtitle = "";
    this._selectedNodeKey = "";
    this._advancedLocatorOpen = false;
    this._excludeOpen = false;
    this._userSearch = "";
    this._addMemberFilter = { users: true, groups: true };
    this._auditDashboard = "";
    this._auditBusy = false;
    this._auditReport = null;
    this._auditExpanded = {};
    this._refreshAuditAfterSave = false;
    this._clipStatus = "";
    this._clipStatusTimer = null;
    this._pasteOpen = false;
    this._pasteDraft = "";
    this._overlapPrompt = null;
    this._memberSaveSeq = 0;
    this._memberSavePromise = null;
    this._groupsSort = this._readSortPref("groups", "name");
    this._bindingsSort = this._readSortPref("bindings", "element");
    this._auditSort = this._readSortPref("audit", "element");
    this._groupsKindFilter = this._readGroupsKindFilter();
    this._migrationChoices = {};
    this._migrationDismissed = this._readMigrationDismissed();
    this._userAddPrompt = null;
    this._bindShowRoles = this._readBindShowRoles();
    this._bindRoleAckPrompt = null;
    this._changeKindPrompt = null;
    this._advancedGroupOpen = false;
    this._siteSyncDraft = null;
    this._siteSyncSection = "setup";
    this._matchDraft = { local_user_id: "", remote_site_id: "", remote_user_id: "", label: "" };
    this._proposeResult = null;
    this._proposeRemoteSite = "";
    this._proposeRemoteUsersJson = "";
  }

  connectedCallback() {
    super.connectedCallback();
    this._ensureSub();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._dropSub();
  }

  updated(changed) {
    if (changed.has("hass")) this._ensureSub();
  }

  _ensureSub() {
    if (!this.hass || this._unsub) return;
    this._unsub = this.hass.connection.subscribeMessage(
      (ev) => {
        if (ev && ev.event === "snapshot") {
          this._data = ev;
          this._error = "";
          void this._enrichBindingBreadcrumbs();
        }
      },
      { type: `${DOMAIN}/subscribe` }
    );
  }

  _dropSub() {
    const pending = this._unsub;
    this._unsub = null;
    if (pending) Promise.resolve(pending).then((u) => u && u());
  }

  async _call(type, payload = {}) {
    this._busy = true;
    this._error = "";
    try {
      const result = await this.hass.connection.sendMessagePromise({
        type: `${DOMAIN}/${type}`,
        ...payload,
      });
      const snap = result?.snapshot && (result.snapshot.groups || result.snapshot.users)
        ? result.snapshot
        : result;
      if (snap && (snap.groups || snap.users || snap.site_sync)) {
        this._data = snap;
        this._siteSyncDraft = null;
        void this._enrichBindingBreadcrumbs();
      }
      return result;
    } catch (err) {
      this._error = err?.message || String(err);
      throw err;
    } finally {
      this._busy = false;
    }
  }

  get _groups() {
    return this._data?.groups || [];
  }

  get _users() {
    return this._data?.users || [];
  }

  get _siteSync() {
    return this._data?.site_sync || {
      enabled: false,
      local_site_id: "",
      hub_site_id: "",
      transport: "tailscale",
      peers: [],
      person_links: [],
      synced_roles: {},
      drive: { enabled: false, folder_path: "" },
    };
  }

  get _siteSyncIsHub() {
    return !!this._data?.site_sync_is_hub;
  }

  get _bindings() {
    return this._data?.bindings || [];
  }

  get _dashboards() {
    return this._data?.dashboards || [];
  }

  get _options() {
    return this._data?.options || {};
  }

  get _selectedGroup() {
    return this._groups.find((g) => g.id === this._selectedGroupId) || null;
  }

  _readSortPref(tableKey, defaultCol, defaultDir = "asc") {
    try {
      const raw = sessionStorage.getItem(SORT_PREF_PREFIX + tableKey);
      if (!raw) return { col: defaultCol, dir: defaultDir };
      const parsed = JSON.parse(raw);
      if (
        parsed
        && typeof parsed.col === "string"
        && (parsed.dir === "asc" || parsed.dir === "desc")
      ) {
        return { col: parsed.col, dir: parsed.dir };
      }
    } catch {
      /* ignore quota / private mode */
    }
    return { col: defaultCol, dir: defaultDir };
  }

  _writeSortPref(tableKey, col, dir) {
    try {
      sessionStorage.setItem(
        SORT_PREF_PREFIX + tableKey,
        JSON.stringify({ col, dir })
      );
    } catch {
      /* ignore */
    }
  }

  /**
   * Toggle sort for a table column. Same column flips asc/desc; new column
   * starts ascending. Prefs persist in sessionStorage for the tab session.
   */
  _toggleTableSort(tableKey, col) {
    const prop = `_${tableKey}Sort`;
    const cur = this[prop] || { col, dir: "asc" };
    const next =
      cur.col === col
        ? { col, dir: cur.dir === "asc" ? "desc" : "asc" }
        : { col, dir: "asc" };
    this[prop] = next;
    this._writeSortPref(tableKey, next.col, next.dir);
  }

  _renderSortTh(tableKey, col, label) {
    const sort = this[`_${tableKey}Sort`] || { col: "", dir: "asc" };
    const active = sort.col === col;
    const aria = active
      ? (sort.dir === "asc" ? "ascending" : "descending")
      : "none";
    // Always show an indicator so every sortable header matches Element
    // (inactive columns use a muted ↕; active uses ↑/↓).
    const ind = active ? (sort.dir === "asc" ? "↑" : "↓") : "↕";
    return html`
      <th
        class="sortable ${active ? "sorted" : ""}"
        aria-sort=${aria}
        title="Click to sort"
        @click=${() => this._toggleTableSort(tableKey, col)}
        @keydown=${(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            this._toggleTableSort(tableKey, col);
          }
        }}
        tabindex="0"
      >
        <span class="sort-label">${label}</span>
        <span class="sort-ind" aria-hidden="true">${ind}</span>
      </th>
    `;
  }

  _compareSortValues(a, b, dir) {
    const mul = dir === "desc" ? -1 : 1;
    if (a == null && b == null) return 0;
    if (a == null) return 1 * mul;
    if (b == null) return -1 * mul;
    if (typeof a === "number" && typeof b === "number") {
      return (a - b) * mul;
    }
    return String(a).localeCompare(String(b), undefined, { sensitivity: "base" }) * mul;
  }

  _readGroupsKindFilter() {
    try {
      const raw = sessionStorage.getItem(GROUPS_FILTER_PREF);
      if (raw === "permission" || raw === "all" || raw === "role") return raw;
    } catch {
      /* ignore */
    }
    return GROUP_KIND_ROLE;
  }

  _setGroupsKindFilter(filter) {
    const next =
      filter === "permission" || filter === "all" || filter === "role"
        ? filter
        : GROUP_KIND_ROLE;
    this._groupsKindFilter = next;
    try {
      sessionStorage.setItem(GROUPS_FILTER_PREF, next);
    } catch {
      /* ignore */
    }
  }

  _readMigrationDismissed() {
    try {
      return sessionStorage.getItem(MIGRATION_DISMISS_PREF) === "1";
    } catch {
      return false;
    }
  }

  _setMigrationDismissed(value) {
    this._migrationDismissed = !!value;
    try {
      sessionStorage.setItem(MIGRATION_DISMISS_PREF, value ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  _readBindShowRoles() {
    try {
      return sessionStorage.getItem(BIND_SHOW_ROLES_PREF) === "1";
    } catch {
      return false;
    }
  }

  _setBindShowRoles(value) {
    this._bindShowRoles = !!value;
    try {
      sessionStorage.setItem(BIND_SHOW_ROLES_PREF, value ? "1" : "0");
    } catch {
      /* ignore */
    }
  }

  _normalizeKind(kind) {
    if (kind === GROUP_KIND_ROLE || kind === GROUP_KIND_PERMISSION) return kind;
    if (kind === "access" || kind === "access_group") return GROUP_KIND_PERMISSION;
    return null;
  }

  _kindLabel(kind, { shortLabel = false } = {}) {
    const k = this._normalizeKind(kind);
    if (k === GROUP_KIND_ROLE) return "Role";
    if (k === GROUP_KIND_PERMISSION) return shortLabel ? "Access" : "Access group";
    return "Needs type";
  }

  _kindIcon(kind) {
    const k = this._normalizeKind(kind);
    if (k === GROUP_KIND_ROLE) return "mdi:badge-account";
    if (k === GROUP_KIND_PERMISSION) return "mdi:shield-key";
    return "mdi:help-circle-outline";
  }

  _defaultIconForKind(kind) {
    const k = this._normalizeKind(kind);
    if (k === GROUP_KIND_ROLE) return "mdi:badge-account";
    if (k === GROUP_KIND_PERMISSION) return "mdi:shield-key";
    return "mdi:account-group";
  }

  /** Match backend membership.sanitize_object_id_part (HA object_id safe). */
  _sanitizeObjectIdPart(value) {
    return String(value || "").trim().toLowerCase().replace(/-/g, "_");
  }

  _sensorEntityId(group) {
    if (!group) return "";
    if (group.sensor_entity_id) return group.sensor_entity_id;
    const kind = this._normalizeKind(group.kind);
    const infix =
      kind === GROUP_KIND_ROLE
        ? "role_"
        : kind === GROUP_KIND_PERMISSION
          ? "access_"
          : "";
    // Storage group ids may contain hyphens; HA object_ids cannot.
    return `sensor.vizgroups_${infix}${this._sanitizeObjectIdPart(group.id)}`;
  }

  _renderKindChip(kind, { setType = false } = {}) {
    const k = this._normalizeKind(kind);
    const cls =
      k === GROUP_KIND_ROLE
        ? "kind-role"
        : k === GROUP_KIND_PERMISSION
          ? "kind-access"
          : "kind-untyped";
    const label = setType && !k ? "Set type" : this._kindLabel(k, { shortLabel: true });
    return html`
      <span class="pill ${cls}">
        ${this._renderHaIcon(this._kindIcon(k))}
        ${label}
      </span>
    `;
  }

  _groupMatchesKindFilter(group, filter = this._groupsKindFilter) {
    const kind = this._normalizeKind(group?.kind);
    if (filter === "all") return true;
    if (filter === GROUP_KIND_PERMISSION) {
      return kind === GROUP_KIND_PERMISSION || kind == null;
    }
    // Default / Roles: roles + untyped (so migration items stay visible).
    return kind === GROUP_KIND_ROLE || kind == null;
  }

  _sortedGroups() {
    const { dir } = this._groupsSort || { col: "name", dir: "asc" };
    const rows = this._groups.filter((g) => this._groupMatchesKindFilter(g));
    rows.sort((a, b) => {
      const av = String(a?.name || a?.id || "").toLowerCase();
      const bv = String(b?.name || b?.id || "").toLowerCase();
      return this._compareSortValues(av, bv, dir);
    });
    return rows;
  }

  _untypedGroups() {
    return this._groups.filter((g) => this._normalizeKind(g.kind) == null);
  }

  _suggestKind(group) {
    const bound = this._bindings.some((b) => {
      const include = b.expression?.include || [];
      const exclude = b.expression?.exclude || [];
      return include.includes(group.id) || exclude.includes(group.id);
    });
    if (bound) return GROUP_KIND_PERMISSION;
    const members = this._membersFromGroup(group);
    const hasNested = members.some((m) => m.type === "group");
    const hasUsers = members.some((m) => m.type === "user");
    if (hasUsers && !hasNested && !bound) return GROUP_KIND_ROLE;
    if (hasNested) return GROUP_KIND_PERMISSION;
    return null;
  }

  _bindingPickerGroups() {
    const showRoles = !!this._bindShowRoles;
    return this._groups.filter((g) => {
      const kind = this._normalizeKind(g.kind);
      if (kind === GROUP_KIND_PERMISSION) return true;
      if (kind == null) return true; // untyped during migration
      if (kind === GROUP_KIND_ROLE) return showRoles;
      return false;
    });
  }

  _bindingSortValue(b, col) {
    if (col === "dashboard") {
      return this._dashboardTitle(b.dashboard_url_path).toLowerCase();
    }
    if (col === "status") {
      // OK before stale when ascending
      return b.stale ? 1 : 0;
    }
    // element (default)
    return this._displayLabel(b.label || b.id || "").toLowerCase();
  }

  _sortedBindings() {
    const { col, dir } = this._bindingsSort || { col: "element", dir: "asc" };
    const rows = [...this._bindings];
    rows.sort((a, b) => {
      const primary = this._compareSortValues(
        this._bindingSortValue(a, col),
        this._bindingSortValue(b, col),
        dir
      );
      if (primary !== 0) return primary;
      // Stable tie-break by element label so Status/Dashboard clicks still
      // visibly reorder when many rows share the same primary value.
      return this._compareSortValues(
        this._bindingSortValue(a, "element"),
        this._bindingSortValue(b, "element"),
        "asc"
      );
    });
    return rows;
  }

  _auditSortValue(row, col) {
    if (col === "source") {
      return row.status === "managed" ? "viz groups" : "manual dashboard config";
    }
    // element (default)
    return this._displayLabel(row.label || "").toLowerCase();
  }

  _sortedAuditRows(rows) {
    const { col, dir } = this._auditSort || { col: "element", dir: "asc" };
    const sorted = [...(rows || [])];
    sorted.sort((a, b) => {
      const primary = this._compareSortValues(
        this._auditSortValue(a, col),
        this._auditSortValue(b, col),
        dir
      );
      if (primary !== 0) return primary;
      return this._compareSortValues(
        this._auditSortValue(a, "element"),
        this._auditSortValue(b, "element"),
        "asc"
      );
    });
    return sorted;
  }

  _locatorsMatch(a = {}, b = {}) {
    const kind = a.kind || b.kind || "card";
    if ((a.kind || "card") !== (b.kind || "card")) return false;
    const pathA = a.view_path || null;
    const pathB = b.view_path || null;
    if (pathA && pathB) {
      if (pathA !== pathB) return false;
    } else if (a.view_index !== b.view_index) {
      return false;
    }
    if (kind === "view") return true;
    if (a.section_index !== b.section_index) return false;
    if (kind === "section") return true;
    if (a.card_index !== b.card_index) return false;
    const nestA = (a.extra && a.extra.nested_path) || a.nested_path || [];
    const nestB = (b.extra && b.extra.nested_path) || b.nested_path || [];
    return JSON.stringify(nestA) === JSON.stringify(nestB);
  }

  async _enrichBindingBreadcrumbs() {
    const bindings = this._data?.bindings || [];
    const missing = bindings.filter((b) => !(b.breadcrumb && String(b.breadcrumb).trim()));
    if (!this.hass) return;
    if (!missing.length) {
      this.requestUpdate();
      return;
    }
    const byDash = {};
    for (const b of missing) {
      const path = b.dashboard_url_path || "lovelace";
      (byDash[path] || (byDash[path] = [])).push(b);
    }
    for (const [path, list] of Object.entries(byDash)) {
      let nodes = [];
      try {
        const res = await this.hass.connection.sendMessagePromise({
          type: `${DOMAIN}/dashboard_nodes`,
          dashboard_url_path: path,
        });
        nodes = res?.nodes || [];
      } catch (_err) {
        continue;
      }
      for (const b of list) {
        const match = nodes.find((n) => this._locatorsMatch(b.locator || {}, n.locator || {}));
        if (match?.breadcrumb) b.breadcrumb = match.breadcrumb;
      }
    }
    this.requestUpdate();
  }


  /** Prefer HA friendly_name when a label looks like domain.object_id. */
  _looksLikeEntityId(text = "") {
    const raw = String(text || "").trim();
    if (!raw || raw.includes(" ") || (raw.match(/\./g) || []).length !== 1) return false;
    const [domain, objectId] = raw.split(".");
    return !!(domain && objectId && /^[a-z0-9_]+$/i.test(domain) && /^[a-z0-9_]+$/i.test(objectId));
  }

  _entityFriendlyName(entityId) {
    const state = this.hass?.states?.[entityId];
    const name = state?.attributes?.friendly_name;
    return (typeof name === "string" && name.trim()) ? name.trim() : "";
  }

  _displayLabel(text = "") {
    const raw = String(text || "").trim();
    if (!raw) return raw;
    if (raw.includes(" › ")) {
      return raw.split(" › ").map((part) => this._displayLabel(part)).join(" › ");
    }
    if (this._looksLikeEntityId(raw)) {
      return this._entityFriendlyName(raw) || raw;
    }
    return raw;
  }

  /** Dashboard title from WS list_dashboards payload; fall back to url_path. */
  _dashboardTitle(urlPath) {
    const path = (!urlPath || urlPath === "default") ? "lovelace" : urlPath;
    const dash = this._dashboards.find((d) => d.url_path === path);
    if (dash?.title) return dash.title;
    if (path === "lovelace") return "Overview";
    return path;
  }

  /** Group friendly name; fall back to id when the group is missing. */
  _groupName(groupId) {
    const g = this._groups.find((x) => x.id === groupId);
    return g?.name || groupId;
  }

  /** Friendly user name; fall back to id. */
  _userName(userId) {
    const u = (this._users || []).find((x) => this._normId(x.id) === this._normId(userId));
    return u?.name || userId;
  }

  /**
   * Live effective users for the binding draft: ∪ or ∩ of include groups,
   * minus ∪ of exclude groups (mirrors backend effective_users).
   */
  _draftEffectiveUsers(draft = this._bindingDraft) {
    const includeIds = draft?.include || [];
    const excludeIds = draft?.exclude || [];
    if (!includeIds.length) return [];

    const mode = draft?.include_mode === "all" ? "all" : "any";
    let result = null;
    for (const gid of includeIds) {
      const members = new Set(this._effectiveUserIdsForGroup(gid));
      if (result == null) {
        result = members;
      } else if (mode === "all") {
        result = new Set([...result].filter((id) => members.has(id)));
      } else {
        for (const id of members) result.add(id);
      }
    }
    result = result || new Set();

    for (const gid of excludeIds) {
      for (const id of this._effectiveUserIdsForGroup(gid)) {
        result.delete(id);
      }
    }
    return [...result].sort((a, b) =>
      this._userName(a).localeCompare(this._userName(b), undefined, { sensitivity: "base" })
    );
  }

  _initials(name) {
    const parts = String(name || "?").trim().split(/\s+/).slice(0, 2);
    return parts.map((p) => p[0]?.toUpperCase() || "").join("") || "?";
  }

  /** Match backend models._slugify */
  _slugify(value) {
    const out = [];
    let prevDash = false;
    for (const ch of String(value || "").trim().toLowerCase()) {
      if (/[a-z0-9]/.test(ch)) {
        out.push(ch);
        prevDash = false;
      } else if (!prevDash) {
        out.push("-");
        prevDash = true;
      }
    }
    return out.join("").replace(/^-+|-+$/g, "");
  }

  _normalizeIcon(value) {
    const raw = String(value || "").trim();
    if (!raw) return "mdi:account-group";
    if (raw.startsWith("mdi:")) return raw;
    return `mdi:${raw.replace(/^mdi:/, "")}`;
  }

  _renderHaIcon(icon) {
    const name = this._normalizeIcon(icon);
    // ha-icon is provided by HA frontend when the panel is embedded.
    return html`<ha-icon .icon=${name}></ha-icon>`;
  }

  async _ensureIconCatalog() {
    if (this._iconCatalogReady && _mdiIconIndex) return;
    try {
      const index = await loadMdiIconIndex();
      this._iconCatalogCount = index.length;
      this._iconCatalogError = !_mdiIconFromHa;
      this._iconCatalogReady = true;
    } catch (_err) {
      this._iconCatalogCount = MDI_ICON_SUGGESTIONS.length;
      this._iconCatalogError = true;
      this._iconCatalogReady = true;
    }
  }

  _toggleIconPicker() {
    const next = !this._iconPickerOpen;
    this._iconPickerOpen = next;
    if (next) this._ensureIconCatalog();
  }

  /**
   * Search the full HA MDI catalog (name + keywords). Empty filter shows suggestions.
   * @returns {{ icons: string[], total: number, mode: string }}
   */
  _filteredIcons() {
    const q = String(this._iconFilter || "")
      .trim()
      .toLowerCase()
      .replace(/^mdi:/, "")
      .replace(/\s+/g, "-");
    const current = this._normalizeIcon(this._draft?.icon);
    const index = _mdiIconIndex;

    const withCurrent = (ids) => {
      if (!current || ids.includes(current)) return ids;
      return [current, ...ids];
    };

    if (!q) {
      const suggested = withCurrent([...MDI_ICON_SUGGESTIONS]);
      return {
        icons: suggested.slice(0, ICON_RESULT_LIMIT),
        total: suggested.length,
        mode: this._iconCatalogReady ? "suggest" : "loading",
      };
    }

    if (!index || !index.length) {
      const fallback = withCurrent(
        MDI_ICON_SUGGESTIONS.filter((icon) =>
          icon.toLowerCase().includes(q),
        ),
      );
      return {
        icons: fallback.slice(0, ICON_RESULT_LIMIT),
        total: fallback.length,
        mode: this._iconCatalogReady ? "search" : "loading",
      };
    }

    const ranked = [];
    for (const entry of index) {
      const name = entry.name.toLowerCase();
      const parts = name.split("-");
      const id = entry.id.toLowerCase();
      let rank = 0;
      if (parts.includes(q) || name === q) rank = 1;
      else if (entry.keywords.includes(q)) rank = 2;
      else if (id.includes(q) || name.includes(q)) rank = 3;
      else if (entry.keywords.some((word) => word.includes(q))) rank = 4;
      else if (entry.haystack.includes(q.replace(/-/g, " "))) rank = 5;
      if (rank) ranked.push({ id: entry.id, rank });
    }
    ranked.sort((a, b) => a.rank - b.rank || a.id.localeCompare(b.id));
    let ids = ranked.map((r) => r.id);
    if (current && !ids.includes(current) && current.toLowerCase().includes(q)) {
      ids = [current, ...ids];
    }
    return {
      icons: ids.slice(0, ICON_RESULT_LIMIT),
      total: ids.length,
      mode: "search",
    };
  }

  _onNameInput(e) {
    const name = e.target.value;
    const patch = { ...this._draft, name };
    if (!this._selectedGroupId && !this._groupIdManual) {
      patch.group_id = this._slugify(name);
    }
    this._draft = patch;
  }

  _onGroupIdInput(e) {
    this._groupIdManual = true;
    this._draft = { ...this._draft, group_id: e.target.value };
  }

  _normalizeDraftMembers(raw) {
    const out = [];
    const seenU = new Set();
    const seenG = new Set();
    for (const item of raw || []) {
      if (!item) continue;
      if (typeof item === "string") {
        const id = item.trim();
        if (!id || seenU.has(id)) continue;
        seenU.add(id);
        out.push({ type: "user", id });
        continue;
      }
      const type = item.type === "group" ? "group" : "user";
      const id = String(item.id || "").trim();
      if (!id) continue;
      if (type === "user") {
        if (seenU.has(id)) continue;
        seenU.add(id);
      } else {
        if (seenG.has(id)) continue;
        seenG.add(id);
      }
      out.push({ type, id });
    }
    return out;
  }

  _membersFromGroup(group) {
    if (!group) return [];
    if (Array.isArray(group.members) && group.members.length) {
      // Snapshot rows include enriched user/group objects with type.
      const typed = group.members
        .filter((m) => m && (m.type === "user" || m.type === "group") && m.id)
        .map((m) => ({ type: m.type, id: m.id }));
      if (typed.length) return this._normalizeDraftMembers(typed);
    }
    // Legacy fallback.
    const users = (group.member_user_ids || []).map((id) => ({ type: "user", id }));
    const groups = (group.member_group_ids || []).map((id) => ({ type: "group", id }));
    return this._normalizeDraftMembers([...users, ...groups]);
  }

  /**
   * Groups-list summary: Members column uses userCount + nestedGroupCount;
   * Nested groups column uses named nestedRows chips (kept separate).
   * Prefer effective user count when the backend provides it and it is at least
   * the direct count (covers users reached only via nesting).
   */
  _groupListMemberSummary(group) {
    const members = this._membersFromGroup(group);
    const directUsers = members.filter((m) => m.type === "user").length;
    const nestedFromMembers = members.filter((m) => m.type === "group");
    const nestedGroupCount = Math.max(
      nestedFromMembers.length,
      Array.isArray(group.nested_groups) ? group.nested_groups.length : 0,
      Array.isArray(group.member_group_ids) ? group.member_group_ids.length : 0,
    );
    let userCount = directUsers;
    if (typeof group.effective_user_count === "number") {
      userCount = Math.max(group.effective_user_count, directUsers);
    } else if (Array.isArray(group.effective_user_ids) && group.effective_user_ids.length) {
      userCount = Math.max(group.effective_user_ids.length, directUsers);
    } else if (!directUsers && Array.isArray(group.member_user_ids)) {
      userCount = group.member_user_ids.length;
    }
    const nestedRows = (Array.isArray(group.nested_groups) && group.nested_groups.length)
      ? group.nested_groups
      : nestedFromMembers;
    return { userCount, nestedGroupCount, nestedRows };
  }

  _openCreateGroup() {
    this._selectedGroupId = null;
    this._groupIdManual = false;
    this._iconFilter = "";
    this._iconPickerOpen = false;
    this._pasteOpen = false;
    this._pasteDraft = "";
    this._expandedNested = {};
    if (this._overlapPrompt) this._resolveNestOverlapChoice("cancel");
    if (this._userAddPrompt) this._resolveUserAddPrompt("cancel");
    // Create must choose Role vs Access before naming.
    this._draft = {
      name: "",
      group_id: "",
      description: "",
      icon: "mdi:account-group",
      kind: null,
      members: [],
      _creating: true,
    };
    this._userSearch = "";
    this._addMemberFilter = { users: true, groups: false };
    this._view = "editor";
  }

  _chooseCreateKind(kind) {
    const k = this._normalizeKind(kind);
    if (!k || !this._draft) return;
    this._draft = {
      ...this._draft,
      kind: k,
      icon: this._defaultIconForKind(k),
    };
    this._addMemberFilter =
      k === GROUP_KIND_ROLE
        ? { users: true, groups: false }
        : { users: false, groups: true };
    this._ensureIconCatalog();
  }

  _openEditGroup(group) {
    this._selectedGroupId = group.id;
    this._groupIdManual = true;
    this._iconFilter = "";
    this._iconPickerOpen = false;
    this._pasteOpen = false;
    this._pasteDraft = "";
    this._expandedNested = {};
    if (this._overlapPrompt) this._resolveNestOverlapChoice("cancel");
    if (this._userAddPrompt) this._resolveUserAddPrompt("cancel");
    const kind = this._normalizeKind(group.kind);
    this._draft = {
      name: group.name,
      group_id: group.id,
      description: group.description || "",
      icon: group.icon || this._defaultIconForKind(kind) || "mdi:account-group",
      kind,
      members: this._membersFromGroup(group),
      _creating: false,
    };
    this._userSearch = "";
    this._addMemberFilter =
      kind === GROUP_KIND_PERMISSION
        ? { users: false, groups: true }
        : { users: true, groups: kind !== GROUP_KIND_ROLE };
    this._view = "editor";
    this._ensureIconCatalog();
  }

  _toggleAddMemberFilter(kind) {
    const cur = this._addMemberFilter || { users: true, groups: true };
    const next = { ...cur, [kind]: !cur[kind] };
    // Keep at least one filter on so the column never goes blank by accident.
    if (!next.users && !next.groups) {
      next[kind] = true;
    }
    this._addMemberFilter = next;
  }

  _toggleNestedExpand(groupId) {
    const key = String(groupId || "");
    if (!key) return;
    this._expandedNested = {
      ...this._expandedNested,
      [key]: !this._expandedNested[key],
    };
  }

  async _addMember(userId) {
    if (!this._draft || !userId) return;
    const members = this._normalizeDraftMembers(this._draft.members || []);
    if (members.some((m) => m.type === "user" && m.id === userId)) return;
    const kind = this._normalizeKind(this._draft.kind);
    // Access groups: soft-warn before adding a direct user.
    if (kind === GROUP_KIND_PERMISSION) {
      if (this._userAddPrompt) return;
      const choice = await this._askUserAddPrompt(userId);
      if (choice !== "anyway") return;
    }
    this._draft = {
      ...this._draft,
      members: [...members, { type: "user", id: userId }],
    };
    void this._persistMembers({ successMsg: "Member added" });
  }

  _askUserAddPrompt(userId) {
    const u = (this._users || []).find((x) => x.id === userId);
    return new Promise((resolve) => {
      this._userAddPrompt = {
        userId,
        userName: u?.name || userId,
        resolve,
      };
    });
  }

  _resolveUserAddPrompt(choice) {
    const prompt = this._userAddPrompt;
    this._userAddPrompt = null;
    if (prompt && typeof prompt.resolve === "function") {
      prompt.resolve(choice);
    }
  }

  _renderUserAddPrompt() {
    const prompt = this._userAddPrompt;
    if (!prompt) return nothing;
    return html`
      <div class="overlap-modal-backdrop" role="presentation"
        @click=${(e) => {
          if (e.target === e.currentTarget) this._resolveUserAddPrompt("cancel");
        }}>
        <div class="overlap-modal" role="dialog" aria-modal="true"
          aria-labelledby="hg-user-add-title">
          <h3 id="hg-user-add-title">Prefer a Role</h3>
          <p>
            Access groups usually contain Roles (for example Teachers), not
            individual people. Adding ${prompt.userName} works, but the next
            person in the same job won’t get this visibility unless you add
            them again.
          </p>
          <div class="toolbar">
            <button type="button" class="btn btn-ghost"
              @click=${() => this._resolveUserAddPrompt("cancel")}>Cancel</button>
            <button type="button" class="btn btn-primary"
              @click=${() => this._resolveUserAddPrompt("anyway")}>Add anyway</button>
          </div>
        </div>
      </div>
    `;
  }

  /**
   * Normalize a user/group id for Set membership compares.
   * PR #25 missed trim + fell back to [] when effective_user_ids was empty,
   * so overlapping direct users never triggered the confirm.
   */
  _normId(id) {
    return String(id || "").trim();
  }

  /**
   * Effective HA user ids for a group: union of snapshot flatten and a local
   * members-tree walk (cycle-safe). Local walk covers stale/empty
   * ``effective_user_ids`` on the client snapshot.
   */
  _effectiveUserIdsForGroup(groupId, stack = new Set()) {
    const gid = this._normId(groupId);
    if (!gid || stack.has(gid)) return [];
    const group = (this._groups || []).find((g) => this._normId(g.id) === gid);
    if (!group) return [];

    const fromServer = Array.isArray(group.effective_user_ids)
      ? group.effective_user_ids.map((id) => this._normId(id)).filter(Boolean)
      : [];

    const next = new Set(stack);
    next.add(gid);
    const local = new Set();
    for (const m of this._membersFromGroup(group)) {
      if (m.type === "user") {
        const uid = this._normId(m.id);
        if (uid) local.add(uid);
        continue;
      }
      for (const uid of this._effectiveUserIdsForGroup(m.id, next)) {
        local.add(uid);
      }
    }
    return [...new Set([...fromServer, ...local])];
  }

  _directUserOverlapWithNested(members, nestedGroupId) {
    const nestedEffective = new Set(this._effectiveUserIdsForGroup(nestedGroupId));
    if (!nestedEffective.size) return [];
    return (members || [])
      .filter((m) => m && m.type === "user")
      .map((m) => this._normId(m.id))
      .filter((id) => id && nestedEffective.has(id));
  }

  _askNestOverlapChoice({ nestedName, overlapIds }) {
    const labels = overlapIds.map((id) => {
      const u = (this._users || []).find((x) => this._normId(x.id) === id);
      return u?.name || id;
    });
    return new Promise((resolve) => {
      this._overlapPrompt = {
        nestedName: nestedName || "nested group",
        overlapIds,
        labels,
        resolve,
      };
    });
  }

  _resolveNestOverlapChoice(choice) {
    const prompt = this._overlapPrompt;
    this._overlapPrompt = null;
    if (prompt && typeof prompt.resolve === "function") {
      prompt.resolve(choice);
    }
  }

  _renderOverlapPrompt() {
    const prompt = this._overlapPrompt;
    if (!prompt) return nothing;
    return html`
      <div class="overlap-modal-backdrop" role="presentation"
        @click=${(e) => {
          if (e.target === e.currentTarget) this._resolveNestOverlapChoice("cancel");
        }}>
        <div class="overlap-modal" role="dialog" aria-modal="true"
          aria-labelledby="hg-overlap-title">
          <h3 id="hg-overlap-title">Overlapping members</h3>
          <p>
            These users are already direct members and also belong to
            “${prompt.nestedName}”. Remove them from this group so they only
            inherit via the nested group?
          </p>
          <ul>
            ${(prompt.labels || []).map((name) => html`<li>${name}</li>`)}
          </ul>
          <div class="toolbar">
            <button type="button" class="btn btn-ghost"
              @click=${() => this._resolveNestOverlapChoice("cancel")}>Cancel</button>
            <button type="button" class="btn btn-ghost"
              @click=${() => this._resolveNestOverlapChoice("no")}>No — keep both</button>
            <button type="button" class="btn btn-primary"
              @click=${() => this._resolveNestOverlapChoice("yes")}>Yes — remove overlaps</button>
          </div>
        </div>
      </div>
    `;
  }

  async _addGroupMember(groupId) {
    if (!this._draft || !groupId) return;
    const draftKind = this._normalizeKind(this._draft.kind);
    // Roles are flat — users only.
    if (draftKind === GROUP_KIND_ROLE) {
      this._error = "Roles only include people. Nest Roles under an Access group instead.";
      return;
    }
    // Never nest a group inside itself.
    const selfId = this._selectedGroupId || this._draft.group_id;
    if (this._normId(groupId) === this._normId(selfId)) return;
    const members = this._normalizeDraftMembers(this._draft.members || []);
    if (members.some((m) => m.type === "group" && this._normId(m.id) === this._normId(groupId))) {
      return;
    }
    // Don't stack prompts if one is already open.
    if (this._overlapPrompt) return;

    const nested = (this._groups || []).find(
      (g) => this._normId(g.id) === this._normId(groupId)
    );
    const nestedKind = this._normalizeKind(nested?.kind);
    // Access groups prefer nesting Roles; nesting Access is allowed but secondary.
    if (
      draftKind === GROUP_KIND_PERMISSION
      && nestedKind === GROUP_KIND_PERMISSION
    ) {
      // Soft allow — no block.
    }
    const overlap = this._directUserOverlapWithNested(members, groupId);

    let next = [...members, { type: "group", id: this._normId(groupId) }];
    if (overlap.length) {
      const choice = await this._askNestOverlapChoice({
        nestedName: nested?.name || groupId,
        overlapIds: overlap,
      });
      if (choice === "cancel") return;
      if (choice === "yes") {
        const drop = new Set(overlap);
        next = next.filter(
          (m) => !(m.type === "user" && drop.has(this._normId(m.id)))
        );
      }
      // choice === "no" → keep overlapping direct users and still add the nest
    }

    this._draft = {
      ...this._draft,
      members: next,
    };
    void this._persistMembers({ successMsg: "Group added" });
  }

  _removeMember(memberOrUserId, type = "user") {
    if (!this._draft) return;
    const id = typeof memberOrUserId === "object"
      ? memberOrUserId?.id
      : memberOrUserId;
    const mtype = typeof memberOrUserId === "object"
      ? (memberOrUserId?.type || type)
      : type;
    if (!id) return;
    const before = this._normalizeDraftMembers(this._draft.members || []);
    const next = before.filter((m) => !(m.type === mtype && m.id === id));
    if (next.length === before.length) return;
    this._draft = { ...this._draft, members: next };
    void this._persistMembers({
      successMsg: mtype === "group" ? "Group removed" : "Member removed",
    });
  }

  /**
   * Persist membership for an existing group immediately (no full-panel busy).
   * Uses saved group details so unsaved name/description/icon edits stay draft-only.
   * New (unsaved) groups stay local until Save.
   */
  async _persistMembers({ successMsg = "Members saved" } = {}) {
    const groupId = this._selectedGroupId;
    if (!groupId || !this._draft) return false;
    // Full Save owns the write — skip to avoid racing / double-saving.
    if (this._busy) return false;

    const existing = this._groups.find((g) => g.id === groupId);
    if (!existing) return false;

    const seq = ++this._memberSaveSeq;
    let members = this._normalizeDraftMembers(this._draft.members || []);
    const draftKind = this._normalizeKind(this._draft.kind) || this._normalizeKind(existing.kind);
    if (draftKind === GROUP_KIND_ROLE) {
      members = members.filter((m) => m.type === "user");
    }
    const run = (async () => {
      try {
        const payload = {
          type: `${DOMAIN}/save_group`,
          name: existing.name,
          group_id: groupId,
          previous_group_id: groupId,
          description: existing.description || "",
          icon: existing.icon || "mdi:account-group",
          members,
        };
        if (draftKind) payload.kind = draftKind;
        const result = await this.hass.connection.sendMessagePromise(payload);
        if (seq !== this._memberSaveSeq) return false;
        if (result && (result.groups || result.users)) this._data = result;
        this._error = "";
        this._setClipStatus(successMsg);
        return true;
      } catch (err) {
        if (seq !== this._memberSaveSeq) return false;
        this._error = err?.message || String(err);
        this._setClipStatus("Could not save members");
        // Revert membership to last known saved snapshot; keep detail draft edits.
        const saved = (this._data?.groups || []).find((g) => g.id === groupId);
        if (saved && this._draft && this._selectedGroupId === groupId) {
          this._draft = {
            ...this._draft,
            members: this._membersFromGroup(saved),
          };
        }
        return false;
      }
    })();
    this._memberSavePromise = run;
    try {
      return await run;
    } finally {
      if (this._memberSavePromise === run) this._memberSavePromise = null;
    }
  }


  _setClipStatus(msg) {
    this._clipStatus = msg || "";
    if (this._clipStatusTimer) clearTimeout(this._clipStatusTimer);
    if (!msg) return;
    this._clipStatusTimer = setTimeout(() => {
      this._clipStatus = "";
      this.requestUpdate();
    }, 2200);
  }

  _parseUserIdsFromText(text) {
    let raw = String(text || "").trim();
    if (!raw) return [];
    if ((raw.startsWith("[") && raw.endsWith("]")) || (raw.startsWith("{") && raw.endsWith("}"))) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          raw = parsed.map((x) => (typeof x === "string" ? x : x?.id || "")).join("\n");
        } else if (parsed && typeof parsed === "object") {
          const arr = parsed.ids || parsed.users || parsed.member_user_ids || [];
          if (Array.isArray(arr)) {
            raw = arr.map((x) => (typeof x === "string" ? x : x?.id || "")).join("\n");
          }
        }
      } catch (_e) {
        /* fall through to delimiter parse */
      }
    }
    const out = [];
    const seen = new Set();
    for (const part of raw.split(/[\s,;]+/)) {
      const id = part.trim().replace(/^["']|["']$/g, "");
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  async _copyAuditUserIds(userIds) {
    const ids = (userIds || []).filter(Boolean);
    if (!ids.length) {
      this._setClipStatus("Nothing to copy");
      return;
    }
    const text = ids.join("\n");
    const fallbackCopy = () => {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    };
    try {
      let ok = false;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch (_err) {
        ok = false;
      }
      if (!ok) ok = fallbackCopy();
      if (!ok) {
        // Last resort: show prompt so user can copy manually in WebView.
        window.prompt("Copy these user IDs:", text);
      }
      this._setClipStatus(`Copied ${ids.length} ID${ids.length === 1 ? "" : "s"}`);
    } catch (err) {
      this._error = err?.message || "Could not copy user IDs";
    }
  }

  async _readClipboardText() {
    try {
      if (navigator.clipboard?.readText) {
        return await navigator.clipboard.readText();
      }
    } catch (_err) {
      /* HA WebView / insecure context often blocks clipboard read */
    }
    return "";
  }

  _applyMemberIdsFromText(text) {
    if (!this._draft) return 0;
    const ids = this._parseUserIdsFromText(text);
    if (!ids.length) return 0;
    const members = this._normalizeDraftMembers(this._draft.members || []);
    const have = new Set(members.filter((m) => m.type === "user").map((m) => m.id));
    let added = 0;
    for (const id of ids) {
      if (!have.has(id)) {
        members.push({ type: "user", id });
        have.add(id);
        added += 1;
      }
    }
    this._draft = { ...this._draft, members };
    if (added) {
      void this._persistMembers({
        successMsg: `Added ${added} member${added === 1 ? "" : "s"}`,
      });
    }
    return added;
  }

  async _openPasteBox(prefill = "") {
    this._pasteDraft = prefill || "";
    this._pasteOpen = true;
    this._setClipStatus("Paste IDs into the box, then Apply");
    await this.updateComplete;
    const ta = this.renderRoot?.querySelector?.("#hg-paste-ids");
    if (ta) {
      ta.focus();
      ta.select();
    }
  }

  async _pasteGroupMembers() {
    if (!this._draft) return;
    this._error = "";

    // 1) Silent clipboard read when the browser allows it.
    const clip = (await this._readClipboardText()).trim();
    if (clip && this._parseUserIdsFromText(clip).length) {
      const added = this._applyMemberIdsFromText(clip);
      this._pasteOpen = false;
      this._pasteDraft = "";
      this._setClipStatus(
        added
          ? `Selected ${added} user${added === 1 ? "" : "s"}`
          : "Already selected",
      );
      return;
    }

    // 2) window.prompt — quick path in some Companion WebViews.
    let prompted;
    let promptOk = true;
    try {
      prompted = window.prompt(
        "Paste Home Assistant user IDs (one per line, or comma-separated). Leave blank and OK for the paste box.",
        clip || this._pasteDraft || "",
      );
    } catch (_err) {
      promptOk = false;
      prompted = null;
    }
    if (promptOk && prompted === null) {
      // User cancelled — do not force the textarea.
      return;
    }
    if (typeof prompted === "string" && prompted.trim()) {
      const ids = this._parseUserIdsFromText(prompted);
      if (!ids.length) {
        this._setClipStatus("No user IDs found");
        await this._openPasteBox(prompted);
        return;
      }
      const added = this._applyMemberIdsFromText(prompted);
      this._pasteOpen = false;
      this._pasteDraft = "";
      this._setClipStatus(
        added
          ? `Selected ${added} user${added === 1 ? "" : "s"}`
          : "Already selected",
      );
      return;
    }

    // 3) Textarea — native long-press/Ctrl+V paste works in HA WebView.
    await this._openPasteBox(clip || this._pasteDraft || "");
  }

  _applyPasteMembers() {
    if (!this._draft) return;
    const text = this._pasteDraft || "";
    const ids = this._parseUserIdsFromText(text);
    if (!ids.length) {
      this._setClipStatus("No user IDs found");
      return;
    }
    const added = this._applyMemberIdsFromText(text);
    this._pasteOpen = false;
    this._pasteDraft = "";
    this._error = "";
    this._setClipStatus(
      added
        ? `Selected ${added} user${added === 1 ? "" : "s"}`
        : "Already selected",
    );
  }

  _cancelPasteMembers() {
    this._pasteOpen = false;
    this._pasteDraft = "";
  }

  _pickIcon(icon) {
    this._draft = { ...this._draft, icon: this._normalizeIcon(icon) };
    this._iconFilter = "";
  }

  async _saveGroup() {
    const kind = this._normalizeKind(this._draft?.kind);
    if (!kind) {
      this._error = "Choose Role or Access before saving";
      return;
    }
    if (!this._draft?.name?.trim()) {
      this._error = "Group name is required";
      return;
    }
    const groupId =
      this._draft.group_id?.trim() ||
      this._slugify(this._draft.name) ||
      undefined;
    if (!groupId) {
      this._error = "Group ID is required";
      return;
    }
    // Access → Role hard guard (UI + backend). Use selected id when renaming.
    if (kind === GROUP_KIND_ROLE) {
      const checkId = this._selectedGroupId || groupId;
      const used = this._bindingsUsingGroup(checkId);
      if (used.length) {
        this._error = this._accessToRoleBlockMessage(used);
        return;
      }
    }
    // Let any in-flight membership autosave finish (or be superseded by this write).
    this._memberSaveSeq += 1;
    if (this._memberSavePromise) {
      try {
        await this._memberSavePromise;
      } catch (_err) {
        /* membership error already surfaced; full save continues */
      }
    }
    let members = this._normalizeDraftMembers(this._draft.members || []);
    if (kind === GROUP_KIND_ROLE) {
      members = members.filter((m) => m.type === "user");
    }
    await this._call("save_group", {
      name: this._draft.name.trim(),
      group_id: groupId,
      previous_group_id: this._selectedGroupId || undefined,
      description: this._draft.description || "",
      icon: this._normalizeIcon(this._draft.icon),
      kind,
      members,
    });
    this._view = "groups";
    this._draft = null;
    this._selectedGroupId = null;
    this._iconPickerOpen = false;
    this._advancedGroupOpen = false;
  }

  async _classifyGroup(groupId, kind) {
    const group = this._groups.find((g) => g.id === groupId);
    if (!group) return;
    const resolved = this._normalizeKind(kind);
    if (!resolved) return;
    if (resolved === GROUP_KIND_ROLE) {
      const used = this._bindingsUsingGroup(groupId);
      if (used.length) {
        throw new Error(this._accessToRoleBlockMessage(used));
      }
    }
    let members = this._membersFromGroup(group);
    if (resolved === GROUP_KIND_ROLE) {
      members = members.filter((m) => m.type === "user");
    }
    await this._call("save_group", {
      name: group.name,
      group_id: group.id,
      previous_group_id: group.id,
      description: group.description || "",
      icon: group.icon || this._defaultIconForKind(resolved),
      kind: resolved,
      members,
    });
  }

  async _applyMigrationChoices() {
    const choices = this._migrationChoices || {};
    const pending = Object.entries(choices).filter(
      ([, kind]) => kind === GROUP_KIND_ROLE || kind === GROUP_KIND_PERMISSION
    );
    try {
      for (const [groupId, kind] of pending) {
        await this._classifyGroup(groupId, kind);
      }
      this._migrationChoices = {};
    } catch (err) {
      this._error = err?.message || String(err);
    }
  }

  _setMigrationChoice(groupId, kind) {
    if (
      kind === GROUP_KIND_ROLE
      && this._bindingsUsingGroup(groupId).length > 0
    ) {
      this._error = this._accessToRoleBlockMessage(this._bindingsUsingGroup(groupId));
      return;
    }
    this._migrationChoices = {
      ...(this._migrationChoices || {}),
      [groupId]: kind,
    };
  }

  _bindingsUsingGroup(groupId) {
    const gid = this._normId(groupId);
    if (!gid) return [];
    return (this._bindings || []).filter((b) => {
      const include = b.expression?.include || [];
      const exclude = b.expression?.exclude || [];
      return include.includes(gid) || exclude.includes(gid);
    });
  }

  _bindingDisplayLabel(binding) {
    return this._displayLabel(
      binding?.label || binding?.breadcrumb || binding?.dashboard_url_path || binding?.id || "Untitled"
    );
  }

  _accessToRoleBlockMessage(bindings) {
    const rows = bindings || [];
    const count = rows.length;
    if (!count) {
      return "Remove this group from Manage visibility first, then try again.";
    }
    const labels = rows.map((b) => this._bindingDisplayLabel(b));
    if (count === 1) {
      return `Remove this group from Manage visibility first: ${labels[0]}.`;
    }
    if (count <= 5) {
      return `Remove this group from Manage visibility first (${count} places): ${labels.join(", ")}.`;
    }
    return (
      `Remove this group from Manage visibility first (${count} places). `
      + "Clear those visibility settings, then try again."
    );
  }

  _roleParentsNesting(groupId) {
    const gid = this._normId(groupId);
    if (!gid) return [];
    return (this._groups || []).filter((g) => {
      if (this._normId(g.id) === gid) return false;
      if (this._normalizeKind(g.kind) !== GROUP_KIND_ROLE) return false;
      return this._membersFromGroup(g).some(
        (m) => m.type === "group" && this._normId(m.id) === gid
      );
    });
  }

  _openChangeType() {
    this._advancedGroupOpen = true;
    this.updateComplete.then(() => {
      const el = this.renderRoot?.querySelector?.("#hg-change-type");
      if (el && typeof el.focus === "function") el.focus();
    });
  }

  async _changeDraftKind(nextKind) {
    if (!this._draft) return;
    const next = this._normalizeKind(nextKind);
    const current = this._normalizeKind(this._draft.kind);
    if (!next || next === current) return;

    // Access → Role: hard block while used in any visibility binding.
    if (next === GROUP_KIND_ROLE) {
      const gid = this._selectedGroupId || this._draft.group_id;
      const used = this._bindingsUsingGroup(gid);
      if (used.length) {
        this._error = this._accessToRoleBlockMessage(used);
        // Force re-render so the select stays on the current kind.
        this._draft = { ...this._draft };
        return;
      }
      const nested = (this._draft.members || []).filter((m) => m.type === "group");
      if (nested.length) {
        const ok = confirm(
          "Changing to a Role removes nested groups. Roles only include people. Continue?"
        );
        if (!ok) {
          this._draft = { ...this._draft };
          return;
        }
      }
      this._error = "";
      this._draft = {
        ...this._draft,
        kind: next,
        members: (this._draft.members || []).filter((m) => m.type === "user"),
        icon:
          this._draft.icon === this._defaultIconForKind(current)
            ? this._defaultIconForKind(next)
            : this._draft.icon,
      };
      this._addMemberFilter = { users: true, groups: false };
      return;
    }

    // Role → Access: warn when nested under other Roles (those nests will clear).
    const gid = this._selectedGroupId || this._draft.group_id;
    const roleParents = this._roleParentsNesting(gid);
    if (roleParents.length) {
      const names = roleParents.map((g) => g.name || g.id).join(", ");
      const ok = confirm(
        `This group is nested under Role${roleParents.length === 1 ? "" : "s"}: ${names}. `
        + "Those nests will be removed because Roles only include people. Continue?"
      );
      if (!ok) {
        this._draft = { ...this._draft };
        return;
      }
    }

    this._error = "";
    this._draft = {
      ...this._draft,
      kind: next,
      icon:
        this._draft.icon === this._defaultIconForKind(current)
          ? this._defaultIconForKind(next)
          : this._draft.icon,
    };
    this._addMemberFilter = { users: false, groups: true };
  }

  async _deleteGroup() {
    const gid = this._selectedGroupId || this._draft?.group_id;
    if (!gid) return;
    if (!confirm(`Delete group “${this._draft?.name || gid}”?`)) return;
    await this._call("delete_group", { group_id: gid });
    this._view = "groups";
    this._draft = null;
    this._selectedGroupId = null;
  }

  _resetNodeBrowser() {
    this._nodes = [];
    this._previewTree = [];
    this._pickerStep = "closed";
    this._previewViewIndex = 0;
    this._hoverKey = "";
    this._selectedNodeLabel = "";
    this._selectedNodeSubtitle = "";
    this._selectedNodeKey = "";
    this._advancedLocatorOpen = false;
    this._excludeOpen = false;
    this._nodesBusy = false;
  }

  _locatorSummary(locator = {}, fingerprint = "", label = "") {
    if (label) return label;
    if (!locator) return "";
    const bits = [locator.kind || "node"];
    if (locator.view_path) bits.push(`path:${locator.view_path}`);
    else if (locator.view_index != null) bits.push(`view:${locator.view_index}`);
    if (locator.section_index != null) bits.push(`section:${locator.section_index}`);
    if (locator.card_index != null) bits.push(`card:${locator.card_index}`);
    if (fingerprint) bits.push(fingerprint.split("|")[0]);
    return bits.join(" · ");
  }

  _nodeKey(node) {
    if (!node?.locator) return "";
    const l = node.locator;
    return [l.kind, l.view_path || l.view_index, l.section_index, l.card_index, node.fingerprint || ""].join("|");
  }

  _openDashboardPicker() {
    this._pickerStep = "dashboards";
    this._previewTree = [];
    this._nodes = [];
    this._error = "";
  }

  async _pickDashboard(urlPath) {
    if (!urlPath) return;
    this._bindingDraft = { ...this._bindingDraft, dashboard_url_path: urlPath };
    this._selectedNodeLabel = "";
    this._selectedNodeSubtitle = "";
    this._selectedNodeKey = "";
    await this._loadDashboardPreview(urlPath);
  }

  async _loadDashboardPreview(urlPath, { force = false } = {}) {
    const path = (urlPath || this._bindingDraft?.dashboard_url_path || "").trim();
    if (!path) {
      this._error = "Pick a dashboard first";
      return;
    }
    this._nodesBusy = true;
    this._error = "";
    this._pickerStep = "preview";
    try {
      const msg = {
        type: `${DOMAIN}/dashboard_nodes`,
        dashboard_url_path: path,
      };
      if (force) msg.force = true;
      let result;
      try {
        result = await this.hass.connection.sendMessagePromise(msg);
      } catch (err) {
        if (force && err?.code === "invalid_format") {
          result = await this.hass.connection.sendMessagePromise({
            type: `${DOMAIN}/dashboard_nodes`,
            dashboard_url_path: path,
          });
        } else {
          throw err;
        }
      }
      this._nodes = result?.nodes || [];
      let tree = result?.tree || [];
      if (!tree.length && this._nodes.length) {
        tree = this._treeFromNodes(this._nodes);
      }
      this._previewTree = tree;
      this._previewViewIndex = 0;
      if (!tree.length) {
        this._error = this._error || `No views in preview for '${path}' (nodes=${this._nodes.length})`;
      }
    } catch (err) {
      this._nodes = [];
      this._previewTree = [];
      this._error = err?.message || String(err);
    } finally {
      this._nodesBusy = false;
    }
  }

  _treeFromNodes(nodes) {
    // Fallback when backend omitted tree (stale websocket handler).
    const views = new Map();
    for (const n of nodes || []) {
      const loc = n.locator || {};
      const vKey = loc.view_path != null && loc.view_path !== "" ? `p:${loc.view_path}` : `i:${loc.view_index}`;
      if (!views.has(vKey)) {
        views.set(vKey, {
          kind: "view",
          label: n.kind === "view" ? n.label : (loc.view_path || `View ${loc.view_index ?? "?"}`),
          path: loc.view_path,
          icon: "mdi:view-dashboard",
          locator: { kind: "view", view_index: loc.view_index, view_path: loc.view_path },
          fingerprint: n.kind === "view" ? n.fingerprint : "",
          has_visibility: n.kind === "view" ? !!n.has_visibility : false,
          sections: [],
          cards: [],
          _sectionMap: new Map(),
        });
      }
      const view = views.get(vKey);
      if (n.kind === "view") {
        view.label = n.label || view.label;
        view.fingerprint = n.fingerprint || "";
        view.has_visibility = !!n.has_visibility;
        view.locator = { ...n.locator };
        continue;
      }
      if (n.kind === "section") {
        const sKey = String(loc.section_index);
        const section = {
          kind: "section",
          label: n.label,
          breadcrumb: n.breadcrumb,
          icon: "mdi:view-grid-plus",
          locator: { ...n.locator },
          fingerprint: n.fingerprint || "",
          has_visibility: !!n.has_visibility,
          cards: [],
        };
        view._sectionMap.set(sKey, section);
        view.sections.push(section);
        continue;
      }
      if (n.kind === "card") {
        const card = {
          kind: "card",
          label: n.label,
          snippet: n.detail || "",
          type: n.type || "card",
          icon: "mdi:card",
          breadcrumb: n.breadcrumb,
          locator: { ...n.locator },
          fingerprint: n.fingerprint || "",
          has_visibility: !!n.has_visibility,
        };
        if (loc.section_index != null && loc.section_index !== "") {
          const sKey = String(loc.section_index);
          if (!view._sectionMap.has(sKey)) {
            const section = {
              kind: "section",
              label: `Section ${loc.section_index}`,
              locator: {
                kind: "section",
                view_index: loc.view_index,
                view_path: loc.view_path,
                section_index: loc.section_index,
              },
              fingerprint: "",
              has_visibility: false,
              cards: [],
            };
            view._sectionMap.set(sKey, section);
            view.sections.push(section);
          }
          view._sectionMap.get(sKey).cards.push(card);
        } else {
          view.cards.push(card);
        }
      }
    }
    return [...views.values()].map((v) => {
      delete v._sectionMap;
      return v;
    });
  }

  _selectNode(node) {
    if (!node?.locator) return;
    const loc = this._normalizeLocator(node.locator);
    this._bindingDraft = {
      ...this._bindingDraft,
      locator: loc,
      fingerprint: node.fingerprint || "",
      label: this._bindingDraft.label || node.label || "",
      breadcrumb: node.breadcrumb || "",
    };
    const title = node.label || node.snippet || loc.kind || "Target";
    const crumb = node.breadcrumb || "";
    const ntype = node.type || loc.kind || "";
    const subBits = [];
    if (crumb && crumb !== title) subBits.push(crumb);
    else if (crumb) subBits.push(crumb);
    if (ntype) subBits.push(ntype);
    this._selectedNodeLabel = title;
    this._selectedNodeSubtitle = subBits.join(" · ");
    this._selectedNodeKey = this._nodeKey(node);
    this._hoverKey = "";
    this._excludeOpen = !!(this._bindingDraft.exclude && this._bindingDraft.exclude.length);
    this._advancedLocatorOpen = false;
    this._pickerStep = "groups"; // next step: choose include groups
  }

  _onDashboardPathChange(e) {
    const path = e.target.value;
    this._bindingDraft = { ...this._bindingDraft, dashboard_url_path: path };
    this._previewTree = [];
    this._nodes = [];
    this._selectedNodeLabel = "";
    this._selectedNodeSubtitle = "";
    this._selectedNodeKey = "";
    if (this._pickerStep === "preview") this._pickerStep = "dashboards";
  }

  _openBindingCreate() {
    this._resetNodeBrowser();
    this._bindingDraft = {
      binding_id: "",
      dashboard_url_path: (this._dashboards[0]?.url_path) || "lovelace",
      include: [],
      exclude: [],
      include_mode: "any",
      label: "",
      breadcrumb: "",
      locator: { kind: "card", view_index: 0, section_index: 0, card_index: 0 },
      merge_mode: "ensure_user_branch",
      fingerprint: "",
    };
    this._view = "bindings";
  }


  /** Drop indices that do not apply to the locator kind (section must not keep card_index). */
  _normalizeLocator(loc = {}) {
    const kind = loc.kind || "card";
    const out = { kind };
    if (loc.view_path) out.view_path = loc.view_path;
    if (loc.view_index != null && loc.view_index !== "") out.view_index = Number(loc.view_index);
    else if (!out.view_path) out.view_index = 0;
    // Preserve nested expander/stack/conditional path from audit/picker.
    const nested = (loc.extra && Array.isArray(loc.extra.nested_path))
      ? loc.extra.nested_path
      : (Array.isArray(loc.nested_path) ? loc.nested_path : null);
    if (kind === "view") {
      return out;
    }
    if (loc.section_index != null && loc.section_index !== "") {
      out.section_index = Number(loc.section_index);
    }
    if (kind === "section") {
      return out;
    }
    if (loc.card_index != null && loc.card_index !== "") {
      out.card_index = Number(loc.card_index);
    } else {
      out.card_index = 0;
    }
    if (nested && nested.length) {
      out.extra = { nested_path: nested.map((step) => (step === "card" ? "card" : Number(step))) };
    }
    return out;
  }


  /** Open Set visibility with audit row target preselected (manual → Viz Groups). */
  _openConvertFromAudit(row) {
    if (!row || row.status === "managed") return;
    const loc = row.locator || {};
    const dashboard =
      this._auditDashboard
      || this._auditReport?.dashboard_url_path
      || this._dashboards[0]?.url_path
      || "lovelace";
    this._bindingDraft = {
      binding_id: "",
      dashboard_url_path: dashboard,
      include: [],
      exclude: [],
      include_mode: "any",
      label: this._displayLabel(row.label || ""),
      breadcrumb: this._displayLabel(row.breadcrumb || ""),
      locator: this._normalizeLocator(loc),
      merge_mode: "ensure_user_branch",
      fingerprint: row.fingerprint || "",
    };
    this._resetNodeBrowser();
    const title = this._displayLabel(row.label || "") || this._locatorSummary(
      this._bindingDraft.locator,
      this._bindingDraft.fingerprint,
      "",
    );
    this._selectedNodeLabel = title;
    const bits = [];
    if (row.breadcrumb && this._displayLabel(row.breadcrumb) !== title) bits.push(this._displayLabel(row.breadcrumb));
    else {
      const summary = this._locatorSummary(
        this._bindingDraft.locator,
        this._bindingDraft.fingerprint,
        "",
      );
      if (summary && summary !== title) bits.push(summary);
    }
    if (row.type || loc.kind) bits.push(row.type || loc.kind);
    this._selectedNodeSubtitle = bits.join(" · ");
    this._selectedNodeKey = this._nodeKey({
      locator: this._bindingDraft.locator,
      fingerprint: this._bindingDraft.fingerprint,
    });
    this._advancedLocatorOpen = false;
    this._excludeOpen = false;
    this._pickerStep = "groups";
    this._view = "bindings";
    this._error = "";
    this._refreshAuditAfterSave = true;
    this.updateComplete.then(() => {
      const el = this.renderRoot?.querySelector?.(".binding-form");
      el?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    });
  }

  _openEditBinding(binding) {

    const loc = binding.locator || {};
    this._bindingDraft = {
      binding_id: binding.id,
      dashboard_url_path: (!binding.dashboard_url_path || binding.dashboard_url_path === "default") ? "lovelace" : binding.dashboard_url_path,
      include: [...(binding.expression?.include || [])],
      exclude: [...(binding.expression?.exclude || [])],
      include_mode: binding.expression?.include_mode === "all" ? "all" : "any",
      label: this._displayLabel(binding.label || ""),
      breadcrumb: this._displayLabel(binding.breadcrumb || ""),
      locator: this._normalizeLocator(loc),
      merge_mode: binding.merge_mode || "ensure_user_branch",
      fingerprint: binding.fingerprint || "",
    };
    this._resetNodeBrowser();
    const editTitle = this._displayLabel(binding.label || "") || this._locatorSummary(
      this._bindingDraft.locator,
      this._bindingDraft.fingerprint,
      "",
    );
    this._selectedNodeLabel = editTitle;
    const editBits = [];
    const crumb = this._displayLabel(binding.breadcrumb || "");
    if (crumb && crumb !== editTitle) editBits.push(crumb);
    else {
      const summary = this._locatorSummary(this._bindingDraft.locator, this._bindingDraft.fingerprint, "");
      if (summary && summary !== editTitle) editBits.push(summary);
    }
    if (loc.kind) editBits.push(loc.kind);
    this._selectedNodeSubtitle = editBits.join(" · ");
    this._selectedNodeKey = this._nodeKey({
      locator: this._bindingDraft.locator,
      fingerprint: this._bindingDraft.fingerprint,
    });
    this._advancedLocatorOpen = false;
    this._excludeOpen = !!(binding.expression?.exclude || []).length;
    this._pickerStep = "groups";
    this._view = "bindings";
    this._error = "";
  }

  async _saveBinding() {
    const d = this._bindingDraft;
    if (!d?.include?.length) {
      this._error = "At least one include group is required";
      return;
    }
    const locator = this._normalizeLocator(d.locator || {});
    const dashboard = (!d.dashboard_url_path || d.dashboard_url_path === "default") ? "lovelace" : d.dashboard_url_path;
    const refreshAudit =
      this._refreshAuditAfterSave
      || (this._auditReport
        && (this._auditReport.dashboard_url_path || this._auditDashboard || "lovelace") === dashboard);
    await this._call("save_binding", {
      binding_id: d.binding_id || undefined,
      dashboard_url_path: dashboard,
      include: d.include,
      exclude: d.exclude || [],
      include_mode: d.include_mode === "all" ? "all" : "any",
      locator,
      merge_mode: d.merge_mode || "ensure_user_branch",
      fingerprint: d.fingerprint || "",
      label: d.label || "",
      breadcrumb: d.breadcrumb || "",
    });
    this._bindingDraft = null;
    this._refreshAuditAfterSave = false;
    this._resetNodeBrowser?.();
    this._pickerStep = "closed";
    // Re-sync so Lovelace visibility reflects the edit immediately.
    await this._sync(false);
    // After Convert (or any save on the audited dashboard), refresh audit rows.
    if (refreshAudit) {
      this._auditDashboard = dashboard;
      await this._runVisibilityAudit();
    }
  }

  async _deleteBinding(id) {
    if (!confirm("Remove this visibility rule?")) return;
    await this._call("delete_binding", { binding_id: id });
    if (this._bindingDraft?.binding_id === id) this._bindingDraft = null;
  }

  async _sync(dryRun = false) {
    await this._call("sync", { dry_run: dryRun });
  }

  _automationYaml(group) {
    const entity = this._sensorEntityId(group);
    return `conditions:
  - condition: template
    value_template: >-
      {{ trigger.to_state.context.user_id
         in state_attr('${entity}', 'members') }}`;
  }

  render() {
    return html`
      <div class="shell">
        <nav class="side">
          <div class="brand">Viz Groups</div>
          <button class="nav-btn ${this._view === "groups" || this._view === "editor" ? "active" : ""}"
            @click=${() => {
              if (this._overlapPrompt) this._resolveNestOverlapChoice("cancel");
              if (this._userAddPrompt) this._resolveUserAddPrompt("cancel");
              this._view = "groups"; this._draft = null; this._iconPickerOpen = false;
            }}>Groups</button>
          <button class="nav-btn ${this._view === "bindings" ? "active" : ""}"
            @click=${() => { this._view = "bindings"; }}>Manage visibility</button>
          <button class="nav-btn ${this._view === "automations" ? "active" : ""}"
            @click=${() => { this._view = "automations"; }}>Conditionals</button>
          <button class="nav-btn ${this._view === "sitesync" ? "active" : ""}"
            @click=${() => { this._view = "sitesync"; this._ensureSiteSyncDraft(); }}>Cross-site</button>
        </nav>
        <main>
          ${this._error ? html`<div class="error">${this._error}</div>` : nothing}
          ${this._view === "groups" ? this._renderGroups() : nothing}
          ${this._view === "editor" ? this._renderEditor() : nothing}
          ${this._view === "bindings" ? this._renderBindings() : nothing}
          ${this._view === "automations" ? this._renderAutomations() : nothing}
          ${this._view === "sitesync" ? this._renderSiteSync() : nothing}
        </main>
      </div>
      ${this._renderOverlapPrompt()}
      ${this._renderUserAddPrompt()}
      ${this._renderBindRoleAckPrompt()}
    `;
  }

  _renderMigrationBanner() {
    const untyped = this._untypedGroups();
    if (!untyped.length || this._migrationDismissed) return nothing;
    const choices = this._migrationChoices || {};
    const ready = untyped.some((g) => {
      const c = choices[g.id];
      return c === GROUP_KIND_ROLE || c === GROUP_KIND_PERMISSION;
    });
    return html`
      <div class="migration-banner">
        <h2>Organize your groups</h2>
        <p>
          Mark each group as a Role (people) or Access group (what they can see).
          Nothing is assumed until you choose.
        </p>
        ${untyped.map((g) => {
          const suggested = this._suggestKind(g);
          const choice = choices[g.id] || "";
          return html`
            <div class="migration-row">
              <div>
                <strong>${g.name}</strong>
                ${suggested
                  ? html`<div class="hint" style="margin-top:4px">
                      Suggested: ${this._kindLabel(suggested, { shortLabel: true })}
                    </div>`
                  : nothing}
              </div>
              <div class="migration-radios" role="radiogroup" aria-label=${`Type for ${g.name}`}>
                <label>
                  <input type="radio" name=${`mig-${g.id}`}
                    .checked=${choice === GROUP_KIND_ROLE}
                    ?disabled=${this._bindingsUsingGroup(g.id).length > 0}
                    @change=${() => this._setMigrationChoice(g.id, GROUP_KIND_ROLE)} />
                  Role
                </label>
                <label>
                  <input type="radio" name=${`mig-${g.id}`}
                    .checked=${choice === GROUP_KIND_PERMISSION}
                    @change=${() => this._setMigrationChoice(g.id, GROUP_KIND_PERMISSION)} />
                  Access
                </label>
                <label>
                  <input type="radio" name=${`mig-${g.id}`}
                    .checked=${choice === "skip"}
                    @change=${() => this._setMigrationChoice(g.id, "skip")} />
                  Skip
                </label>
              </div>
              ${this._bindingsUsingGroup(g.id).length
                ? html`<div class="hint" style="margin-top:6px">
                    Used in Manage visibility — choose Access, or remove it from visibility first to use Role.
                  </div>`
                : nothing}
            </div>
          `;
        })}
        <div class="toolbar" style="margin-top:12px">
          <button class="btn btn-primary" ?disabled=${this._busy || !ready}
            @click=${() => this._applyMigrationChoices()}>Apply</button>
          <button class="btn btn-ghost" @click=${() => this._setMigrationDismissed(true)}>
            Dismiss for now
          </button>
        </div>
      </div>
    `;
  }

  _renderGroups() {
    const allGroups = this._groups;
    const groups = this._sortedGroups();
    const filter = this._groupsKindFilter || GROUP_KIND_ROLE;
    const roleCount = allGroups.filter((g) => this._groupMatchesKindFilter(g, GROUP_KIND_ROLE)).length;
    const accessCount = allGroups.filter((g) => this._groupMatchesKindFilter(g, GROUP_KIND_PERMISSION)).length;
    return html`
      <div class="hero">
        <h1>Groups</h1>
        <p>Roles hold people. Access groups control what those roles can see.</p>
      </div>
      <div class="stat-row">
        <div class="stat"><div class="n">${this._users.length}</div><div class="l">Users</div></div>
        <div class="stat"><div class="n">${allGroups.length}</div><div class="l">Groups</div></div>
        <div class="stat"><div class="n">${this._bindings.length}</div><div class="l">${this._bindings.length === 1 ? "Dashboard Element Managed" : "Dashboard Elements Managed"}</div></div>
      </div>
      ${this._renderMigrationBanner()}
      <div class="toolbar">
        <button class="btn btn-primary" ?disabled=${this._busy} @click=${this._openCreateGroup}>New group</button>
        ${this._migrationDismissed && this._untypedGroups().length
          ? html`<button class="btn btn-ghost" @click=${() => this._setMigrationDismissed(false)}>
              Organize groups
            </button>`
          : nothing}
      </div>
      <div class="filter-tabs" role="tablist" aria-label="Group type filter">
        <button type="button" class="${filter === GROUP_KIND_ROLE ? "active" : ""}"
          @click=${() => this._setGroupsKindFilter(GROUP_KIND_ROLE)}>
          Roles (${roleCount})
        </button>
        <button type="button" class="${filter === GROUP_KIND_PERMISSION ? "active" : ""}"
          @click=${() => this._setGroupsKindFilter(GROUP_KIND_PERMISSION)}>
          Access (${accessCount})
        </button>
        <button type="button" class="${filter === "all" ? "active" : ""}"
          @click=${() => this._setGroupsKindFilter("all")}>
          All (${allGroups.length})
        </button>
      </div>
      <div class="panel">
        <table>
          <thead><tr>
            ${this._renderSortTh("groups", "name", "Name")}
            <th>Type</th>
            <th>Members</th>
            <th>Nested groups</th>
          </tr></thead>
          <tbody>
            ${groups.length === 0
              ? html`<tr><td colspan="4">${allGroups.length
                  ? "No groups in this view. Try Access or All."
                  : "No groups yet. Create one to get started."}</td></tr>`
              : groups.map(
                  (g) => {
                    const { userCount, nestedGroupCount, nestedRows } =
                      this._groupListMemberSummary(g);
                    const kind = this._normalizeKind(g.kind);
                    return html`
                    <tr class="row-click" @click=${() => this._openEditGroup(g)}>
                      <td>
                        <div style="display:flex;align-items:center;gap:10px">
                          <span class="icon-preview" style="width:34px;height:34px">${this._renderHaIcon(g.icon || this._defaultIconForKind(kind))}</span>
                          <div>
                            <strong>${g.name}</strong>
                            ${g.description ? html`<div style="color:var(--muted);font-size:0.85rem">${g.description}</div>` : nothing}
                            <div class="chip-row" style="margin-top:6px">
                              ${g.multi_site
                                ? html`<span class="pill multi-site" title="Synced Role across sites">
                                    ${this._renderHaIcon("mdi:earth")} Multi-site
                                  </span>`
                                : nothing}
                              ${g.sync_diverged
                                ? html`<span class="pill diverged" title="Doesn’t match hub">Doesn’t match hub</span>`
                                : nothing}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td>${this._renderKindChip(kind, { setType: !kind })}</td>
                      <td>
                        <div class="chip-row">
                          <span class="pill">${userCount} user${userCount === 1 ? "" : "s"}</span>
                          ${nestedGroupCount
                            ? html`<span class="pill nested">${nestedGroupCount} group${nestedGroupCount === 1 ? "" : "s"}</span>`
                            : nothing}
                        </div>
                      </td>
                      <td>
                        ${nestedRows.length
                          ? html`<div class="chip-row">
                              ${nestedRows.map((ng) => html`
                                <span class="pill nested">
                                  ${this._renderHaIcon(ng.icon || "mdi:account-group")}
                                  ${ng.name || ng.id}
                                </span>
                              `)}
                            </div>`
                          : html`<span class="hint">—</span>`}
                      </td>
                    </tr>
                  `;
                  }
                )}
          </tbody>
        </table>
      </div>
    `;
  }

  _renderIconPicker() {
    const d = this._draft;
    if (!d) return nothing;
    const { icons: filtered, total, mode } = this._filteredIcons();
    const current = this._normalizeIcon(d.icon);
    const catalogLabel = this._iconCatalogReady
      ? (this._iconCatalogError
        ? `Curated fallback (${this._iconCatalogCount} icons)`
        : `Full HA MDI set (${this._iconCatalogCount.toLocaleString()} icons)`)
      : "Loading HA icon catalog…";
    let meta = catalogLabel;
    if (mode === "suggest" && this._iconCatalogReady && !this._iconCatalogError) {
      meta = `${catalogLabel}. Showing suggestions — type to search the full set (names + keywords).`;
    } else if (mode === "search" && total > filtered.length) {
      meta = `${catalogLabel}. Showing ${filtered.length} of ${total.toLocaleString()} matches — refine search for more.`;
    } else if (mode === "search") {
      meta = `${catalogLabel}. ${total.toLocaleString()} match${total === 1 ? "" : "es"}.`;
    } else if (mode === "loading") {
      meta = catalogLabel;
    }
    return html`
      <div class="field">
        <label>Icon</label>
        <div class="icon-field">
          <div class="icon-preview">${this._renderHaIcon(current)}</div>
          <input
            .value=${current}
            placeholder="mdi:account-group"
            @input=${(e) => {
              this._draft = { ...d, icon: e.target.value };
              this._iconFilter = e.target.value;
              this._iconPickerOpen = true;
              this._ensureIconCatalog();
            }}
            @focus=${() => {
              this._iconPickerOpen = true;
              this._ensureIconCatalog();
            }}
          />
        </div>
        <button class="btn btn-ghost btn-sm" style="margin-top:8px"
          type="button"
          @click=${this._toggleIconPicker}>
          ${this._iconPickerOpen ? "Hide icon list" : "Browse icons"}
        </button>
        ${this._iconPickerOpen
          ? html`<div class="icon-picker">
              <div class="icon-picker-toolbar">
                <input
                  placeholder="Search all HA icons (e.g. school, shield, user, door)"
                  .value=${this._iconFilter}
                  @input=${(e) => { this._iconFilter = e.target.value; }}
                />
              </div>
              <div class="icon-meta">${meta}</div>
              ${filtered.length === 0
                ? html`<div class="icon-empty">${mode === "loading"
                  ? "Loading icon catalog…"
                  : html`No icons match. Keep typing a full <code>mdi:…</code> name above.`}</div>`
                : html`<div class="icon-grid">
                    ${filtered.map(
                      (icon) => html`
                        <button
                          type="button"
                          class="icon-cell ${icon === current ? "selected" : ""}"
                          title=${icon}
                          @click=${() => this._pickIcon(icon)}
                        >
                          ${this._renderHaIcon(icon)}
                          <span>${icon.replace(/^mdi:/, "")}</span>
                        </button>
                      `
                    )}
                  </div>`}
            </div>`
          : nothing}
      </div>
    `;
  }

  _nestedChildRows(groupId) {
    const group = this._groups.find((g) => g.id === groupId);
    if (!group) return [];
    // Prefer enriched snapshot members (includes nested rows with names).
    const rows = (group.members || []).filter((m) => m && m.id);
    if (rows.length) return rows;
    return this._membersFromGroup(group).map((m) => {
      if (m.type === "user") {
        const u = this._users.find((x) => x.id === m.id);
        return { type: "user", id: m.id, name: u?.name || m.id };
      }
      const g = this._groups.find((x) => x.id === m.id);
      return {
        type: "group",
        id: m.id,
        name: g?.name || m.id,
        icon: g?.icon || "mdi:account-group",
        missing: !g,
      };
    });
  }

  _renderMemberRow(member) {
    const draftKind = this._normalizeKind(this._draft?.kind);
    if (member.type === "group") {
      const g = this._groups.find((x) => x.id === member.id);
      const name = g?.name || member.id;
      const icon = g?.icon || "mdi:account-group";
      const nestedKind = this._normalizeKind(g?.kind);
      const expanded = !!this._expandedNested[member.id];
      const children = expanded ? this._nestedChildRows(member.id) : [];
      return html`<li class="member-group">
        <div class="member-row">
          <button type="button" class="expand-btn"
            aria-label=${expanded ? "Collapse nested members" : "Expand nested members"}
            @click=${() => this._toggleNestedExpand(member.id)}>
            ${expanded ? "▾" : "▸"}
          </button>
          <div class="avatar group">${this._renderHaIcon(icon)}</div>
          <div class="member-meta">
            <strong>${name}</strong>
            <span>${this._kindLabel(nestedKind, { shortLabel: true })} · ${member.id}</span>
          </div>
          <div class="row-actions">
            <button type="button" class="btn btn-danger btn-x has-tip"
              data-tip="Remove nested group"
              aria-label="Remove nested group"
              @click=${() => this._removeMember({ type: "group", id: member.id })}>×</button>
          </div>
        </div>
        ${expanded
          ? html`<ul class="nested-members">
              ${children.length === 0
                ? html`<li style="color:var(--hg-text-secondary)">No members in this group.</li>`
                : children.map((child) => {
                    if (child.type === "group") {
                      return html`<li>
                        <div class="avatar group">${this._renderHaIcon(child.icon || "mdi:account-group")}</div>
                        <div class="member-meta">
                          <strong>${child.name || child.id}</strong>
                          <span>${this._kindLabel(child.kind, { shortLabel: true })} · ${child.id}</span>
                        </div>
                      </li>`;
                    }
                    return html`<li>
                      <div class="avatar">${this._initials(child.name || child.id)}</div>
                      <div class="member-meta">
                        <strong>${child.name || child.id}</strong>
                        <span>${child.id}</span>
                      </div>
                    </li>`;
                  })}
            </ul>`
          : nothing}
      </li>`;
    }
    const u = this._users.find((x) => x.id === member.id);
    const exception = draftKind === GROUP_KIND_PERMISSION;
    const localOnly = !!(member.local_only
      || (this._selectedGroup?.sync_local_only_user_ids || []).includes(member.id));
    return html`<li>
      <div class="avatar">${this._initials(u?.name || member.id)}</div>
      <div class="member-meta">
        <strong>${u?.name || member.id}</strong>
        <span>${member.id}</span>
        <div class="chip-row" style="margin-top:4px">
          ${exception
            ? html`<span class="pill user-exception">Individual user</span>`
            : nothing}
          ${localOnly
            ? html`<span class="pill local-only" title="Present on this site only">Local-only</span>`
            : nothing}
          ${u?.is_oidc || member.is_oidc
            ? html`<span class="pill oidc">OIDC</span>`
            : nothing}
        </div>
      </div>
      <div class="row-actions">
        <button type="button" class="btn btn-danger btn-x has-tip"
          data-tip="Remove user from group"
          aria-label="Remove user from group"
          @click=${() => this._removeMember({ type: "user", id: member.id })}>×</button>
      </div>
    </li>`;
  }

  _renderKindChooser() {
    return html`
      <div class="hero">
        <h1>New group</h1>
        <p>Choose a type first. Roles hold people; Access groups control visibility.</p>
      </div>
      <div class="kind-chooser">
        <button type="button" class="kind-choice role"
          @click=${() => this._chooseCreateKind(GROUP_KIND_ROLE)}>
          <span class="kind-choice-icon">${this._renderHaIcon("mdi:badge-account")}</span>
          <strong>Role</strong>
          <span>People who share a job or status. Example: Teachers. Add users here.</span>
        </button>
        <button type="button" class="kind-choice access"
          @click=${() => this._chooseCreateKind(GROUP_KIND_PERMISSION)}>
          <span class="kind-choice-icon">${this._renderHaIcon("mdi:shield-key")}</span>
          <strong>Access group</strong>
          <span>Controls what roles can see on dashboards. Example: AOTW editors. Prefer nesting Roles.</span>
        </button>
      </div>
      <div class="toolbar" style="margin-top:16px">
        <button class="btn btn-ghost" @click=${() => {
          this._view = "groups";
          this._draft = null;
        }}>Cancel</button>
      </div>
    `;
  }

  _renderEditor() {
    const d = this._draft;
    if (!d) return nothing;
    const kind = this._normalizeKind(d.kind);
    if (!kind) return this._renderKindChooser();

    const members = this._normalizeDraftMembers(d.members || []);
    const selectedUsers = new Set(members.filter((m) => m.type === "user").map((m) => m.id));
    const selectedGroups = new Set(members.filter((m) => m.type === "group").map((m) => m.id));
    const selfId = this._selectedGroupId || d.group_id;
    const editing = !!this._selectedGroupId;
    const suggested = this._slugify(d.name);
    const q = (this._userSearch || "").trim().toLowerCase();
    const isRole = kind === GROUP_KIND_ROLE;
    const isAccess = kind === GROUP_KIND_PERMISSION;
    const kindFilter = this._addMemberFilter
      || (isRole ? { users: true, groups: false } : { users: false, groups: true });
    const showUsers = isRole ? true : !!kindFilter.users;
    const showGroups = isRole ? false : !!kindFilter.groups;
    const directUserCount = members.filter((m) => m.type === "user").length;
    const availableUsers = this._users
      .filter((u) => !selectedUsers.has(u.id))
      .filter((u) => {
        if (!q) return true;
        return (u.name || "").toLowerCase().includes(q) || (u.id || "").toLowerCase().includes(q);
      });
    const availableGroups = this._groups
      .filter((g) => g.id !== selfId && !selectedGroups.has(g.id))
      .filter((g) => {
        // Access editor: Roles primary; Access groups secondary; hide nothing untyped.
        if (isAccess) {
          const gk = this._normalizeKind(g.kind);
          if (gk === GROUP_KIND_ROLE) return true;
          if (gk === GROUP_KIND_PERMISSION || gk == null) return true;
          return false;
        }
        return false;
      })
      .filter((g) => {
        if (!q) return true;
        return (g.name || "").toLowerCase().includes(q) || (g.id || "").toLowerCase().includes(q);
      });
    const roleNestOptions = availableGroups.filter(
      (g) => this._normalizeKind(g.kind) === GROUP_KIND_ROLE || this._normalizeKind(g.kind) == null
    );
    const accessNestOptions = availableGroups.filter(
      (g) => this._normalizeKind(g.kind) === GROUP_KIND_PERMISSION
    );
    const selected = this._selectedGroup;
    const multiSite = !!(selected && selected.multi_site && isRole);
    const hubNudge = selected?.sync_hub_nudge
      || (multiSite && !this._siteSyncIsHub
        ? `This Role syncs across sites. Local edits are allowed here, but for changes everywhere edit on ${this._siteSync.hub_site_id || "the hub site"}.`
        : "");
    return html`
      <div class="hero">
        <h1>${editing ? "Edit group" : "New group"}</h1>
        <p>${this._kindLabel(kind)}${d.name ? ` · ${d.name}` : ""}
          ${multiSite ? html` · ${this._renderHaIcon("mdi:earth")} Multi-site` : nothing}
        </p>
      </div>
      ${hubNudge ? html`<div class="sync-warn">${hubNudge}</div>` : nothing}
      ${selected?.sync_diverged
        ? html`<div class="sync-warn">This Role doesn’t match the hub. Local-only members are marked beside users.</div>`
        : nothing}
      <div class="layout-3">
        <div class="panel" style="padding:18px">
          <h2 class="section-title">Details</h2>
          <div style="margin-bottom:12px" class="chip-row">
            ${this._renderKindChip(kind)}
            ${multiSite
              ? html`<span class="pill multi-site">${this._renderHaIcon("mdi:earth")} Multi-site</span>`
              : nothing}
            ${selected?.sync_diverged
              ? html`<span class="pill diverged">Doesn’t match hub</span>`
              : nothing}
            <button type="button" class="btn btn-ghost btn-sm"
              @click=${() => this._openChangeType()}>Change type</button>
          </div>
          <div class="field"><label>Name</label>
            <input .value=${d.name} @input=${this._onNameInput} />
          </div>
          <div class="field"><label>Description</label>
            <textarea rows="3" .value=${d.description}
              @input=${(e) => (this._draft = { ...d, description: e.target.value })}></textarea>
          </div>
          ${this._renderIconPicker()}
          <details class="advanced" ?open=${this._advancedGroupOpen}
            @toggle=${(e) => { this._advancedGroupOpen = e.target.open; }}>
            <summary>Advanced · Change type</summary>
            <div class="field" style="margin-top:10px"><label>Group ID</label>
              <input
                .value=${d.group_id}
                placeholder=${suggested || "auto-from-name"}
                readonly
              />
            </div>
            <div class="field"><label>Change type</label>
              <select id="hg-change-type" .value=${kind}
                @change=${(e) => this._changeDraftKind(e.target.value)}>
                <option value=${GROUP_KIND_ROLE}>Role</option>
                <option value=${GROUP_KIND_PERMISSION}>Access group</option>
              </select>
              <span class="hint">
                Access → Role only works after this group is removed from all Manage visibility settings.
                Role → Access is allowed; nests under other Roles are cleared.
              </span>
            </div>
          </details>
          <div class="toolbar">
            <button class="btn btn-primary" ?disabled=${this._busy} @click=${this._saveGroup}>Save</button>
            <button class="btn btn-ghost" @click=${() => { this._view = "groups"; this._draft = null; this._iconPickerOpen = false; this._advancedGroupOpen = false; this._expandedNested = {}; }}>Cancel</button>
            ${editing
              ? html`<span class="spacer"></span>
                  <button class="btn btn-danger" ?disabled=${this._busy} @click=${this._deleteGroup}>Delete</button>`
              : nothing}
          </div>
        </div>

        <div class="panel panel-flush">
          <div class="members-col-head"><h2 class="section-title">Group Members</h2></div>
          ${isAccess && directUserCount
            ? html`<div class="callout warn" style="margin:0 12px 8px">
                This access group has ${directUserCount} individual user${directUserCount === 1 ? "" : "s"} —
                consider moving them into a Role.
              </div>`
            : nothing}
          <div class="panel-col-body members-body" style="padding:0 8px 12px">
            <ul class="member-list">
              ${members.length === 0
                ? html`<li style="color:var(--hg-text-secondary)">${isRole
                    ? "No people yet — add users on the right."
                    : "No members yet — nest Roles on the right."}</li>`
                : members.map((m) => this._renderMemberRow(m))}
            </ul>
          </div>
        </div>

        <div class="panel panel-flush">
          <div class="editor-col-head">
            <h2 class="section-title">${isRole ? "Add people" : "Add members"}</h2>
            ${isRole || showUsers
              ? html`<button type="button" class="btn btn-ghost btn-sm has-tip tip-below"
                  data-tip="Paste user IDs (clipboard, prompt, or paste box)"
                  @click=${this._pasteGroupMembers}>Paste</button>`
              : nothing}
            ${this._clipStatus && this._view === "editor"
              ? html`<span class="clip-status">${this._clipStatus}</span>`
              : nothing}
          </div>
          ${this._pasteOpen
            ? html`<div class="paste-box">
                <label class="hint" style="display:block;margin:0 0 8px"
                  for="hg-paste-ids">Paste user IDs here (one per line), then Apply. Long-press → Paste works in the Companion app.</label>
                <textarea id="hg-paste-ids"
                  .value=${this._pasteDraft}
                  @input=${(e) => (this._pasteDraft = e.target.value)}
                  placeholder="user-id-1&#10;user-id-2"></textarea>
                <div class="toolbar">
                  <button type="button" class="btn btn-primary btn-sm" @click=${this._applyPasteMembers}>Apply</button>
                  <button type="button" class="btn btn-ghost btn-sm" @click=${this._cancelPasteMembers}>Cancel</button>
                </div>
              </div>`
            : nothing}
          <div class="user-search">
            <input
              type="search"
              placeholder=${isRole ? "Filter users…" : "Filter roles or groups…"}
              .value=${this._userSearch}
              @input=${(e) => (this._userSearch = e.target.value)}
            />
            ${isAccess
              ? html`<div class="add-member-filters" role="group" aria-label="Show member kinds">
                  <button type="button"
                    class="group-chip ${showGroups ? "on" : ""}"
                    aria-pressed=${showGroups ? "true" : "false"}
                    @click=${() => this._toggleAddMemberFilter("groups")}>
                    <span class="dot"></span>Roles
                  </button>
                  <button type="button"
                    class="group-chip ${showUsers ? "on" : ""}"
                    aria-pressed=${showUsers ? "true" : "false"}
                    @click=${() => this._toggleAddMemberFilter("users")}>
                    <span class="dot"></span>Individual users
                  </button>
                </div>`
              : nothing}
            <span class="hint" style="display:block;margin-top:8px">${isRole
              ? (editing
                ? "Click to add — membership saves immediately."
                : "Add people who share this role.")
              : (editing
                ? "Nest Roles here. Individual users are an exception."
                : "Prefer nesting Roles. Users need a confirmation.")}</span>
          </div>
          <div class="user-picker panel-col-body">
            ${showGroups && isAccess
              ? html`
                  <p class="picker-section-title">Roles</p>
                  ${roleNestOptions.length === 0
                    ? html`<div style="padding:8px 12px;color:var(--hg-text-secondary);font-size:0.85rem">No roles to nest.</div>`
                    : roleNestOptions.map((g) => html`
                        <button type="button" class="user-option"
                          @click=${() => this._addGroupMember(g.id)}>
                          <div class="avatar group">${this._renderHaIcon(g.icon || this._kindIcon(g.kind))}</div>
                          <div class="member-meta">
                            <strong>${g.name}</strong>
                            <span>${this._kindLabel(g.kind, { shortLabel: true })} · ${g.id}</span>
                          </div>
                        </button>
                      `)}
                  ${accessNestOptions.length
                    ? html`
                        <p class="picker-section-title">Access groups</p>
                        ${accessNestOptions.map((g) => html`
                          <button type="button" class="user-option"
                            @click=${() => this._addGroupMember(g.id)}>
                            <div class="avatar group">${this._renderHaIcon(g.icon || this._kindIcon(g.kind))}</div>
                            <div class="member-meta">
                              <strong>${g.name}</strong>
                              <span>Access · ${g.id}</span>
                            </div>
                          </button>
                        `)}
                      `
                    : nothing}
                `
              : nothing}
            ${showUsers
              ? html`
                  <p class="picker-section-title">${isAccess ? "Individual users (exception)" : "Home Assistant users"}</p>
                  ${availableUsers.length === 0
                    ? html`<div style="padding:8px 12px;color:var(--hg-text-secondary);font-size:0.85rem">No matching users.</div>`
                    : availableUsers.map((u) => html`
                        <button type="button" class="user-option"
                          @click=${() => this._addMember(u.id)}>
                          <div class="avatar">${this._initials(u.name)}</div>
                          <div class="member-meta">
                            <strong>${u.name}</strong>
                            <span>${u.id}</span>
                          </div>
                        </button>
                      `)}
                `
              : nothing}
          </div>
        </div>
      </div>
    `;
  }

  _renderDashboardChooser() {
    const current = this._bindingDraft?.dashboard_url_path;
    const dashes = this._dashboards.length
      ? this._dashboards
      : [{ url_path: "lovelace", title: "Overview", mode: "storage" }];
    return html`
      <div class="dash-grid">
        ${dashes.map(
          (d) => html`<button type="button"
            class="dash-tile ${d.url_path === current ? "selected" : ""}"
            @click=${() => this._pickDashboard(d.url_path)}>
            <ha-icon .icon=${"mdi:view-dashboard-variant"}></ha-icon>
            <strong>${d.title || d.url_path}</strong>
            <span>${d.url_path}${d.mode ? ` · ${d.mode}` : ""}</span>
          </button>`
        )}
      </div>
      <span class="hint">Choosing a dashboard opens a visual preview — click a view, section, or card.</span>
    `;
  }

  _renderVisualPreview() {
    if (this._nodesBusy) {
      return html`<div class="preview-empty">Loading dashboard layout…</div>`;
    }
    const tree = this._previewTree || [];
    if (!tree.length) {
      return html`<div class="preview-empty">
        No views found on this dashboard (<code>${this._bindingDraft?.dashboard_url_path || "?"}</code>).
        ${this._error
          ? html`<div style="margin-top:8px;color:var(--danger)">${this._error}</div>`
          : html`<div style="margin-top:8px">Overview is often empty — pick <strong>Viz Groups Lab</strong>, Main Floor, or another tile with real views. Hard-refresh if a new YAML dashboard just appeared.</div>`}
      </div>`;
    }
    const viewIdx = Math.min(this._previewViewIndex, tree.length - 1);
    const view = tree[viewIdx];
    const viewKey = this._nodeKey(view);
    const selectedKey = this._selectedNodeKey;
    const hoverKey = this._hoverKey;
    return html`
      <div class="preview-shell">
        <div class="preview-toolbar">
          <button class="btn btn-ghost btn-sm" type="button" @click=${() => (this._pickerStep = "dashboards")}>← Dashboards</button>
          <span class="title">${this._bindingDraft?.dashboard_url_path}</span>
          <span class="spacer"></span>
          <button class="btn btn-ghost btn-sm" type="button" ?disabled=${this._nodesBusy}
            @click=${() => this._loadDashboardPreview(undefined, { force: true })}>Refresh</button>
        </div>
        <div class="view-tabs">
          ${tree.map((v, idx) => {
            const key = this._nodeKey(v);
            return html`<button type="button"
              class="view-tab ${idx === viewIdx ? "active" : ""} ${key === selectedKey ? "selected-target" : ""}"
              @click=${() => { this._previewViewIndex = idx; }}
              @dblclick=${() => this._selectNode(v)}
              title="Single-click to show · double-click to bind this view">
              <ha-icon .icon=${v.icon || "mdi:view-dashboard"}></ha-icon>
              ${v.label}
              ${v.has_visibility ? html`<span class="vis-pill">vis</span>` : nothing}
            </button>`;
          })}
        </div>
        <div class="preview-canvas">
          <div class="preview-view-frame ${viewKey === selectedKey ? "selected" : ""} ${viewKey === hoverKey ? "hot" : ""}"
            @mouseenter=${() => (this._hoverKey = viewKey)}
            @mouseleave=${() => (this._hoverKey = "")}>
            <button type="button" class="preview-view-hit" @click=${() => this._selectNode(view)}>
              <div>
                <strong>View: ${view.label}</strong>
                <div class="hint">Click here to bind the whole view${view.path ? ` · path ${view.path}` : ""}</div>
              </div>
              ${view.has_visibility ? html`<span class="vis-pill">has visibility</span>` : nothing}
            </button>
            ${view.sections?.length
              ? html`<div class="section-grid">
                  ${view.sections.map((section) => {
                    const sKey = this._nodeKey(section);
                    return html`<div
                      class="preview-section ${sKey === selectedKey ? "selected" : ""} ${sKey === hoverKey ? "hot" : ""}"
                      @mouseenter=${() => (this._hoverKey = sKey)}
                      @mouseleave=${() => (this._hoverKey = "")}
                      @click=${() => this._selectNode(section)}
                    >
                      <div class="preview-section-head">
                        <span>Section · ${section.label}</span>
                        ${section.has_visibility ? html`<span class="vis-pill">vis</span>` : nothing}
                      </div>
                      <div class="preview-cards" @click=${(e) => e.stopPropagation()}>
                        ${(section.cards || []).map((card) => this._renderPreviewCard(card))}
                      </div>
                    </div>`;
                  })}
                </div>`
              : nothing}
            ${view.cards?.length
              ? html`<div class="preview-cards" style="margin-top:10px">
                  ${view.cards.map((card) => this._renderPreviewCard(card))}
                </div>`
              : nothing}
            ${!view.sections?.length && !view.cards?.length
              ? html`<div class="preview-empty">This view has no sections/cards to preview.</div>`
              : nothing}
          </div>
        </div>
      </div>
    `;
  }

  _renderPreviewCard(card) {
    const key = this._nodeKey(card);
    return html`<button type="button"
      class="preview-card ${key === this._selectedNodeKey ? "selected" : ""} ${key === this._hoverKey ? "hot" : ""}"
      @mouseenter=${() => (this._hoverKey = key)}
      @mouseleave=${() => (this._hoverKey = "")}
      @click=${(e) => { e.stopPropagation(); this._selectNode(card); }}>
      <ha-icon .icon=${card.icon || "mdi:card"}></ha-icon>
      <div>
        <strong>${this._displayLabel(card.label)}</strong>
        ${card.snippet ? html`<span class="snip">${card.snippet}</span>` : nothing}
        <span class="meta">${card.type || "card"}${card.has_visibility ? " · visibility" : ""}</span>
      </div>
    </button>`;
  }

  _renderLocatorPicker() {
    if (this._pickerStep === "dashboards") return this._renderDashboardChooser();
    if (this._pickerStep === "preview") return this._renderVisualPreview();
    if (this._pickerStep === "groups") return this._renderBindGroupsStep();
    return nothing;
  }

  _askBindRoleAck() {
    return new Promise((resolve) => {
      this._bindRoleAckPrompt = { resolve };
    });
  }

  _resolveBindRoleAck(choice) {
    const prompt = this._bindRoleAckPrompt;
    this._bindRoleAckPrompt = null;
    if (prompt && typeof prompt.resolve === "function") {
      prompt.resolve(choice);
    }
  }

  _renderBindRoleAckPrompt() {
    const prompt = this._bindRoleAckPrompt;
    if (!prompt) return nothing;
    return html`
      <div class="overlap-modal-backdrop" role="presentation"
        @click=${(e) => {
          if (e.target === e.currentTarget) this._resolveBindRoleAck("cancel");
        }}>
        <div class="overlap-modal" role="dialog" aria-modal="true"
          aria-labelledby="hg-role-bind-title">
          <h3 id="hg-role-bind-title">Roles aren’t meant for visibility</h3>
          <p>
            Nest the Role under an Access group, then bind that Access group.
            Showing Roles here is only for rare cases.
          </p>
          <div class="toolbar">
            <button type="button" class="btn btn-ghost"
              @click=${() => this._resolveBindRoleAck("cancel")}>Cancel</button>
            <button type="button" class="btn btn-primary"
              @click=${() => this._resolveBindRoleAck("ok")}>Show Roles anyway</button>
          </div>
        </div>
      </div>
    `;
  }

  async _toggleBindShowRoles() {
    if (this._bindShowRoles) {
      this._setBindShowRoles(false);
      return;
    }
    if (this._bindRoleAckPrompt) return;
    const choice = await this._askBindRoleAck();
    if (choice === "ok") this._setBindShowRoles(true);
  }

  _toggleDraftGroup(field, groupId) {
    const d = this._bindingDraft;
    if (!d || !groupId) return;
    const kind = this._normalizeKind(
      (this._groups.find((g) => g.id === groupId) || {}).kind
    );
    if (kind === GROUP_KIND_ROLE && !this._bindShowRoles) {
      // Should not appear unless show-roles is on; ignore.
      return;
    }
    const list = new Set(d[field] || []);
    if (list.has(groupId)) list.delete(groupId);
    else list.add(groupId);
    this._bindingDraft = { ...d, [field]: [...list] };
    if (kind === GROUP_KIND_ROLE) {
      this._setClipStatus("Roles aren’t meant to be bound directly — prefer an Access group.");
    }
  }

  _renderBindGroupsStep() {
    const d = this._bindingDraft;
    if (!d) return nothing;
    const include = new Set(d.include || []);
    const exclude = new Set(d.exclude || []);
    const editing = !!d.binding_id;
    const includeMode = d.include_mode === "all" ? "all" : "any";
    const effectiveIds = this._draftEffectiveUsers(d);
    const multiInclude = (d.include || []).length > 1;
    const pickerGroups = this._bindingPickerGroups();
    return html`
      <div class="bind-sheet">
        <div class="toolbar" style="margin:0 0 10px">
          <button class="btn btn-ghost btn-sm" type="button"
            @click=${() => this._loadDashboardPreview()}>← Back to preview</button>
          <span class="spacer"></span>
        </div>
        <h3>Who can see this?</h3>
        <p class="target-line">
          Visibility for <strong>${this._selectedNodeLabel || "selected target"}</strong>
          on <code>${d.dashboard_url_path}</code>.
        </p>
        <div class="field">
          <h4>These Access groups can see this dashboard element.</h4>
          <p class="hint" style="margin:6px 0 0">
            ${includeMode === "all"
              ? "Users must belong to every selected Access group (AND)."
              : "Users in any selected Access group can see it (OR)."}
          </p>
          <div class="group-chip-grid" style="margin-top:8px">
            ${pickerGroups.length
              ? pickerGroups.map(
                  (g) => html`<button type="button"
                    class="group-chip ${include.has(g.id) ? "on" : ""}"
                    @click=${() => this._toggleDraftGroup("include", g.id)}>
                    <span class="dot"></span>${g.name}
                    ${this._normalizeKind(g.kind) === GROUP_KIND_ROLE
                      ? html` · Role`
                      : nothing}
                  </button>`
                )
              : html`<span class="hint">Create an Access group first.</span>`}
          </div>
        </div>
        ${(d.include || []).length
          ? html`<div class="effective-preview" style="margin-top:12px">
              <div class="k">
                ${effectiveIds.length
                  ? `Will be visible to ${effectiveIds.length} user${effectiveIds.length === 1 ? "" : "s"}`
                  : "Will be hidden for everyone (no effective users)"}
              </div>
              ${effectiveIds.length
                ? html`<div class="chip-row" style="margin-top:8px">
                    ${effectiveIds.map(
                      (id) => html`<span class="pill" title=${id}>${this._userName(id)}</span>`
                    )}
                  </div>`
                : html`<p class="hint" style="margin:6px 0 0">
                    Add members to the selected groups, or switch include mode under Advanced.
                  </p>`}
            </div>`
          : nothing}
        <details class="exclude-toggle" ?open=${this._excludeOpen}
          @toggle=${(e) => (this._excludeOpen = e.target.open)}>
          <summary>Exclude groups</summary>
          <div class="field" style="margin-top:10px">
            <h4>These groups cannot see this dashboard element.</h4>
            <div class="group-chip-grid" style="margin-top:8px">
              ${pickerGroups.map(
                (g) => html`<button type="button"
                  class="group-chip warn ${exclude.has(g.id) ? "on" : ""}"
                  @click=${() => this._toggleDraftGroup("exclude", g.id)}>
                  <span class="dot"></span>${g.name}
                </button>`
              )}
            </div>
          </div>
        </details>
        <details class="advanced" ?open=${this._advancedLocatorOpen || includeMode === "all" || this._bindShowRoles}
          @toggle=${(e) => (this._advancedLocatorOpen = e.target.open)}>
          <summary>Advanced${includeMode === "all" ? " · AND include" : ""}</summary>
          <div class="field" style="margin-top:12px">
            <label>Include mode</label>
            <select .value=${includeMode}
              @change=${(e) => (this._bindingDraft = {
                ...d,
                include_mode: e.target.value === "all" ? "all" : "any",
              })}>
              <option value="any">Any selected group (OR)</option>
              <option value="all">All selected groups (AND)</option>
            </select>
            <p class="hint" style="margin:6px 0 0">
              ${includeMode === "all"
                ? (multiInclude
                  ? "Only users who are in every include group will see this element."
                  : "AND only matters when more than one include group is selected.")
                : "Default. Selecting multiple include groups unions their members."}
            </p>
          </div>
          <div class="field">
            <label>Show Roles in pickers</label>
            <button type="button" class="btn btn-ghost btn-sm"
              @click=${() => this._toggleBindShowRoles()}>
              ${this._bindShowRoles ? "Hide Roles" : "Show Roles too"}
            </button>
            <p class="hint" style="margin:6px 0 0">
              Roles aren’t meant to be bound directly. Nest them under an Access group instead.
            </p>
          </div>
          <div class="field">
            <label>Label (optional)</label>
            <input .value=${d.label || ""}
              @input=${(e) => (this._bindingDraft = { ...d, label: e.target.value })}
              placeholder="Friendly name for this visibility" />
          </div>
          <div class="field"><label>Merge mode</label>
            <select .value=${d.merge_mode || "ensure_user_branch"}
              @change=${(e) => (this._bindingDraft = { ...d, merge_mode: e.target.value })}>
              <option value="ensure_user_branch">Update people rule only (keep other conditions)</option>
              <option value="replace_user_condition">Replace people visibility with these groups</option>
            </select>
          </div>
          <div class="field"><label>Locator kind</label>
            <select .value=${d.locator?.kind || "card"}
              @change=${(e) => (this._bindingDraft = { ...d, locator: { ...d.locator, kind: e.target.value } })}>
              <option value="view">view</option>
              <option value="section">section</option>
              <option value="card">card</option>
              <option value="other">other</option>
            </select>
          </div>
          <div class="field"><label>View path (optional)</label>
            <input .value=${d.locator?.view_path || ""}
              @input=${(e) => (this._bindingDraft = { ...d, locator: { ...d.locator, view_path: e.target.value } })} />
          </div>
          <div class="field"><label>View index</label>
            <input type="number" .value=${d.locator?.view_index ?? 0}
              @input=${(e) => (this._bindingDraft = { ...d, locator: { ...d.locator, view_index: Number(e.target.value) } })} />
          </div>
          <div class="field"><label>Section index</label>
            <input type="number" .value=${d.locator?.section_index ?? 0}
              @input=${(e) => (this._bindingDraft = { ...d, locator: { ...d.locator, section_index: Number(e.target.value) } })} />
          </div>
          <div class="field"><label>Card index</label>
            <input type="number" .value=${d.locator?.card_index ?? 0}
              @input=${(e) => (this._bindingDraft = { ...d, locator: { ...d.locator, card_index: Number(e.target.value) } })} />
          </div>
          <div class="field"><label>Fingerprint</label>
            <input .value=${d.fingerprint || ""}
              @input=${(e) => (this._bindingDraft = { ...d, fingerprint: e.target.value })} />
          </div>
        </details>
        <div class="toolbar" style="margin-top:14px">
          <button class="btn btn-primary" ?disabled=${this._busy || !(d.include || []).length}
            @click=${this._saveBinding}>
            ${editing ? "Save & sync" : "Save visibility"}
          </button>
          <button class="btn btn-ghost" type="button"
            @click=${() => this._loadDashboardPreview()}>Select a different element</button>
          <button class="btn btn-ghost" type="button"
            @click=${() => { this._bindingDraft = null; this._refreshAuditAfterSave = false; this._resetNodeBrowser(); }}>Cancel</button>
        </div>
      </div>
    `;
  }

  _renderBindingForm() {
    const d = this._bindingDraft;
    if (!d) return nothing;
    const editing = !!d.binding_id;
    const inGroupsStep = this._pickerStep === "groups";
    return html`<div class="panel binding-form" style="padding:18px;margin-bottom:18px">
      <h2 class="section-title">${editing ? "Edit visibility" : "Set visibility"}</h2>
      <div class="layout-2">
        <div>
          ${this._selectedNodeLabel
            ? html`<div class="selected-node">
                <div class="k">Selected target</div>
                <strong>${this._selectedNodeLabel}</strong>
                <div style="margin-top:6px;font-size:0.8rem;color:var(--muted)">${this._dashboardTitle(d.dashboard_url_path)}</div>
                ${(d.include || []).length
                  ? html`<div class="chip-row" style="margin-top:10px">
                      ${(d.include || []).map((id) => html`<span class="pill">${this._groupName(id)}</span>`)}
                    </div>`
                  : nothing}
                ${(d.exclude || []).length
                  ? html`<div class="chip-row" style="margin-top:6px">
                      ${(d.exclude || []).map((id) => html`<span class="pill warn">not ${this._groupName(id)}</span>`)}
                    </div>`
                  : nothing}
              </div>`
            : html`<div class="hint">Open the visual picker and choose the dashboard, and then dashboard element you want to manage visibility for.</div>`}
          <div class="toolbar" style="margin-top:14px">
            <button class="btn btn-primary btn-sm" type="button" ?disabled=${this._busy}
              @click=${() => this._openDashboardPicker()}>
              ${this._pickerStep === "closed" ? "Open visual picker" : "Show dashboards"}
            </button>
            ${this._pickerStep !== "closed"
              ? html`<button class="btn btn-ghost btn-sm" type="button"
                  @click=${() => (this._pickerStep = "closed")}>Hide picker</button>`
              : nothing}
            ${this._selectedNodeLabel && this._pickerStep !== "groups"
              ? html`<button class="btn btn-ghost btn-sm" type="button"
                  @click=${() => (this._pickerStep = "groups")}>Choose groups →</button>`
              : nothing}
          </div>
          ${!inGroupsStep
            ? html`<div class="toolbar" style="margin-top:10px">
                <button class="btn btn-ghost" @click=${() => { this._bindingDraft = null; this._refreshAuditAfterSave = false; this._resetNodeBrowser(); }}>Cancel</button>
              </div>`
            : nothing}
        </div>
        <div>
          ${this._renderLocatorPicker()}
        </div>
      </div>
    </div>`;
  }

  async _runVisibilityAudit() {
    const path = (this._auditDashboard || this._dashboards[0]?.url_path || "lovelace").trim();
    if (!path) {
      this._error = "Pick a dashboard to audit";
      return;
    }
    this._auditDashboard = path;
    this._auditBusy = true;
    this._error = "";
    try {
      const result = await this.hass.connection.sendMessagePromise({
        type: `${DOMAIN}/visibility_audit`,
        dashboard_url_path: path,
      });
      this._auditReport = result || null;
      this._auditExpanded = {};
    } catch (err) {
      this._auditReport = null;
      this._error = err?.message || String(err);
    } finally {
      this._auditBusy = false;
    }
  }

  _renderVisibilityAudit() {
    const dashes = this._dashboards.length
      ? this._dashboards
      : [{ url_path: "lovelace", title: "Overview" }];
    const current = this._auditDashboard || dashes[0]?.url_path || "lovelace";
    const report = this._auditReport;
    const rows = this._sortedAuditRows(report?.elements || []);
    const summary = report?.summary;
    return html`
      <div class="panel" style="margin-top:18px;padding:18px">
        <h2 class="section-title">Visibility audit</h2>
        <p class="hint" style="margin:0 0 12px">
          Pick a dashboard to list elements that already have people condition visibility. Source will be Viz Groups when visibility is managed by this integration, or Manual Dashboard Config when visibility was set directly on the dashboard.
        </p>
        <div class="toolbar" style="margin:0 0 12px">
          <div class="field" style="margin:0;min-width:220px;flex:1">
            <label>Dashboard</label>
            <select .value=${current}
              @change=${(e) => { this._auditDashboard = e.target.value; this._auditReport = null; this._auditExpanded = {}; }}>
              ${dashes.map((d) => html`<option value=${d.url_path}>${d.title || d.url_path}</option>`)}
            </select>
          </div>
          <button class="btn btn-primary" type="button"
            ?disabled=${this._busy || this._auditBusy}
            @click=${this._runVisibilityAudit}>
            ${this._auditBusy ? "Scanning…" : "Run audit"}
          </button>
        </div>
        ${summary
          ? html`<div class="chip-row" style="margin-bottom:12px">
              <span class="pill">${summary.with_user_visibility} with people visibility</span>
              <span class="pill ok">${summary.managed} Viz Groups</span>
              <span class="pill warn">${summary.outside} Manual Dashboard Config</span>
            </div>`
          : nothing}
        <div class="panel" style="border:0;border-top:1px solid var(--hg-divider);border-radius:0">
          <table>
            <thead>
              <tr>
                ${this._renderSortTh("audit", "element", "Element")}
                <th>Type</th>
                <th>Home Assistant Users</th>
                ${this._renderSortTh("audit", "source", "Source")}
              </tr>
            </thead>
            <tbody>
              ${!report
                ? html`<tr><td colspan="4">Run an audit to scan this dashboard.</td></tr>`
                : rows.length === 0
                  ? html`<tr><td colspan="4">No elements with people visibility on this dashboard.</td></tr>`
                  : rows.map((row, idx) => {
                      const userIds = row.lovelace_users || [];
                      const rowKey = row.fingerprint
                        || row.binding_id
                        || `${row.label || "row"}-${idx}`;
                      const open = !!this._auditExpanded[rowKey];
                      return html`
                      <tr>
                        <td>
                          <button type="button" class="audit-toggle"
                            aria-expanded=${open ? "true" : "false"}
                            @click=${() => {
                              this._auditExpanded = {
                                ...this._auditExpanded,
                                [rowKey]: !open,
                              };
                            }}>
                            <span class="audit-chevron ${open ? "open" : ""}" aria-hidden="true"></span>
                            <span class="audit-toggle-label">
                              <strong>${this._displayLabel(row.label || "Untitled")}</strong>
                              ${row.breadcrumb && this._displayLabel(row.breadcrumb) !== this._displayLabel(row.label || "")
                                ? html`<div style="font-size:0.8rem;color:var(--hg-text-secondary)">${this._displayLabel(row.breadcrumb)}</div>`
                                : nothing}
                            </span>
                          </button>
                        </td>
                        <td><code>${row.type || row.kind || "—"}</code></td>
                        <td>${userIds.length
                          ? html`<span class="pill">${userIds.length}</span>`
                          : "—"}</td>
                        <td>
                          ${row.status === "managed"
                            ? html`<span class="pill ok has-tip"
                                data-tip=${`Managed by Viz Groups binding ${row.binding_id || ""}${row.binding_label ? ` (${row.binding_label})` : ""}${row.binding_stale ? " — stale" : ""}`}>
                                Viz Groups
                              </span>`
                            : html`<div class="audit-source">
                                <span class="pill warn has-tip"
                                  data-tip="People visibility exists in the dashboard YAML/UI, but no matching Viz Groups binding.">
                                  Manual Dashboard Config
                                </span>
                                <button type="button" class="btn btn-primary btn-sm has-tip"
                                  data-tip="Open Set visibility with this element already selected"
                                  @click=${() => this._openConvertFromAudit(row)}>
                                  Convert
                                </button>
                              </div>`}
                        </td>
                      </tr>
                      ${open
                        ? html`<tr class="audit-detail">
                            <td colspan="4">
                              <div class="audit-users-block">
                                <div class="audit-users-head">
                                  <div class="audit-users-subhead">Home Assistant Users</div>
                                  ${userIds.length
                                    ? html`<button type="button" class="btn btn-ghost btn-sm has-tip"
                                        data-tip="Copy granted user IDs to clipboard"
                                        @click=${() => this._copyAuditUserIds(userIds)}>Copy</button>`
                                    : nothing}
                                  ${this._clipStatus
                                    ? html`<span class="clip-status">${this._clipStatus}</span>`
                                    : nothing}
                                </div>
                                ${userIds.length
                                  ? html`<ul class="audit-users">
                                      ${userIds.map((id) => {
                                        const u = this._users.find((x) => x.id === id);
                                        return html`<li>
                                          <div class="avatar">${this._initials(u?.name || id)}</div>
                                          <div class="member-meta">
                                            <strong>${u?.name || id}</strong>
                                            <span>${id}</span>
                                          </div>
                                        </li>`;
                                      })}
                                    </ul>`
                                  : html`<div class="hint" style="margin:0">No Home Assistant users on this visibility rule.</div>`}
                              </div>
                            </td>
                          </tr>`
                        : nothing}`;
                    })}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

    _renderBindings() {
    return html`
      <div class="hero">
        <h1>Manage visibility</h1>
        <p>You can control access to any dashboard element by setting the visibility on this page.</p>
      </div>
      <div class="toolbar">
        <button class="btn btn-primary" @click=${this._openBindingCreate}>Set visibility</button>
        <span class="spacer"></span>
        <button class="btn btn-ghost has-tip" data-tip="Refreshes the status column."
          ?disabled=${this._busy} @click=${() => this._sync(true)}>Refresh statuses</button>
        <button class="btn btn-ghost has-tip" data-tip="Synchronize visibility settings with dashboards."
          ?disabled=${this._busy} @click=${() => this._sync(false)}>Sync now</button>
      </div>
      ${this._renderBindingForm()}
      <div class="panel">
        <table>
          <thead><tr>
            ${this._renderSortTh("bindings", "element", "Element")}
            ${this._renderSortTh("bindings", "dashboard", "Dashboard")}
            <th>Include</th>
            <th>Exclude</th>
            ${this._renderSortTh("bindings", "status", "Status")}
            <th></th>
          </tr></thead>
          <tbody>
            ${this._bindings.length === 0
              ? html`<tr><td colspan="6">No visibility rules yet.</td></tr>`
              : this._sortedBindings().map(
                  (b) => {
                    const label = this._displayLabel(b.label || b.id);
                    const crumb = this._displayLabel(
                      b.breadcrumb ||
                      this._locatorSummary(b.locator, b.fingerprint, "") ||
                      ""
                    );
                    return html`<tr class="row-click" @click=${() => this._openEditBinding(b)}>
                    <td>
                      <strong>${label}</strong>
                      ${crumb && crumb !== label
                        ? html`<div class="muted" style="font-size:0.8rem;opacity:0.75;margin-top:2px">${crumb}</div>`
                        : nothing}
                    </td>
                    <td>${this._dashboardTitle(b.dashboard_url_path)}</td>
                    <td><div class="chip-row">${(b.expression?.include || []).map((id) => html`<span class="pill">${this._groupName(id)}</span>`)}</div></td>
                    <td><div class="chip-row">${(b.expression?.exclude || []).map((id) => html`<span class="pill warn">${this._groupName(id)}</span>`)}</div></td>
                    <td>${b.stale ? html`<span class="pill warn">stale</span>` : html`<span class="pill ok">OK</span>`}</td>
                    <td>
                      <div class="row-actions" @click=${(e) => e.stopPropagation()}>
                        <button class="btn btn-ghost btn-sm" @click=${() => this._openEditBinding(b)}>Edit</button>
                        <button class="btn btn-danger btn-sm" @click=${() => this._deleteBinding(b.id)}>Remove</button>
                      </div>
                    </td>
                  </tr>`;
                  })}
          </tbody>
        </table>
      </div>
      ${this._renderVisibilityAudit()}
    `;
  }

  _renderAutomations() {
    const g = this._groups[0];
    return html`
      <div class="hero">
        <h1>Conditionals</h1>
        <p>As an advanced feature, you can use membership in a group or non-membership in a group as a condition to your automations and scripts.</p>
      </div>
      ${g
        ? html`<div class="yaml-block">${this._automationYaml(g)}</div>`
        : html`<div class="callout">Create a group first to preview the template.</div>`}
      <div class="panel" style="margin-top:18px;padding:18px">
        <h2 class="section-title">All group sensors</h2>
        <div>
          ${this._groups.map((group) => {
            const entityId = this._sensorEntityId(group);
            const ids = group.effective_user_ids
              || (group.members || [])
                .filter((m) => !m.type || m.type === "user")
                .map((m) => m.id)
                .filter(Boolean);
            const fallbackIds = ids.length ? ids : (group.member_user_ids || []);
            const names = (group.members || [])
              .filter((m) => !m.type || m.type === "user")
              .map((m) => m.name || m.id)
              .filter(Boolean);
            const count = group.effective_user_count ?? fallbackIds.length;
            const nestedNames = (group.nested_groups || [])
              .map((m) => m.name || m.id)
              .filter(Boolean);
            return html`<div class="sensor-item">
              <strong>${group.name}</strong>
              <div style="margin:4px 0">${this._renderKindChip(group.kind)}</div>
              <div class="sensor-entity"><code>${entityId}</code></div>
              <details class="sensor-more">
                <summary>More attributes</summary>
                <ul class="sensor-attrs">
                  <li><span class="k">State</span><span class="v">${count} (effective users)</span></li>
                  <li><span class="k">Type</span><span class="v">${this._kindLabel(group.kind)}</span></li>
                  <li><span class="k">Group ID</span><span class="v"><code>${group.id}</code></span></li>
                  <li><span class="k">Members</span><span class="v">${fallbackIds.length ? fallbackIds.join(", ") : "—"}</span></li>
                  <li><span class="k">Member names</span><span class="v">${names.length ? names.join(", ") : "—"}</span></li>
                  <li><span class="k">Nested groups</span><span class="v">${nestedNames.length ? nestedNames.join(", ") : "—"}</span></li>
                  <li><span class="k">Description</span><span class="v">${group.description || "—"}</span></li>
                  <li><span class="k">Icon</span><span class="v"><code>${group.icon || "mdi:account-group"}</code></span></li>
                </ul>
              </details>
            </div>`;
          })}
        </div>
      </div>
    `;
  }

  _ensureSiteSyncDraft() {
    if (this._siteSyncDraft) return;
    const s = this._siteSync;
    this._siteSyncDraft = {
      enabled: !!s.enabled,
      local_site_id: s.local_site_id || "",
      hub_site_id: s.hub_site_id || "",
      transport: s.transport || "tailscale",
      auto_provision: !!s.auto_provision,
      peers: (s.peers || []).map((p) => ({
        site_id: p.site_id || "",
        label: p.label || "",
        base_url: p.base_url || "",
        token: "",
        has_token: !!p.has_token,
        last_sync: p.last_sync || null,
        last_error: p.last_error || null,
      })),
      drive: {
        enabled: !!(s.drive && s.drive.enabled),
        folder_path: (s.drive && s.drive.folder_path) || "",
      },
    };
  }

  _siteSyncPeerOptions() {
    const d = this._siteSyncDraft || this._siteSync;
    const ids = new Set();
    const out = [];
    const local = (d.local_site_id || "").trim();
    if (local) {
      ids.add(local);
      out.push({ site_id: local, label: `${local} (this site)` });
    }
    for (const p of d.peers || []) {
      const sid = (p.site_id || "").trim();
      if (!sid || ids.has(sid)) continue;
      ids.add(sid);
      out.push({ site_id: sid, label: p.label || sid });
    }
    return out;
  }

  async _saveSiteSync() {
    this._ensureSiteSyncDraft();
    const d = this._siteSyncDraft;
    await this._call("site_sync_save", {
      enabled: !!d.enabled,
      local_site_id: (d.local_site_id || "").trim(),
      hub_site_id: (d.hub_site_id || "").trim(),
      transport: d.transport || "tailscale",
      auto_provision: !!d.auto_provision,
      peers: (d.peers || []).map((p) => ({
        site_id: (p.site_id || "").trim(),
        label: (p.label || p.site_id || "").trim(),
        base_url: (p.base_url || "").trim(),
        token: (p.token || "").trim(),
      })),
      drive: {
        enabled: !!(d.drive && d.drive.enabled),
        folder_path: (d.drive && d.drive.folder_path) || "",
      },
    });
    this._setClipStatus("Cross-site settings saved");
  }

  _addPeerRow() {
    this._ensureSiteSyncDraft();
    const peers = [...(this._siteSyncDraft.peers || [])];
    peers.push({
      site_id: "",
      label: "",
      base_url: "http://site-b.example.com:8123",
      token: "",
      has_token: false,
    });
    this._siteSyncDraft = { ...this._siteSyncDraft, peers };
  }

  _updatePeer(idx, patch) {
    this._ensureSiteSyncDraft();
    const peers = (this._siteSyncDraft.peers || []).map((p, i) =>
      i === idx ? { ...p, ...patch } : p
    );
    this._siteSyncDraft = { ...this._siteSyncDraft, peers };
  }

  _removePeer(idx) {
    this._ensureSiteSyncDraft();
    const peers = (this._siteSyncDraft.peers || []).filter((_, i) => i !== idx);
    this._siteSyncDraft = { ...this._siteSyncDraft, peers };
  }

  async _pullFromHub() {
    await this._call("site_sync_pull", { dry_run: false });
    this._setClipStatus("Pulled Role membership from hub");
  }

  async _driveExport() {
    await this._call("site_sync_drive_export", {});
    this._setClipStatus("Wrote Drive-scaffold export");
  }

  async _driveImport() {
    await this._call("site_sync_drive_import", { dry_run: false });
    this._setClipStatus("Imported Role sync from Drive folder");
  }

  async _runMatch() {
    const m = this._matchDraft || {};
    if (!m.local_user_id || !m.remote_site_id || !m.remote_user_id) {
      this._error = "Pick a local user, remote site, and remote user id to match.";
      return;
    }
    await this._call("site_sync_match", {
      local_user_id: m.local_user_id,
      remote_site_id: m.remote_site_id,
      remote_user_id: m.remote_user_id,
      label: m.label || "",
    });
    this._matchDraft = { local_user_id: "", remote_site_id: m.remote_site_id, remote_user_id: "", label: "" };
    this._setClipStatus("Users matched across sites");
  }

  async _unmatchLink(personLinkId, siteId) {
    const label = siteId ? `Remove ${siteId} from this link?` : "Dissolve this person link?";
    if (!confirm(label)) return;
    await this._call("site_sync_unmatch", {
      person_link_id: personLinkId,
      ...(siteId ? { site_id: siteId } : {}),
    });
  }

  async _runPropose() {
    let remoteUsers = [];
    const raw = (this._proposeRemoteUsersJson || "").trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        remoteUsers = Array.isArray(parsed) ? parsed : (parsed.users || []);
      } catch {
        this._error = "Remote users JSON is invalid. Use a list of {id,name,username,oidc_sub}.";
        return;
      }
    }
    const remoteSite = (this._proposeRemoteSite || "").trim();
    if (!remoteSite) {
      this._error = "Choose a remote site for auto-match.";
      return;
    }
    const result = await this._call("site_sync_propose", {
      remote_site_id: remoteSite,
      remote_users: remoteUsers,
    });
    this._proposeResult = result;
  }

  async _acceptProposal(proposal) {
    await this._call("site_sync_accept_proposal", { proposal });
    this._setClipStatus("Accepted match proposal");
  }

  _renderSiteSync() {
    this._ensureSiteSyncDraft();
    const d = this._siteSyncDraft;
    const live = this._siteSync;
    const section = this._siteSyncSection || "setup";
    const peerOpts = this._siteSyncPeerOptions();
    return html`
      <div class="hero">
        <h1>Cross-site Role sync</h1>
        <p>Optional. Sync Role membership across Home Assistant sites. Access groups and visibility stay local.</p>
      </div>
      <div class="filter-tabs" role="tablist" aria-label="Cross-site sections">
        <button type="button" class="${section === "setup" ? "active" : ""}"
          @click=${() => (this._siteSyncSection = "setup")}>Setup</button>
        <button type="button" class="${section === "links" ? "active" : ""}"
          @click=${() => (this._siteSyncSection = "links")}>People links</button>
        <button type="button" class="${section === "sync" ? "active" : ""}"
          @click=${() => (this._siteSyncSection = "sync")}>Sync</button>
      </div>
      ${section === "setup" ? this._renderSiteSyncSetup(d, live, peerOpts) : nothing}
      ${section === "links" ? this._renderSiteSyncLinks(live, peerOpts) : nothing}
      ${section === "sync" ? this._renderSiteSyncActions(d, live) : nothing}
    `;
  }

  _renderSiteSyncSetup(d, live, peerOpts) {
    return html`
      <div class="panel" style="padding:18px;margin-bottom:16px">
        <div class="toggle-row">
          <input id="hg-ss-enabled" type="checkbox" .checked=${!!d.enabled}
            @change=${(e) => (this._siteSyncDraft = { ...d, enabled: e.target.checked })} />
          <label for="hg-ss-enabled"><strong>Enable cross-site Role sync</strong> (off by default)</label>
        </div>
        <p class="hint">When enabled, Role groups can sync. Access groups and dashboard bindings never sync.</p>
        <div class="site-form">
          <div class="row-2">
            <div class="field">
              <label>This site id</label>
              <input placeholder="site-a"
                .value=${d.local_site_id}
                @input=${(e) => (this._siteSyncDraft = { ...d, local_site_id: e.target.value })} />
            </div>
            <div class="field">
              <label>Hub site</label>
              <select .value=${d.hub_site_id}
                @change=${(e) => (this._siteSyncDraft = { ...d, hub_site_id: e.target.value })}>
                <option value="">Select hub…</option>
                ${peerOpts.map((p) => html`
                  <option value=${p.site_id} ?selected=${p.site_id === d.hub_site_id}>${p.label}</option>
                `)}
                ${(d.local_site_id || "").trim() && !peerOpts.some((p) => p.site_id === d.local_site_id)
                  ? html`<option value=${d.local_site_id}>${d.local_site_id} (this site)</option>`
                  : nothing}
              </select>
              <span class="hint">Hub owns Role membership. Peers pull from the hub.</span>
            </div>
          </div>
          <div class="field">
            <label>Transport</label>
            <select .value=${d.transport || "tailscale"}
              @change=${(e) => (this._siteSyncDraft = { ...d, transport: e.target.value })}>
              <option value="tailscale">Tailscale / direct HTTP (primary)</option>
              <option value="drive">Shared folder / Drive scaffold</option>
            </select>
            <span class="hint">Only settings for the selected transport are shown below.</span>
          </div>
          <div class="toggle-row">
            <input id="hg-ss-provision" type="checkbox" .checked=${!!d.auto_provision}
              @change=${(e) => (this._siteSyncDraft = { ...d, auto_provision: e.target.checked })} />
            <label for="hg-ss-provision">Auto-provision missing users (keep off — prefer OIDC first login)</label>
          </div>
        </div>
        ${(d.transport || "tailscale") === "drive"
          ? html`
              <h2 class="section-title">Drive folder</h2>
              <p class="hint">No cloud secrets in Viz Groups. Point a local folder that your Drive/rclone tool mirrors.</p>
              <div class="field">
                <label>Local folder path</label>
                <input placeholder="vizgroups-sync"
                  .value=${(d.drive && d.drive.folder_path) || ""}
                  @input=${(e) => (this._siteSyncDraft = {
                    ...d,
                    drive: { ...(d.drive || {}), folder_path: e.target.value, enabled: !!e.target.value },
                  })} />
              </div>
            `
          : html`
              <h2 class="section-title">Peer sites</h2>
              <p class="hint">Use stable site ids and peer base URLs (placeholders like site-b.example.com). Store a long-lived access token per peer on this instance only.</p>
              ${(d.peers || []).map((p, idx) => html`
                <div class="peer-card">
                  <div class="site-form">
                    <div class="row-2">
                      <div class="field"><label>Site id</label>
                        <input placeholder="site-b" .value=${p.site_id}
                          @input=${(e) => this._updatePeer(idx, { site_id: e.target.value })} />
                      </div>
                      <div class="field"><label>Label</label>
                        <input placeholder="Site B" .value=${p.label}
                          @input=${(e) => this._updatePeer(idx, { label: e.target.value })} />
                      </div>
                    </div>
                    <div class="field"><label>Base URL</label>
                      <input placeholder="http://site-b.example.com:8123" .value=${p.base_url}
                        @input=${(e) => this._updatePeer(idx, { base_url: e.target.value })} />
                    </div>
                    <div class="field"><label>Access token ${p.has_token ? "(saved — leave blank to keep)" : ""}</label>
                      <input type="password" autocomplete="off" placeholder="HA long-lived token"
                        .value=${p.token || ""}
                        @input=${(e) => this._updatePeer(idx, { token: e.target.value })} />
                    </div>
                    ${p.last_sync ? html`<div class="hint">Last sync: ${p.last_sync}</div>` : nothing}
                    ${p.last_error ? html`<div class="error">${p.last_error}</div>` : nothing}
                  </div>
                  <div class="toolbar">
                    <button type="button" class="btn btn-danger btn-sm" @click=${() => this._removePeer(idx)}>Remove peer</button>
                  </div>
                </div>
              `)}
              <div class="toolbar">
                <button type="button" class="btn btn-ghost" @click=${() => this._addPeerRow()}>Add peer</button>
              </div>
            `}
        ${live.last_error ? html`<div class="error" style="margin-top:12px">${live.last_error}</div>` : nothing}
        <div class="toolbar" style="margin-top:16px">
          <button class="btn btn-primary" ?disabled=${this._busy} @click=${() => this._saveSiteSync()}>Save settings</button>
        </div>
      </div>
    `;
  }

  _renderSiteSyncLinks(live, peerOpts) {
    const links = live.person_links || [];
    const m = this._matchDraft || {};
    const proposals = this._proposeResult?.proposals || [];
    const suggestions = this._proposeResult?.suggestions || [];
    const ambiguous = this._proposeResult?.ambiguous || [];
    return html`
      <div class="panel" style="padding:18px;margin-bottom:16px">
        <h2 class="section-title">Manual match</h2>
        <p class="hint">Required fallback when OIDC hashed sub isn’t available. Match or unmatch anytime.</p>
        <div class="site-form">
          <div class="row-2">
            <div class="field"><label>Local user</label>
              <select .value=${m.local_user_id}
                @change=${(e) => (this._matchDraft = { ...m, local_user_id: e.target.value })}>
                <option value="">Select…</option>
                ${this._users.map((u) => html`
                  <option value=${u.id}>${u.name}${u.is_oidc ? " (OIDC)" : ""}${u.username ? ` · ${u.username}` : ""}</option>
                `)}
              </select>
            </div>
            <div class="field"><label>Remote site</label>
              <select .value=${m.remote_site_id}
                @change=${(e) => (this._matchDraft = { ...m, remote_site_id: e.target.value })}>
                <option value="">Select…</option>
                ${peerOpts.filter((p) => p.site_id !== live.local_site_id).map((p) => html`
                  <option value=${p.site_id}>${p.label}</option>
                `)}
              </select>
            </div>
          </div>
          <div class="row-2">
            <div class="field"><label>Remote user id</label>
              <input placeholder="user id on that site" .value=${m.remote_user_id || ""}
                @input=${(e) => (this._matchDraft = { ...m, remote_user_id: e.target.value })} />
            </div>
            <div class="field"><label>Label (optional)</label>
              <input placeholder="Alex Teacher" .value=${m.label || ""}
                @input=${(e) => (this._matchDraft = { ...m, label: e.target.value })} />
            </div>
          </div>
        </div>
        <div class="toolbar">
          <button class="btn btn-primary" ?disabled=${this._busy} @click=${() => this._runMatch()}>Match users</button>
        </div>
      </div>

      <div class="panel" style="padding:18px;margin-bottom:16px">
        <h2 class="section-title">Auto-match review</h2>
        <p class="hint">Primary key: hashed OIDC sub (same issuer). Username/email when unique. Display names are suggestions only.</p>
        <div class="site-form">
          <div class="field"><label>Remote site</label>
            <select .value=${this._proposeRemoteSite}
              @change=${(e) => (this._proposeRemoteSite = e.target.value)}>
              <option value="">Select…</option>
              ${peerOpts.filter((p) => p.site_id !== live.local_site_id).map((p) => html`
                <option value=${p.site_id}>${p.label}</option>
              `)}
            </select>
          </div>
          <div class="field"><label>Remote users JSON (optional paste from peer export)</label>
            <textarea rows="4" placeholder='[{"id":"…","name":"Alex","oidc_sub":"…","username":"alex"}]'
              .value=${this._proposeRemoteUsersJson}
              @input=${(e) => (this._proposeRemoteUsersJson = e.target.value)}></textarea>
          </div>
        </div>
        <div class="toolbar">
          <button class="btn btn-ghost" ?disabled=${this._busy} @click=${() => this._runPropose()}>Scan matches</button>
        </div>
        ${proposals.length
          ? html`<h3 class="section-title" style="margin-top:14px">Proposed (auto)</h3>
              ${proposals.map((p) => html`
                <div class="link-row">
                  <span>${p.label || p.local_user_id} → ${p.remote_user_id}</span>
                  <span class="pill">${p.match_key}</span>
                  <button class="btn btn-primary btn-sm" ?disabled=${this._busy}
                    @click=${() => this._acceptProposal(p)}>Accept</button>
                </div>
              `)}`
          : nothing}
        ${suggestions.length
          ? html`<h3 class="section-title" style="margin-top:14px">Suggested — confirm</h3>
              ${suggestions.map((s) => html`
                <div class="link-row">
                  <span>${s.label || s.local_user_id}</span>
                  <span class="hint">${s.note || "Confirm manually"}</span>
                  <span class="pill">${(s.remote_user_ids || []).join(", ")}</span>
                </div>
              `)}`
          : nothing}
        ${ambiguous.length
          ? html`<h3 class="section-title" style="margin-top:14px">Ambiguous</h3>
              <p class="hint">Use manual match for these.</p>`
          : nothing}
      </div>

      <div class="panel" style="padding:18px">
        <h2 class="section-title">Link directory</h2>
        ${links.length === 0
          ? html`<p class="hint">No cross-site person links yet.</p>`
          : links.map((link) => html`
              <div class="link-row">
                <strong>${link.label || link.person_link_id}</strong>
                ${Object.entries(link.sites || {}).map(([siteId, entry]) => html`
                  <span class="pill">${siteId}: ${(entry && entry.user_id) || "?"}
                    <span class="hint"> · ${(entry && entry.match) || "manual"}</span>
                  </span>
                  <button type="button" class="btn btn-ghost btn-sm"
                    @click=${() => this._unmatchLink(link.person_link_id, siteId)}>Unmatch ${siteId}</button>
                `)}
                <button type="button" class="btn btn-danger btn-sm"
                  @click=${() => this._unmatchLink(link.person_link_id, null)}>Dissolve</button>
              </div>
            `)}
      </div>
    `;
  }

  _renderSiteSyncActions(d, live) {
    const synced = Object.entries(live.synced_roles || {});
    const enabled = !!(live.enabled);
    const transport = d.transport || live.transport || "tailscale";
    const drivePath = (d.drive && d.drive.folder_path) || "";
    return html`
      <div class="panel" style="padding:18px;margin-bottom:16px">
        <h2 class="section-title">Pull / export</h2>
        ${!enabled
          ? html`<p class="hint">Enable cross-site Role sync in Setup first.</p>`
          : transport === "drive"
            ? html`<p class="hint">Transport is Drive folder. Import/export Role sync via the local mirrored path.</p>`
            : html`<p class="hint">
                ${this._siteSyncIsHub
                  ? "This site is the hub. Peers pull Role membership from here over Tailscale HTTP."
                  : `Pull Role membership from hub ${live.hub_site_id || "(unset)"}.`}
              </p>`}
        <div class="toolbar">
          ${transport === "drive"
            ? html`
                <button class="btn btn-ghost" ?disabled=${this._busy || !drivePath}
                  @click=${() => this._driveExport()}>Write Drive folder export</button>
                <button class="btn btn-ghost" ?disabled=${this._busy || !enabled || !drivePath}
                  @click=${() => this._driveImport()}>Import from Drive folder</button>
              `
            : this._siteSyncIsHub
              ? html`<button class="btn btn-ghost" ?disabled=${this._busy || !enabled}
                  @click=${async () => {
                    const doc = await this._call("site_sync_export", {});
                    console.info("Viz Groups hub export", doc);
                    this._setClipStatus("Hub export ready (see browser console)");
                  }}>Preview hub export</button>`
              : html`<button class="btn btn-primary" ?disabled=${this._busy || !enabled}
                  @click=${() => this._pullFromHub()}>Sync now from hub</button>`}
        </div>
        ${live.last_pull ? html`<p class="hint" style="margin-top:10px">Last pull: ${live.last_pull}</p>` : nothing}
      </div>
      <div class="panel" style="padding:18px">
        <h2 class="section-title">Synced Roles</h2>
        ${synced.length === 0
          ? html`<p class="hint">No synced Roles on this site yet.</p>`
          : html`<table>
              <thead><tr><th>Role</th><th>Status</th><th>Local-only</th></tr></thead>
              <tbody>
                ${synced.map(([gid, meta]) => html`
                  <tr>
                    <td>
                      <span class="pill multi-site">${this._renderHaIcon("mdi:earth")}</span>
                      <strong>${meta.name || gid}</strong>
                      <div class="hint">${gid}</div>
                    </td>
                    <td>${meta.diverged
                      ? html`<span class="pill diverged">Doesn’t match hub</span>`
                      : html`<span class="pill">In sync</span>`}</td>
                    <td>${(meta.local_only_user_ids || []).length || 0}</td>
                  </tr>
                `)}
              </tbody>
            </table>`}
      </div>
    `;
  }
}

if (!customElements.get("vizgroups-panel")) {
  customElements.define("vizgroups-panel", VizGroupsPanel);
} else {
  // Soft-reload / cache-bust: keep existing element class.
}



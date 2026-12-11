/**
 * SCODA Desktop — Generic Viewer
 * Manifest-driven frontend for browsing SCODA data packages
 */

// API_BASE is injected by the template: const API_BASE = '/api/{package_name}';
// It is expected to be defined before this script runs.

// Resolve manifest source URLs (e.g. /api/genus/123) to the package-scoped API base.
function resolveApiUrl(path) {
    if (path.startsWith('/api/')) {
        return API_BASE + path.slice(4); // /api/xyz → ${API_BASE}/xyz
    }
    return path;
}

// Defaults
const BOOLEAN_TRUE_LABEL = 'True';
const BOOLEAN_FALSE_LABEL = 'False';

// State
let selectedLeafId = null;
let detailModal = null;
let currentItems = [];  // Store current leaf items for filtering
let showOnlyValid = true;  // Filter state

// Admin mode state
let appMode = 'viewer';  // Set from manifest response
let overlayReadonly = false;  // Set from manifest response: hide annotation add/delete
let entitySchemas = null; // Loaded from /api/entities

// Manifest state
let manifest = null;
let currentView = null;
let currentTreeViewKey = null;  // Which manifest view key is the active tree view
let tableViewData = [];
let tableViewSort = null;
let tableViewSearchTerm = '';

// Shared query cache — fetch once, reuse across search index + tab views
let queryCache = {};

// Global controls state (populated from manifest.global_controls)
let globalControls = {};

// Compare mode state (legacy, kept for backward compat — unused by compound views)
let compareMode = false;

// Compound view state
let compoundControls = {};         // local control values for active compound view
let compoundCurrentSubView = null; // active sub-view key
let compoundViewKey = null;        // active compound view key

// Global search state
let searchIndex = null;
let searchIndexLoading = false;
let searchResults = [];
let searchHighlightIndex = -1;
let searchExpandedCategories = {};
let searchDebounceTimer = null;
let searchCategories = [];

// Meta-package state
let isMetaPackage = false;
let metaManifestData = null;

// Initialize
document.addEventListener('DOMContentLoaded', async () => {
    detailModal = new bootstrap.Modal(document.getElementById('detailModal'));
    await loadManifest();

    // Meta-package: render dedicated UI
    if (isMetaPackage) {
        renderMetaPackageUI();
        return;
    }

    // Supergroup map landing: show map first, defer tabs
    if (manifest && manifest.supergroup_map) {
        showMapLanding();
        // Preload tabs but don't show yet
        initGlobalSearch();
        preloadSearchIndex();
        return;
    }

    // Determine initial view from manifest
    if (manifest && manifest.views) {
        const viewKeys = Object.keys(manifest.views).filter(k => manifest.views[k].type !== 'detail');
        if (manifest.default_view && manifest.views[manifest.default_view]) {
            currentView = manifest.default_view;
        } else if (viewKeys.length > 0) {
            currentView = viewKeys[0];
        }
        if (currentView) {
            buildViewTabs();
            switchToView(currentView);
        }
    }

    // Global search — preload all data into shared cache
    initGlobalSearch();
    preloadSearchIndex();
});

/**
 * Load UI manifest from API (graceful degradation if unavailable)
 */
async function loadManifest() {
    try {
        const response = await fetch(`${API_BASE}/manifest`);
        if (!response.ok) return;
        const data = await response.json();
        manifest = data.manifest;

        // Normalize legacy view types to unified hierarchy
        if (manifest && manifest.views) {
            for (const key of Object.keys(manifest.views)) {
                normalizeViewDef(manifest.views[key]);
            }
        }

        // Parse global controls (e.g. profile selectors)
        if (manifest && manifest.global_controls) {
            // Load saved preferences from overlay DB
            let savedPrefs = {};
            try {
                const prefResp = await fetch(`${API_BASE}/preferences`);
                if (prefResp.ok) savedPrefs = await prefResp.json();
            } catch (e) { /* use defaults */ }
            for (const ctrl of manifest.global_controls) {
                globalControls[ctrl.param] = (ctrl.param in savedPrefs) ? savedPrefs[ctrl.param] : ctrl.default;
            }
            // Sync provenance_id to match supergroup_id on load
            if (manifest.supergroup_map && globalControls.supergroup_id) {
                const sg = manifest.supergroup_map.supergroups.find(s => s.id === globalControls.supergroup_id);
                if (sg && sg.provenance_ids && !sg.provenance_ids.includes(globalControls.provenance_id)) {
                    globalControls.provenance_id = sg.provenance_ids[0];
                }
            }
            renderGlobalControls();
        }

        // Detect meta-package
        if (data.kind === 'meta-package') {
            isMetaPackage = true;
            metaManifestData = data;
        }

        // Capture admin mode
        if (data.mode) appMode = data.mode;
        overlayReadonly = !!data.overlay_readonly;

        // Load entity schemas if admin mode
        if (appMode === 'admin') {
            try {
                const schemaResp = await fetch(`${API_BASE}/entities`);
                if (schemaResp.ok) entitySchemas = await schemaResp.json();
            } catch (e) { /* no editable entities */ }
        }

        buildViewTabs();

        // Show package name as main title with Home breadcrumb
        const titleEl = document.getElementById('navbar-title');
        const subtitleEl = document.getElementById('navbar-subtitle');
        const sepEl = document.getElementById('navbar-sep');
        if (data.package && data.package.name) {
            if (titleEl) titleEl.textContent = `${data.package.name} v${data.package.version}`;
            if (sepEl) sepEl.style.display = '';
            document.title = `${data.package.name} v${data.package.version}`;
        } else {
            if (titleEl) titleEl.textContent = '';
            if (sepEl) sepEl.style.display = 'none';
        }

        // Show engine info on the right side of navbar
        const engineInfoEl = document.getElementById('navbar-engine-info');
        if (engineInfoEl && (data.engine_name || data.engine_version)) {
            const name = data.engine_name || 'SCODA Desktop';
            const ver = data.engine_version ? ` v${data.engine_version}` : '';
            engineInfoEl.textContent = `Powered by ${name}${ver}`;
        }

        // Hide Hub Refresh button in Desktop mode (no /api/hub/sync endpoint)
        if ((data.engine_name || 'SCODA Desktop') === 'SCODA Desktop') {
            const hubBtn = document.getElementById('hub-refresh-btn');
            if (hubBtn) hubBtn.style.display = 'none';
        }
    } catch (error) {
        // Graceful degradation: manifest unavailable, use existing UI
    }
}

/**
 * Render global controls (e.g. classification profile selector) into the tab bar.
 * Controls with compare_control: true are only shown when compareMode is active.
 */
async function renderGlobalControls() {
    const container = document.getElementById('global-controls');
    if (!container || !manifest || !manifest.global_controls) return;

    let html = '';
    for (const ctrl of manifest.global_controls) {
        if (ctrl.type === 'select' && (ctrl.source_query || ctrl.source)) {
            const isCompare = ctrl.compare_control;
            const hidden = isCompare && !compareMode ? ' style="display:none"' : '';
            html += `<div class="global-control-item" data-compare-control="${isCompare ? 'true' : 'false'}"${hidden}>
                <label class="global-control-label">${ctrl.label || ctrl.param}</label>
                <select class="global-control-select" data-param="${ctrl.param}" id="gc-${ctrl.param}">
                    <option value="">Loading...</option>
                </select>
            </div>`;
        }
    }
    container.innerHTML = html;

    // Populate select options
    for (const ctrl of manifest.global_controls) {
        if (ctrl.type !== 'select') continue;
        const sel = document.getElementById(`gc-${ctrl.param}`);
        if (!sel) continue;
        const valueKey = ctrl.value_key || 'id';
        const labelKey = ctrl.label_key || 'name';

        try {
            let rows;
            if (ctrl.source === 'supergroup_map' && manifest.supergroup_map) {
                // Static options from manifest supergroup_map
                rows = manifest.supergroup_map.supergroups || [];
            } else if (ctrl.source_query) {
                rows = await fetchQuery(ctrl.source_query);
            } else {
                continue;
            }

            sel.innerHTML = rows.map(r =>
                `<option value="${r[valueKey]}" ${r[valueKey] == globalControls[ctrl.param] ? 'selected' : ''}>${r[labelKey]}</option>`
            ).join('');

            sel.addEventListener('change', () => {
                const val = parseInt(sel.value, 10);
                globalControls[ctrl.param] = isNaN(val) ? sel.value : val;
                // Fire-and-forget save to overlay DB
                fetch(`${API_BASE}/preferences/${ctrl.param}`, {
                    method: 'PUT',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({value: globalControls[ctrl.param]})
                }).catch(() => {});

                // If supergroup changed, auto-update provenance
                if (ctrl.param === 'supergroup_id' && manifest.supergroup_map) {
                    const sg = manifest.supergroup_map.supergroups.find(s => s.id === globalControls.supergroup_id);
                    if (sg && sg.provenance_ids && sg.provenance_ids.length > 0) {
                        globalControls.provenance_id = sg.provenance_ids[0];
                        const pvSel = document.getElementById('gc-provenance_id');
                        if (pvSel) {
                            pvSel.value = sg.provenance_ids[0];
                            updateProvenanceFilter(sg.provenance_ids);
                        }
                    }
                }

                queryCache = {};
                switchToView(currentView);
            });

            // Apply initial provenance filter if supergroup is set
            if (ctrl.param === 'provenance_id' && manifest.supergroup_map) {
                const sg = manifest.supergroup_map.supergroups.find(s => s.id === globalControls.supergroup_id);
                if (sg && sg.provenance_ids) {
                    updateProvenanceFilter(sg.provenance_ids);
                }
            }
        } catch (e) {
            console.warn(`Failed to load options for ${ctrl.param}:`, e);
        }
    }
}


/**
 * Fetch a named query with caching. Returns cached rows if available.
 * @param {string} queryName - Named query to execute
 * @param {Object} [params] - Optional URL query parameters
 */
let _activeFetches = 0;
function _showLoading() {
    _activeFetches++;
    if (_activeFetches === 1) {
        document.body.classList.add('loading-active');
        const bar = document.getElementById('global-loading-bar');
        if (bar) bar.classList.add('active');
    }
}
function _hideLoading() {
    _activeFetches = Math.max(0, _activeFetches - 1);
    if (_activeFetches === 0) {
        document.body.classList.remove('loading-active');
        const bar = document.getElementById('global-loading-bar');
        if (bar) bar.classList.remove('active');
    }
}

async function fetchQuery(queryName, params) {
    const mergedParams = { ...globalControls, ...params };
    const hasParams = Object.keys(mergedParams).length > 0;
    const cacheKey = hasParams ? `${queryName}?${new URLSearchParams(mergedParams)}` : queryName;
    if (queryCache[cacheKey]) return queryCache[cacheKey];
    _showLoading();
    try {
        let url = `${API_BASE}/queries/${queryName}/execute`;
        if (hasParams) {
            url += '?' + new URLSearchParams(mergedParams);
        }
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Query failed: ${queryName}`);
        const data = await response.json();
        queryCache[cacheKey] = data.rows || [];
        return queryCache[cacheKey];
    } finally {
        _hideLoading();
    }
}

/**
 * Normalize legacy view definitions to unified hierarchy type.
 * type:"tree" + tree_options → type:"hierarchy", display:"tree", hierarchy_options + tree_display
 * type:"chart" + chart_options → type:"hierarchy", display:"nested_table", hierarchy_options + nested_table_display
 */
function normalizeViewDef(viewDef) {
    if (viewDef.type === 'tree' && viewDef.tree_options) {
        const to = viewDef.tree_options;
        viewDef.type = 'hierarchy';
        viewDef.display = 'tree';
        viewDef.hierarchy_options = {
            id_key: to.id_key || 'id',
            parent_key: to.parent_key || 'parent_id',
            label_key: to.label_key || 'name',
            rank_key: to.rank_key || 'rank',
            sort_by: 'label',
            order_key: to.id_key || 'id',
            skip_ranks: []
        };
        viewDef.tree_display = {
            leaf_rank: to.leaf_rank,
            count_key: to.count_key,
            on_node_info: to.on_node_info,
            item_query: to.item_query,
            item_param: to.item_param,
            item_columns: to.item_columns,
            on_item_click: to.on_item_click,
            item_valid_filter: to.item_valid_filter
        };
        delete viewDef.tree_options;
    } else if (viewDef.type === 'chart' && viewDef.chart_options) {
        const co = viewDef.chart_options;
        viewDef.type = 'hierarchy';
        viewDef.display = 'nested_table';
        viewDef.hierarchy_options = {
            id_key: co.id_key || 'id',
            parent_key: co.parent_key || 'parent_id',
            label_key: co.label_key || 'name',
            rank_key: co.rank_key || 'rank',
            sort_by: 'order_key',
            order_key: co.order_key || 'id',
            skip_ranks: co.skip_ranks || []
        };
        viewDef.nested_table_display = {
            color_key: co.color_key,
            rank_columns: co.rank_columns,
            value_column: co.value_column,
            cell_click: co.cell_click
        };
        delete viewDef.chart_options;
    }
    // Backward compat: display:"radial" + radial_display → display:"tree_chart" + tree_chart_options
    if (viewDef.type === 'hierarchy' && viewDef.display === 'radial') {
        viewDef.display = 'tree_chart';
        if (viewDef.radial_display && !viewDef.tree_chart_options) {
            viewDef.tree_chart_options = viewDef.radial_display;
            delete viewDef.radial_display;
        }
    }
    return viewDef;
}

/**
 * Build view tabs from manifest
 */
function buildViewTabs() {
    if (!manifest || !manifest.views) return;

    const tabsContainer = document.getElementById('view-tabs');
    let html = '';

    for (const [key, view] of Object.entries(manifest.views)) {
        // Skip detail and map_selector views (they're not top-level tabs)
        if (view.type === 'detail') continue;
        if (view.display === 'map_selector') continue;

        const isActive = key === currentView;
        const icon = view.icon || 'bi-square';
        html += `<button class="view-tab ${isActive ? 'active' : ''}"
                         data-view="${key}" onclick="switchToView('${key}')"
                         title="${view.title}">
                    <i class="bi ${icon}"></i><span class="tab-label">${view.title}</span>
                 </button>`;
    }

    html += `<button class="view-tab-toggle" id="view-tab-show-text"
                     title="Show/hide all tab labels"><i class="bi bi-eye-slash"></i> T</button>`;

    tabsContainer.innerHTML = html;

    const toggleBtn = document.getElementById('view-tab-show-text');
    toggleBtn.addEventListener('click', () => {
        const expanded = tabsContainer.classList.toggle('show-all-text');
        toggleBtn.classList.toggle('active', expanded);
        toggleBtn.innerHTML = expanded
            ? '<i class="bi bi-eye"></i> T'
            : '<i class="bi bi-eye-slash"></i> T';
    });
}

/**
 * Switch between views
 */
function switchToView(viewKey) {
    if (!manifest || !manifest.views[viewKey]) return;

    currentView = viewKey;
    const view = manifest.views[viewKey];

    // Update tab active state
    document.querySelectorAll('.view-tab').forEach(tab => {
        tab.classList.toggle('active', tab.dataset.view === viewKey);
    });

    // Auto-toggle compare mode based on view
    const isCompareView = !!view.compare_view;
    if (compareMode !== isCompareView) {
        compareMode = isCompareView;
        // Show/hide compare controls in global controls bar
        const gcContainer = document.getElementById('global-controls');
        if (gcContainer) {
            gcContainer.querySelectorAll('[data-compare-control="true"]').forEach(el => {
                el.style.display = compareMode ? '' : 'none';
            });
        }
        queryCache = {};
    }

    // Show/hide view containers
    const allContainers = ['view-tree', 'view-table', 'view-chart', 'view-tree-chart', 'view-side-by-side', 'view-compound', 'view-map'];
    allContainers.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });

    if (view.type === 'compound') {
        document.getElementById('view-compound').style.display = '';
        loadCompoundView(viewKey, view);
    } else if (view.type === 'hierarchy') {
        if (view.display === 'tree') {
            currentTreeViewKey = viewKey;
            document.getElementById('view-tree').style.display = '';
            loadTree();
        } else if (view.display === 'nested_table' || view.display === 'correlation') {
            document.getElementById('view-chart').style.display = '';
            if (view.display === 'correlation') {
                renderCorrelationView(viewKey);
            } else {
                renderNestedTableView(viewKey);
            }
        } else if (view.display === 'tree_chart') {
            document.getElementById('view-tree-chart').style.display = '';
            loadRadialView(viewKey);
        } else if (view.display === 'side_by_side') {
            document.getElementById('view-side-by-side').style.display = '';
            loadSideBySideView(viewKey);
        }
    } else if (view.type === 'table') {
        document.getElementById('view-table').style.display = '';
        tableViewSort = view.default_sort || null;
        tableViewSearchTerm = '';
        renderTableView(viewKey);
    }
}

/**
 * Load a compound view — renders local controls + sub-tabs + delegates to sub-view renderers.
 * Compound views contain their own controls (e.g. from/to profile selectors) and multiple sub-views.
 */
async function loadCompoundView(viewKey, view) {
    compoundViewKey = viewKey;
    const controlsEl = document.getElementById('compound-controls');
    const subTabsEl = document.getElementById('compound-sub-tabs');
    const contentEl = document.getElementById('compound-sub-content');

    // --- Render local controls ---
    const controls = view.controls || [];
    let controlsHtml = '';
    for (const ctrl of controls) {
        if (ctrl.type === 'select' && ctrl.source_query) {
            controlsHtml += `<div class="compound-control-item">
                <label class="compound-control-label">${ctrl.label || ctrl.param}</label>
                <select class="compound-control-select" data-param="${ctrl.param}" id="cc-${ctrl.param}">
                    <option value="">Loading...</option>
                </select>
            </div>`;
        }
    }
    controlsEl.innerHTML = controlsHtml;

    // Initialize compound control values with defaults
    for (const ctrl of controls) {
        if (!(ctrl.param in compoundControls)) {
            compoundControls[ctrl.param] = ctrl.default;
        }
    }

    // Populate select options
    for (const ctrl of controls) {
        if (ctrl.type === 'select' && ctrl.source_query) {
            try {
                const rows = await fetchQuery(ctrl.source_query);
                const sel = document.getElementById(`cc-${ctrl.param}`);
                if (!sel) continue;
                const valueKey = ctrl.value_key || 'id';
                const labelKey = ctrl.label_key || 'name';
                sel.innerHTML = rows.map(r =>
                    `<option value="${r[valueKey]}" ${r[valueKey] == compoundControls[ctrl.param] ? 'selected' : ''}>${r[labelKey]}</option>`
                ).join('');
                sel.addEventListener('change', () => {
                    const val = parseInt(sel.value, 10);
                    compoundControls[ctrl.param] = isNaN(val) ? sel.value : val;
                    queryCache = {};
                    // Refresh current sub-view
                    if (compoundCurrentSubView) {
                        switchCompoundSubView(compoundCurrentSubView);
                    }
                });
            } catch (e) {
                console.warn(`Compound control load failed for ${ctrl.param}:`, e);
            }
        }
    }

    // --- Render sub-tabs ---
    const subViews = view.sub_views || {};
    const subKeys = Object.keys(subViews);
    let tabsHtml = '';
    const allTabKeys = [];
    for (const sk of subKeys) {
        const sv = subViews[sk];
        const axisModes = sv.timeline_options?.axis_modes;
        if (sv.display === 'tree_chart_timeline' && axisModes && axisModes.length > 1) {
            // Expand each axis mode into its own sub-tab
            for (let i = 0; i < axisModes.length; i++) {
                const compositeKey = `${sk}__axis${i}`;
                allTabKeys.push(compositeKey);
                tabsHtml += `<li><button class="compound-sub-tab" data-sub-view="${compositeKey}"
                                onclick="switchCompoundSubView('${compositeKey}')">${axisModes[i].label || axisModes[i].key}</button></li>`;
            }
        } else {
            allTabKeys.push(sk);
            tabsHtml += `<li><button class="compound-sub-tab" data-sub-view="${sk}"
                            onclick="switchCompoundSubView('${sk}')">${sv.title || sk}</button></li>`;
        }
    }
    subTabsEl.innerHTML = tabsHtml;

    // Activate default sub-view (map original key to first composite key if it was expanded)
    let defaultSub = view.default_sub_view || subKeys[0];
    if (!allTabKeys.includes(defaultSub)) {
        const firstComposite = allTabKeys.find(k => k.startsWith(defaultSub + '__axis'));
        if (firstComposite) defaultSub = firstComposite;
    }
    compoundCurrentSubView = null;
    switchCompoundSubView(defaultSub);
}

/**
 * Switch compound sub-view. Renders the sub-view into #compound-sub-content.
 * Merges compoundControls into query params for sub-view data fetching.
 */
async function switchCompoundSubView(subKey) {
    // Parse composite key for timeline axis (e.g. "timeline__axis1")
    let realSubKey = subKey;
    let axisIdx = 0;
    const axisMatch = subKey.match(/^(.+)__axis(\d+)$/);
    if (axisMatch) {
        realSubKey = axisMatch[1];
        axisIdx = parseInt(axisMatch[2], 10);
    }

    const view = manifest.views[compoundViewKey];
    if (!view || !view.sub_views || !view.sub_views[realSubKey]) return;

    compoundCurrentSubView = subKey;
    const subView = view.sub_views[realSubKey];

    // Update sub-tab active state
    document.querySelectorAll('.compound-sub-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.subView === subKey);
    });

    const contentEl = document.getElementById('compound-sub-content');

    // Determine display type
    const display = subView.display || (subView.type === 'table' ? 'table' : 'tree_chart');

    if (display === 'table') {
        await renderCompoundTableSubView(realSubKey, subView, contentEl);
    } else if (display === 'tree_chart') {
        await renderCompoundTreeChartSubView(realSubKey, subView, contentEl);
    } else if (display === 'side_by_side') {
        await renderCompoundSbsSubView(realSubKey, subView, contentEl);
    } else if (display === 'tree_chart_morph') {
        await renderCompoundMorphSubView(realSubKey, subView, contentEl);
    } else if (display === 'tree_chart_timeline') {
        await renderCompoundTimelineSubView(realSubKey, subView, contentEl, axisIdx);
    } else if (display === 'bar_chart') {
        await renderCompoundBarChartSubView(realSubKey, subView, contentEl);
    }
}

/**
 * Fetch query with compound controls merged as params.
 * Resolves $variable references in param values.
 */
async function fetchCompoundQuery(queryName, extraParams) {
    const extra = extraParams || {};
    const merged = { ...globalControls, ...compoundControls, ...extra };
    // Alias base_profile_id → profile_id for SQL queries that expect :profile_id
    if ('base_profile_id' in merged && !('profile_id' in extra)) {
        merged.profile_id = merged.base_profile_id;
    }
    // Resolve $variable references
    for (const [k, v] of Object.entries(merged)) {
        if (typeof v === 'string' && v.startsWith('$')) {
            const ref = v.substring(1);
            if (ref in merged) merged[k] = merged[ref];
        }
    }
    return fetchQuery(queryName, merged);
}

/**
 * Render a table sub-view within compound view
 */
async function renderCompoundTableSubView(subKey, subView, containerEl) {
    containerEl.innerHTML = `<div class="table-view-content" style="height:100%;">
        <div class="table-view-header" id="compound-table-header"></div>
        <div class="table-view-toolbar" id="compound-table-toolbar"></div>
        <div class="table-view-body" id="compound-table-body">
            <div class="loading">Loading...</div>
        </div>
    </div>`;

    const header = document.getElementById('compound-table-header');
    const toolbar = document.getElementById('compound-table-toolbar');
    const body = document.getElementById('compound-table-body');

    header.innerHTML = `<h5>${subView.title || subKey}</h5>
        <p class="text-muted mb-0">${subView.description || ''}</p>`;

    // Search toolbar
    let _compoundTableSearchTerm = '';
    if (subView.searchable) {
        toolbar.innerHTML = `<div class="table-view-search">
            <i class="bi bi-search"></i>
            <input type="text" class="form-control form-control-sm"
                   placeholder="Search..." id="compound-table-search">
        </div>`;
        document.getElementById('compound-table-search').addEventListener('input', (e) => {
            _compoundTableSearchTerm = e.target.value;
            renderRows();
        });
    }

    try {
        const data = await fetchCompoundQuery(subView.source_query);
        let sort = subView.default_sort || null;

        function renderRows() {
            let rows = [...data];
            // Search
            if (_compoundTableSearchTerm) {
                const term = _compoundTableSearchTerm.toLowerCase();
                const searchableCols = (subView.columns || []).filter(c => c.searchable).map(c => c.key);
                rows = rows.filter(row => searchableCols.some(key => {
                    const val = row[key];
                    return val && String(val).toLowerCase().includes(term);
                }));
            }
            // Sort
            if (sort) {
                const { key, direction } = sort;
                rows.sort((a, b) => {
                    let va = a[key] ?? '', vb = b[key] ?? '';
                    if (typeof va === 'number' && typeof vb === 'number')
                        return direction === 'asc' ? va - vb : vb - va;
                    va = String(va).toLowerCase(); vb = String(vb).toLowerCase();
                    return direction === 'asc' ? va.localeCompare(vb) : vb.localeCompare(va);
                });
            }
            // Build table
            let html = `<div class="table-view-stats text-muted mb-2">${rows.length} of ${data.length} records</div>`;
            html += '<table class="manifest-table"><thead><tr>';
            (subView.columns || []).forEach(col => {
                const isSorted = sort && sort.key === col.key;
                const sortIcon = isSorted ? (sort.direction === 'asc' ? '<i class="bi bi-caret-up-fill"></i>' : '<i class="bi bi-caret-down-fill"></i>') : '';
                const sortableClass = col.sortable ? 'sortable' : '';
                const onclick = col.sortable ? `onclick="document.dispatchEvent(new CustomEvent('compound-sort', {detail:'${col.key}'}))"` : '';
                html += `<th class="${sortableClass}" ${onclick}>${col.label} ${sortIcon}</th>`;
            });
            html += '</tr></thead><tbody>';
            const rowClick = subView.on_row_click;
            const rowColorKey = subView.row_color_key;
            const rowColorMap = subView.row_color_map || {};
            rows.forEach(row => {
                const clickAttr = rowClick ? `onclick="openDetail('${rowClick.detail_view}', ${row[rowClick.id_key]})"` : '';
                let rowClass = '';
                if (rowColorKey && row[rowColorKey]) {
                    const colorName = rowColorMap[row[rowColorKey]];
                    if (colorName) rowClass = ` class="table-${colorName}"`;
                }
                html += `<tr${rowClass} ${clickAttr}>`;
                (subView.columns || []).forEach(col => {
                    let val = row[col.key];
                    if (col.type === 'boolean') val = val ? (col.true_label || BOOLEAN_TRUE_LABEL) : (col.false_label || BOOLEAN_FALSE_LABEL);
                    else if (val == null) val = '';
                    const italic = col.italic ? `<i>${val}</i>` : val;
                    html += `<td>${italic}</td>`;
                });
                html += '</tr>';
            });
            html += '</tbody></table>';
            body.innerHTML = html;
        }

        document.addEventListener('compound-sort', function handler(e) {
            // Remove listener when sub-view changes
            if (compoundCurrentSubView !== subKey) {
                document.removeEventListener('compound-sort', handler);
                return;
            }
            const key = e.detail;
            if (sort && sort.key === key) sort.direction = sort.direction === 'asc' ? 'desc' : 'asc';
            else sort = { key, direction: 'asc' };
            renderRows();
        });

        renderRows();
    } catch (error) {
        body.innerHTML = `<div class="text-danger">Error: ${error.message}</div>`;
    }
}

/**
 * Render a tree_chart sub-view within compound view
 */
async function renderCompoundTreeChartSubView(subKey, subView, containerEl) {
    // Build dynamic DOM for tree chart
    containerEl.innerHTML = `<div class="tc-view-content" style="height:100%;">
        <div class="tc-toolbar" id="compound-tc-toolbar"></div>
        <div class="tc-canvas-wrap" id="compound-tc-wrap"></div>
        <div class="tc-breadcrumb" id="compound-tc-breadcrumb"></div>
        <div class="tc-tooltip" id="compound-tc-tooltip" style="display:none;"></div>
        <div class="tc-context-menu" id="compound-tc-context-menu" style="display:none;"></div>
    </div>`;

    await ensureD3Loaded();

    // Destroy previous singleton if exists
    if (_singletonTC) { _singletonTC.destroy(); _singletonTC = null; }

    const inst = new TreeChartInstance({
        wrapEl: document.getElementById('compound-tc-wrap'),
        toolbarEl: document.getElementById('compound-tc-toolbar'),
        breadcrumbEl: document.getElementById('compound-tc-breadcrumb'),
        tooltipEl: document.getElementById('compound-tc-tooltip'),
        contextMenuEl: document.getElementById('compound-tc-context-menu'),
        overrideParams: { ...compoundControls },
    });
    _singletonTC = inst;

    // Resolve the source view: use tree_chart_options.source_view or build inline view
    const tcOpts = subView.tree_chart_options || {};
    const resolvedView = { ...subView };
    // If diff_mode params use $variables, resolve them
    if (tcOpts.diff_mode && tcOpts.diff_mode.edge_params) {
        const resolved = { ...tcOpts.diff_mode.edge_params };
        for (const [k, v] of Object.entries(resolved)) {
            if (typeof v === 'string' && v.startsWith('$')) {
                const ref = v.substring(1);
                resolved[k] = compoundControls[ref] ?? globalControls[ref] ?? v;
            }
        }
        resolvedView.tree_chart_options = { ...tcOpts, diff_mode: { ...tcOpts.diff_mode, edge_params: resolved } };
    }

    // Load with compound params as overrides (alias base_profile_id → profile_id for queries)
    const overrides = { ...compoundControls };
    if (overrides.base_profile_id) overrides.profile_id = overrides.base_profile_id;
    inst.overrideParams = overrides;
    await inst.load(subKey, resolvedView);
}

/**
 * Render a side-by-side sub-view within compound view
 */
async function renderCompoundSbsSubView(subKey, subView, containerEl) {
    containerEl.innerHTML = `<div class="sbs-view-content" style="height:100%;">
        <div class="tc-toolbar" id="compound-sbs-toolbar"></div>
        <div class="sbs-panels">
            <div class="sbs-panel" id="compound-sbs-left">
                <div class="sbs-panel-header" id="compound-sbs-left-header"></div>
                <div class="tc-canvas-wrap" id="compound-sbs-left-wrap"></div>
                <div class="tc-breadcrumb" id="compound-sbs-left-breadcrumb"></div>
                <div class="tc-tooltip" id="compound-sbs-left-tooltip" style="display:none;"></div>
            </div>
            <div class="sbs-panel" id="compound-sbs-right">
                <div class="sbs-panel-header" id="compound-sbs-right-header"></div>
                <div class="tc-canvas-wrap" id="compound-sbs-right-wrap"></div>
                <div class="tc-breadcrumb" id="compound-sbs-right-breadcrumb"></div>
                <div class="tc-tooltip" id="compound-sbs-right-tooltip" style="display:none;"></div>
            </div>
        </div>
        <div class="tc-context-menu" id="compound-sbs-context-menu" style="display:none;"></div>
    </div>`;

    await ensureD3Loaded();

    // Destroy previous instances
    if (_singletonTC) { _singletonTC.destroy(); _singletonTC = null; }

    const baseProfileId = compoundControls.base_profile_id ?? globalControls.profile_id;
    const compareProfileId = compoundControls.compare_profile_id ?? globalControls.compare_profile_id;

    // Resolve source view key for the tree chart
    const tcOpts = subView.tree_chart_options || {};
    const sourceViewKey = tcOpts.source_view || 'tree_chart';
    const sourceView = manifest.views[sourceViewKey];
    if (!sourceView) {
        containerEl.innerHTML = `<div class="text-danger">Source view "${sourceViewKey}" not found</div>`;
        return;
    }

    const leftInst = new TreeChartInstance({
        wrapEl: document.getElementById('compound-sbs-left-wrap'),
        toolbarEl: document.getElementById('compound-sbs-toolbar'),
        breadcrumbEl: document.getElementById('compound-sbs-left-breadcrumb'),
        tooltipEl: document.getElementById('compound-sbs-left-tooltip'),
        contextMenuEl: document.getElementById('compound-sbs-context-menu'),
        overrideParams: { profile_id: baseProfileId },
    });

    const rightInst = new TreeChartInstance({
        wrapEl: document.getElementById('compound-sbs-right-wrap'),
        toolbarEl: null,
        breadcrumbEl: document.getElementById('compound-sbs-right-breadcrumb'),
        tooltipEl: document.getElementById('compound-sbs-right-tooltip'),
        contextMenuEl: null,
        overrideParams: { profile_id: compareProfileId },
    });

    // Load profile names for headers
    try {
        const profiles = await fetchQuery('classification_profiles_selector');
        const leftName = profiles.find(p => p.id == baseProfileId)?.name || `Profile ${baseProfileId}`;
        const rightName = profiles.find(p => p.id == compareProfileId)?.name || `Profile ${compareProfileId}`;
        document.getElementById('compound-sbs-left-header').textContent = leftName;
        document.getElementById('compound-sbs-right-header').textContent = rightName;
    } catch (e) {}

    await Promise.all([leftInst.load(sourceViewKey), rightInst.load(sourceViewKey)]);
    if (typeof _setupSbsSync === 'function') _setupSbsSync(leftInst, rightInst);
}

/**
 * Render morph (animated morphing) sub-view within compound view.
 * Shows base profile tree, then animates transition to compare profile.
 */
async function renderCompoundMorphSubView(subKey, subView, containerEl) {
    containerEl.innerHTML = `<div class="tc-view-content" style="height:100%;">
        <div class="tc-toolbar" id="compound-morph-toolbar"></div>
        <div class="tc-canvas-wrap" id="compound-morph-wrap"></div>
        <div class="tc-breadcrumb" id="compound-morph-breadcrumb"></div>
        <div class="tc-tooltip" id="compound-morph-tooltip" style="display:none;"></div>
        <div class="tc-context-menu" id="compound-morph-context-menu" style="display:none;"></div>
        <div class="morph-controls" id="compound-morph-controls">
            <button id="morph-rewind-btn" title="Rewind to From"><i class="bi bi-skip-start-fill"></i></button>
            <button id="morph-pause-btn" title="Pause"><i class="bi bi-pause-fill"></i></button>
            <button id="morph-play-fwd-btn" title="Play forward"><i class="bi bi-caret-right-fill"></i></button>
            <button id="morph-ff-btn" title="Fast forward to To"><i class="bi bi-skip-end-fill"></i></button>
            <span class="morph-time" id="morph-time-label">0%</span>
            <input type="range" id="morph-scrubber" min="0" max="1000" value="0">
            <select id="morph-speed">
                <option value="0.5">0.5x</option>
                <option value="1" selected>1x</option>
                <option value="2">2x</option>
            </select>
            <button id="morph-record-btn" title="Record animation as video"><i class="bi bi-circle-fill record-icon"></i></button>
        </div>
    </div>`;

    await ensureD3Loaded();

    if (_singletonTC) { _singletonTC.destroy(); _singletonTC = null; }

    const inst = new TreeChartInstance({
        wrapEl: document.getElementById('compound-morph-wrap'),
        toolbarEl: document.getElementById('compound-morph-toolbar'),
        breadcrumbEl: document.getElementById('compound-morph-breadcrumb'),
        tooltipEl: document.getElementById('compound-morph-tooltip'),
        contextMenuEl: document.getElementById('compound-morph-context-menu'),
    });
    _singletonTC = inst;

    const baseProfileId = compoundControls.base_profile_id ?? globalControls.profile_id;
    const compareProfileId = compoundControls.compare_profile_id ?? globalControls.compare_profile_id;

    // Resolve source view for tree structure
    const tcOpts = subView.tree_chart_options || {};
    const sourceViewKey = tcOpts.source_view || 'tree_chart';
    const sourceView = manifest.views[sourceViewKey];
    if (!sourceView) {
        containerEl.innerHTML = `<div class="text-danger">Source view "${sourceViewKey}" not found</div>`;
        return;
    }

    // Load morph: builds two trees and sets up animation
    await inst.loadMorph(sourceViewKey, sourceView, baseProfileId, compareProfileId);

    // Wire up morph UI controls
    const rewindBtn = document.getElementById('morph-rewind-btn');
    const pauseBtn = document.getElementById('morph-pause-btn');
    const playFwdBtn = document.getElementById('morph-play-fwd-btn');
    const ffBtn = document.getElementById('morph-ff-btn');
    const scrubber = document.getElementById('morph-scrubber');
    const timeLabel = document.getElementById('morph-time-label');
    const speedSel = document.getElementById('morph-speed');
    let playing = false;

    function updateScrubber(t) {
        scrubber.value = Math.round(t * 1000);
        timeLabel.textContent = Math.round(t * 100) + '%';
    }

    function stopPlaying() {
        if (playing) {
            playing = false;
            inst.stopMorphAnimation();
        }
    }

    function startPlaying(reverse) {
        stopPlaying();
        playing = true;
        inst.startMorphAnimation(
            parseFloat(speedSel.value),
            reverse,
            updateScrubber,
            () => { playing = false; }
        );
    }

    rewindBtn.addEventListener('click', () => {
        stopPlaying();
        inst.renderMorphFrame(0);
        updateScrubber(0);
    });

    pauseBtn.addEventListener('click', () => stopPlaying());
    playFwdBtn.addEventListener('click', () => startPlaying(false));

    ffBtn.addEventListener('click', () => {
        stopPlaying();
        inst.renderMorphFrame(1);
        updateScrubber(1);
    });

    scrubber.addEventListener('input', () => {
        stopPlaying();
        const t = parseInt(scrubber.value, 10) / 1000;
        timeLabel.textContent = Math.round(t * 100) + '%';
        inst.renderMorphFrame(t);
    });

    // --- Record animation as video ---
    const recordBtn = document.getElementById('morph-record-btn');
    let recording = false;
    const isSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

    recordBtn.addEventListener('click', async () => {
        if (recording) return;

        const canvas = inst.canvas;
        if (!canvas) { alert('No canvas found.'); return; }

        if (isSafari || typeof WebMWriter === 'undefined') {
            // Fallback: real-time recording via MediaRecorder (Safari, or WebMWriter unavailable)
            await recordRealtime(canvas);
        } else {
            // Preferred: offline frame-by-frame via WebMWriter (Chrome, Edge, Firefox)
            await recordOffline(canvas);
        }
    });

    /** Set up canvas for recording: resize to fixed resolution + fit tree */
    function setupRecordCanvas(canvas, recW, recH) {
        inst.dpr = 1;
        inst.width = recW;
        inst.height = recH;
        canvas.width = recW;
        canvas.height = recH;
        inst.ctx = canvas.getContext('2d');
        inst.ctx.setTransform(1, 0, 0, 1, 0, 0);
        inst._recordBg = '#ffffff';

        // Compute bounding box of all morph node positions and fit to canvas
        const basePos = inst._morphBasePositions;
        const compPos = inst._morphComparePositions;
        if (basePos && compPos) {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const pos of [basePos, compPos]) {
                for (const p of pos.values()) {
                    if (p.cx < minX) minX = p.cx;
                    if (p.cx > maxX) maxX = p.cx;
                    if (p.cy < minY) minY = p.cy;
                    if (p.cy > maxY) maxY = p.cy;
                }
            }
            const bboxW = maxX - minX;
            const bboxH = maxY - minY;
            const bboxCx = (minX + maxX) / 2;
            const bboxCy = (minY + maxY) / 2;
            const padding = 120;
            let scale = 1;
            if (bboxW > 1 || bboxH > 1) {
                const scaleX = (recW - padding) / bboxW;
                const scaleY = (recH - padding) / bboxH;
                scale = Math.min(scaleX, scaleY, 10);
            }
            scale = Math.max(scale, 0.1);
            const cx = recW / 2, cy = recH / 2;
            inst.transform = d3.zoomIdentity
                .translate(cx, cy)
                .scale(scale)
                .translate(-cx - bboxCx, -cy - bboxCy);
        }
    }

    /** Restore canvas to original state after recording */
    function restoreCanvas(origW, origH, origDpr, origTransform) {
        inst._recordBg = null;
        inst.dpr = origDpr;
        inst.width = origW;
        inst.height = origH;
        inst.transform = origTransform;
        inst.resizeCanvas();
        inst.renderMorphFrame(inst._morphT || 0);
    }

    /** Offline frame-by-frame recording (no stutter, WebMWriter required) */
    async function recordOffline(canvas) {
        recording = true;
        recordBtn.classList.add('active');
        recordBtn.title = 'Rendering frames...';
        stopPlaying();

        const fps = 30;
        const speed = parseFloat(speedSel.value);
        const durationMs = 3200 / speed;
        const totalFrames = Math.ceil(durationMs / 1000 * fps);
        const recW = 1920, recH = 1080;

        // Save original state
        const origW = inst.width, origH = inst.height, origDpr = inst.dpr;
        const origTransform = inst.transform;

        // Resize canvas to fixed recording resolution
        setupRecordCanvas(canvas, recW, recH);

        const writer = new WebMWriter({ quality: 0.95, frameRate: fps });

        for (let i = 0; i <= totalFrames; i++) {
            const t = Math.min(i / totalFrames, 1);
            inst.renderMorphFrame(t);
            updateScrubber(t);
            writer.addFrame(canvas);
            if (i % 5 === 0) await new Promise(r => setTimeout(r, 0));
        }

        // Restore original state
        restoreCanvas(origW, origH, origDpr, origTransform);

        recordBtn.title = 'Encoding video...';
        try {
            const blob = await writer.complete();
            downloadBlob(blob, 'morph-animation.webm');
        } catch (e) {
            alert(`Video encoding failed: ${e.message}`);
        }
        finishRecording();
    }

    /** Real-time recording via MediaRecorder (Safari fallback, may stutter) */
    async function recordRealtime(canvas) {
        if (!canvas.captureStream) {
            alert('Video recording is not supported in this browser.');
            return;
        }
        const mimeTypes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
        let mimeType = '';
        for (const mt of mimeTypes) {
            if (MediaRecorder.isTypeSupported(mt)) { mimeType = mt; break; }
        }
        if (!mimeType) { alert('No supported video format found.'); return; }

        recording = true;
        recordBtn.classList.add('active');
        recordBtn.title = 'Recording... (real-time)';
        stopPlaying();

        const recW = 1920, recH = 1080;
        const origW = inst.width, origH = inst.height, origDpr = inst.dpr;
        const origTransform = inst.transform;

        setupRecordCanvas(canvas, recW, recH);
        inst.renderMorphFrame(0);
        updateScrubber(0);

        const stream = canvas.captureStream(30);
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5000000 });
        const chunks = [];

        recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        recorder.onstop = () => {
            restoreCanvas(origW, origH, origDpr, origTransform);

            const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
            const blob = new Blob(chunks, { type: mimeType });
            downloadBlob(blob, `morph-animation.${ext}`);
            finishRecording();
        };

        recorder.start();
        // Play at 0.5x to reduce stutter
        const recSpeed = Math.min(parseFloat(speedSel.value), 0.5);
        inst.startMorphAnimation(recSpeed, false, updateScrubber, () => {
            playing = false;
            setTimeout(() => recorder.stop(), 200);
        });
        playing = true;
    }

    function downloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    function finishRecording() {
        recording = false;
        recordBtn.classList.remove('active');
        recordBtn.title = 'Record animation as video';
    }

}

/**
 * Render a timeline sub-view within compound view.
 * Shows a tree chart with a time-axis slider (e.g. geologic periods, publication years).
 * Supports chained morph animation between consecutive timeline steps.
 */
async function renderCompoundTimelineSubView(subKey, subView, containerEl, initialAxisIdx = 0) {
    const tlOpts = subView.timeline_options;
    if (!tlOpts || !tlOpts.axis_modes || tlOpts.axis_modes.length === 0) {
        containerEl.innerHTML = '<div class="text-danger">timeline_options with axis_modes required</div>';
        return;
    }

    containerEl.innerHTML = `<div class="tc-view-content" style="height:100%;">
        <div class="tc-toolbar" id="compound-tl-toolbar"></div>
        <div class="tc-canvas-wrap" id="compound-tl-wrap"></div>
        <div class="tc-breadcrumb" id="compound-tl-breadcrumb"></div>
        <div class="tc-tooltip" id="compound-tl-tooltip" style="display:none;"></div>
        <div class="tc-context-menu" id="compound-tl-context-menu" style="display:none;"></div>
        <div class="timeline-controls" id="compound-tl-controls">
            <div class="tl-transport-row">
                <button id="tl-rewind-btn" title="Rewind"><i class="bi bi-skip-start-fill"></i></button>
                <button id="tl-pause-btn" title="Pause"><i class="bi bi-pause-fill"></i></button>
                <button id="tl-play-fwd-btn" title="Play forward"><i class="bi bi-caret-right-fill"></i></button>
                <button id="tl-ff-btn" title="Fast forward"><i class="bi bi-skip-end-fill"></i></button>
                <button id="tl-step-fwd-btn" title="Step forward"><i class="bi bi-skip-forward-fill"></i></button>
                <span class="tl-step-label-display" id="tl-step-label-display"></span>
                <span class="tl-step-info" id="tl-step-info"></span>
                <select id="tl-speed" class="tl-speed-select">
                    <option value="0.5">0.5x</option>
                    <option value="1" selected>1x</option>
                    <option value="2">2x</option>
                    <option value="4">4x</option>
                </select>
                <button id="tl-record-btn" title="Record animation as video"><i class="bi bi-circle-fill record-icon"></i></button>
            </div>
            <div class="tl-scrubber-row">
                <input type="range" id="tl-scrubber" min="0" max="0" value="0">
            </div>
        </div>
    </div>`;

    await ensureD3Loaded();

    if (_singletonTC) { _singletonTC.destroy(); _singletonTC = null; }

    const inst = new TreeChartInstance({
        wrapEl: document.getElementById('compound-tl-wrap'),
        toolbarEl: document.getElementById('compound-tl-toolbar'),
        breadcrumbEl: document.getElementById('compound-tl-breadcrumb'),
        tooltipEl: document.getElementById('compound-tl-tooltip'),
        contextMenuEl: document.getElementById('compound-tl-context-menu'),
    });
    _singletonTC = inst;

    // DOM refs
    const scrubber = document.getElementById('tl-scrubber');
    const stepInfo = document.getElementById('tl-step-info');
    const stepLabelDisplay = document.getElementById('tl-step-label-display');
    const speedSel = document.getElementById('tl-speed');
    const rewindBtn = document.getElementById('tl-rewind-btn');
    const pauseBtn = document.getElementById('tl-pause-btn');
    const playFwdBtn = document.getElementById('tl-play-fwd-btn');
    const ffBtn = document.getElementById('tl-ff-btn');
    const stepFwdBtn = document.getElementById('tl-step-fwd-btn');

    // State
    let allSteps = [];       // full axis values [{value, label}, ...]
    let steps = [];           // filtered by step_size
    let currentIdx = 0;
    let playing = false;
    let tlAnimId = null;
    const paramName = tlOpts.param_name || 'timeline_value';
    const stepSize = tlOpts.default_step_size || 1;

    // --- Axis loading ---
    async function loadAxis(modeIdx) {
        const mode = tlOpts.axis_modes[modeIdx];
        console.log(`[timeline] loadAxis(${modeIdx})`, mode?.key, 'axis_query=', mode?.axis_query);
        if (!mode || !mode.axis_query) return;

        const rows = await fetchCompoundQuery(mode.axis_query);
        console.log(`[timeline] axis rows: ${rows.length}`, rows.slice(0, 3));
        const valueKey = mode.value_key || 'value';
        const labelKey = mode.label_key || 'label';
        const orderKey = mode.order_key || null;

        allSteps = rows.map(r => ({ value: r[valueKey], label: String(r[labelKey]) }));
        if (orderKey) {
            allSteps.sort((a, b) => {
                const av = rows.find(r => r[valueKey] === a.value)?.[orderKey];
                const bv = rows.find(r => r[valueKey] === b.value)?.[orderKey];
                return (av ?? 0) - (bv ?? 0);
            });
        }
        console.log(`[timeline] allSteps: ${allSteps.length}, first=`, allSteps[0], 'last=', allSteps[allSteps.length - 1]);

        // Override source_query / edge_query per axis mode
        if (mode.source_query_override) {
            subView.source_query = mode.source_query_override;
        }
        if (mode.edge_query_override && subView.tree_chart_options) {
            subView.tree_chart_options.edge_query = mode.edge_query_override;
        }
        console.log(`[timeline] source_query=${subView.source_query}, edge_query=${subView.tree_chart_options?.edge_query}`);

        applyStepSize();
        currentIdx = 0;
        updateScrubber();
        await loadStep(0);
    }

    function applyStepSize() {
        steps = [];
        for (let i = 0; i < allSteps.length; i += stepSize) {
            steps.push(allSteps[i]);
        }
        // Always include last step
        if (steps.length > 0 && steps[steps.length - 1].value !== allSteps[allSteps.length - 1].value) {
            steps.push(allSteps[allSteps.length - 1]);
        }
        scrubber.max = Math.max(0, steps.length - 1);
    }

    function updateScrubber() {
        scrubber.value = currentIdx;
        const step = steps[currentIdx];
        stepLabelDisplay.textContent = step ? step.label : '';
        stepInfo.textContent = step ? `${currentIdx + 1} / ${steps.length}` : '';
    }

    // --- Tree loading for a single step ---
    async function loadStep(idx) {
        console.log(`[timeline] loadStep(${idx}), steps.length=${steps.length}`);
        if (idx < 0 || idx >= steps.length) { console.log('[timeline] loadStep: out of range, skip'); return; }
        currentIdx = idx;
        updateScrubber();

        const overrides = { ...compoundControls };
        if (overrides.base_profile_id) overrides.profile_id = overrides.base_profile_id;
        overrides[paramName] = steps[idx].value;
        inst.overrideParams = overrides;
        console.log(`[timeline] loadStep: step value=${steps[idx].value}, label=${steps[idx].label}, source_query=${subView.source_query}, overrideParams=`, JSON.stringify(overrides));

        await inst.buildHierarchy(subView);
        inst.root = inst.fullRoot;
        console.log(`[timeline] loadStep: fullRoot=${inst.fullRoot ? 'exists' : 'null'}, root children=${inst.root?.children?.length ?? 'N/A'}, descendants=${inst.root?.descendants?.()?.length ?? 'N/A'}`);
        if (!inst.root) {
            // Clear canvas for empty step
            inst._morphing = false;
            if (inst.ctx) { inst.ctx.clearRect(0, 0, inst.canvas.width, inst.canvas.height); }
            inst.render();
            return;
        }
        inst.computeLayout(inst.root, subView);
        inst.assignColors(inst.root, subView);
        inst.buildQuadtree(inst.root);
        inst._morphing = false;
        inst.transform = inst.computeFitTransform();
        d3.select(inst.canvas).call(inst.zoom.transform, inst.transform);
        inst.render();
        console.log(`[timeline] loadStep: render complete`);
    }

    // --- Morph between two steps ---
    async function morphToStep(fromIdx, toIdx, speed) {
        if (fromIdx < 0 || fromIdx >= steps.length || toIdx < 0 || toIdx >= steps.length) return;
        if (fromIdx === toIdx) return;

        // Look-ahead: prefetch next step's data
        const nextNext = toIdx + (toIdx > fromIdx ? 1 : -1);
        if (nextNext >= 0 && nextNext < steps.length) {
            const prefetchParams = { ...compoundControls, [paramName]: steps[nextNext].value };
            if (prefetchParams.base_profile_id) prefetchParams.profile_id = prefetchParams.base_profile_id;
            fetchQuery(subView.source_query, prefetchParams).catch(() => {});
        }

        // Build base snapshot (from current state)
        const overridesFrom = { ...compoundControls };
        if (overridesFrom.base_profile_id) overridesFrom.profile_id = overridesFrom.base_profile_id;
        overridesFrom[paramName] = steps[fromIdx].value;
        inst.overrideParams = overridesFrom;
        await inst.buildHierarchy(subView);
        inst.root = inst.fullRoot;
        if (!inst.root) {
            // Skip over empty steps so playTimeline doesn't loop forever
            currentIdx = toIdx;
            updateScrubber();
            return;
        }
        inst.computeLayout(inst.root, subView);
        inst.assignColors(inst.root, subView);
        const baseBW = inst.cladoBoundsW, baseBH = inst.cladoBoundsH;
        inst._morphBasePositions = inst.snapshotPositions(inst.root);
        inst._morphBaseLinks = inst.snapshotLinks(inst.root);
        inst._morphBaseRoot = inst.root;

        // Build compare snapshot
        const overridesTo = { ...compoundControls };
        if (overridesTo.base_profile_id) overridesTo.profile_id = overridesTo.base_profile_id;
        overridesTo[paramName] = steps[toIdx].value;
        inst.overrideParams = overridesTo;
        await inst.buildHierarchy(subView);
        const compareRoot = inst.fullRoot;
        if (!compareRoot) {
            // Target step is empty — advance index and show base state
            currentIdx = toIdx;
            updateScrubber();
            inst.root = inst._morphBaseRoot;
            inst.buildQuadtree(inst.root);
            inst._morphing = false;
            inst.transform = inst.computeFitTransform();
            d3.select(inst.canvas).call(inst.zoom.transform, inst.transform);
            inst.render();
            return;
        }
        inst.computeLayout(compareRoot, subView);
        inst.assignColors(compareRoot, subView);
        inst.cladoBoundsW = Math.max(baseBW, inst.cladoBoundsW);
        inst.cladoBoundsH = Math.max(baseBH, inst.cladoBoundsH);
        inst._morphComparePositions = inst.snapshotPositions(compareRoot);
        inst._morphCompareLinks = inst.snapshotLinks(compareRoot);
        inst._morphCompareRoot = compareRoot;

        inst._morphAllNodeIds = new Set([
            ...inst._morphBasePositions.keys(),
            ...inst._morphComparePositions.keys(),
        ]);

        inst.root = inst._morphBaseRoot;
        inst.buildQuadtree(inst.root);
        inst._morphing = true;
        inst._morphReversed = false;

        // Animate
        return new Promise(resolve => {
            const duration = 1600 / speed;
            const startT = performance.now();
            const animate = (now) => {
                const elapsed = now - startT;
                const frac = Math.min(elapsed / duration, 1);
                inst.renderMorphFrame(frac);
                inst._updateRemovedPanel();

                if (frac < 1) {
                    tlAnimId = requestAnimationFrame(animate);
                } else {
                    tlAnimId = null;
                    inst.renderMorphFrame(1);
                    currentIdx = toIdx;
                    updateScrubber();
                    resolve();
                }
            };
            tlAnimId = requestAnimationFrame(animate);
        });
    }

    // --- Chained playback ---
    async function playTimeline(forward) {
        playing = true;
        const speed = parseFloat(speedSel.value);
        const dir = forward ? 1 : -1;

        while (playing) {
            const nextIdx = currentIdx + dir;
            if (nextIdx < 0 || nextIdx >= steps.length) break;
            await morphToStep(currentIdx, nextIdx, speed);
            if (!playing) break;
        }
        playing = false;
    }

    function stopPlaying() {
        playing = false;
        if (tlAnimId) {
            cancelAnimationFrame(tlAnimId);
            tlAnimId = null;
        }
    }

    // --- Event handlers ---
    scrubber.addEventListener('input', async () => {
        stopPlaying();
        const idx = parseInt(scrubber.value, 10);
        await loadStep(idx);
    });

    rewindBtn.addEventListener('click', async () => {
        stopPlaying();
        await loadStep(0);
    });

    ffBtn.addEventListener('click', async () => {
        stopPlaying();
        await loadStep(steps.length - 1);
    });

    stepFwdBtn.addEventListener('click', async () => {
        stopPlaying();
        if (currentIdx < steps.length - 1) {
            const speed = parseFloat(speedSel.value);
            await morphToStep(currentIdx, currentIdx + 1, speed);
        }
    });

    playFwdBtn.addEventListener('click', () => {
        if (playing) return;
        playTimeline(true);
    });

    pauseBtn.addEventListener('click', () => stopPlaying());

    // --- Record timeline as video ---
    const tlRecordBtn = document.getElementById('tl-record-btn');
    let tlRecording = false;
    const tlIsSafari = /^((?!chrome|android).)*safari/i.test(navigator.userAgent);

    tlRecordBtn.addEventListener('click', async () => {
        if (tlRecording || steps.length < 2) return;

        const canvas = inst.canvas;
        if (!canvas) { alert('No canvas found.'); return; }

        if (tlIsSafari || typeof WebMWriter === 'undefined') {
            await tlRecordRealtime(canvas);
        } else {
            await tlRecordOffline(canvas);
        }
    });

    function tlSetupRecordCanvas(canvas, recW, recH) {
        inst.dpr = 1;
        inst.width = recW;
        inst.height = recH;
        canvas.width = recW;
        canvas.height = recH;
        inst.ctx = canvas.getContext('2d');
        inst.ctx.setTransform(1, 0, 0, 1, 0, 0);
        inst._recordBg = '#ffffff';
    }

    function tlRestoreCanvas(origW, origH, origDpr, origTransform) {
        inst._recordBg = null;
        inst.dpr = origDpr;
        inst.width = origW;
        inst.height = origH;
        inst.transform = origTransform;
        inst.resizeCanvas();
        inst.render();
    }

    /** Offline frame-by-frame recording for timeline */
    async function tlRecordOffline(canvas) {
        tlRecording = true;
        tlRecordBtn.classList.add('active');
        tlRecordBtn.title = 'Rendering frames...';
        stopPlaying();

        const fps = 30;
        const speed = parseFloat(speedSel.value);
        const morphDurationMs = 1600 / speed;
        const holdFrames = Math.ceil(fps * 0.3); // hold each step 0.3s
        const morphFrames = Math.ceil(morphDurationMs / 1000 * fps);
        const recW = 1920, recH = 1080;

        const origW = inst.width, origH = inst.height, origDpr = inst.dpr;
        const origTransform = inst.transform;

        tlSetupRecordCanvas(canvas, recW, recH);

        const writer = new WebMWriter({ quality: 0.95, frameRate: fps });

        // Render first step statically
        await loadStep(0);
        // Fit to recording canvas
        inst.transform = inst.computeFitTransform();
        inst.render();
        for (let h = 0; h < holdFrames; h++) writer.addFrame(canvas);

        // Morph through each step transition
        for (let s = 0; s < steps.length - 1; s++) {
            // Build morph snapshots for this transition
            const overridesFrom = { ...compoundControls };
            if (overridesFrom.base_profile_id) overridesFrom.profile_id = overridesFrom.base_profile_id;
            overridesFrom[paramName] = steps[s].value;
            inst.overrideParams = overridesFrom;
            await inst.buildHierarchy(subView);
            inst.root = inst.fullRoot;
            if (!inst.root) continue;
            inst.computeLayout(inst.root, subView);
            inst.assignColors(inst.root, subView);
            const baseBW = inst.cladoBoundsW, baseBH = inst.cladoBoundsH;
            inst._morphBasePositions = inst.snapshotPositions(inst.root);
            inst._morphBaseLinks = inst.snapshotLinks(inst.root);
            inst._morphBaseRoot = inst.root;

            const overridesTo = { ...compoundControls };
            if (overridesTo.base_profile_id) overridesTo.profile_id = overridesTo.base_profile_id;
            overridesTo[paramName] = steps[s + 1].value;
            inst.overrideParams = overridesTo;
            await inst.buildHierarchy(subView);
            const compareRoot = inst.fullRoot;
            if (!compareRoot) continue;
            inst.computeLayout(compareRoot, subView);
            inst.assignColors(compareRoot, subView);
            inst.cladoBoundsW = Math.max(baseBW, inst.cladoBoundsW);
            inst.cladoBoundsH = Math.max(baseBH, inst.cladoBoundsH);
            inst._morphComparePositions = inst.snapshotPositions(compareRoot);
            inst._morphCompareLinks = inst.snapshotLinks(compareRoot);
            inst._morphCompareRoot = compareRoot;

            inst._morphAllNodeIds = new Set([
                ...inst._morphBasePositions.keys(),
                ...inst._morphComparePositions.keys(),
            ]);
            inst.root = inst._morphBaseRoot;
            inst.buildQuadtree(inst.root);
            inst._morphing = true;
            inst._morphReversed = false;

            // Render morph frames
            for (let f = 0; f <= morphFrames; f++) {
                const t = Math.min(f / morphFrames, 1);
                inst.renderMorphFrame(t);
                writer.addFrame(canvas);
                if (f % 5 === 0) await new Promise(r => setTimeout(r, 0));
            }

            // Hold on final frame
            for (let h = 0; h < holdFrames; h++) writer.addFrame(canvas);

            currentIdx = s + 1;
            updateScrubber();
            tlRecordBtn.title = `Rendering... ${s + 1}/${steps.length - 1}`;
        }

        tlRestoreCanvas(origW, origH, origDpr, origTransform);

        tlRecordBtn.title = 'Encoding video...';
        try {
            const blob = await writer.complete();
            tlDownloadBlob(blob, 'timeline-animation.webm');
        } catch (e) {
            alert(`Video encoding failed: ${e.message}`);
        }
        tlFinishRecording();
        // Reload current step to restore normal state
        await loadStep(currentIdx);
    }

    /** Real-time recording via MediaRecorder (Safari fallback) */
    async function tlRecordRealtime(canvas) {
        if (!canvas.captureStream) {
            alert('Video recording is not supported in this browser.');
            return;
        }
        const mimeTypes = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
        let mimeType = '';
        for (const mt of mimeTypes) {
            if (MediaRecorder.isTypeSupported(mt)) { mimeType = mt; break; }
        }
        if (!mimeType) { alert('No supported video format found.'); return; }

        tlRecording = true;
        tlRecordBtn.classList.add('active');
        tlRecordBtn.title = 'Recording... (real-time)';
        stopPlaying();

        const recW = 1920, recH = 1080;
        const origW = inst.width, origH = inst.height, origDpr = inst.dpr;
        const origTransform = inst.transform;

        tlSetupRecordCanvas(canvas, recW, recH);
        await loadStep(0);
        inst.transform = inst.computeFitTransform();
        inst.render();

        const stream = canvas.captureStream(30);
        const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 5000000 });
        const chunks = [];

        recorder.ondataavailable = (e) => {
            if (e.data && e.data.size > 0) chunks.push(e.data);
        };

        recorder.onstop = async () => {
            tlRestoreCanvas(origW, origH, origDpr, origTransform);
            const ext = mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
            const blob = new Blob(chunks, { type: mimeType });
            tlDownloadBlob(blob, `timeline-animation.${ext}`);
            tlFinishRecording();
            await loadStep(currentIdx);
        };

        recorder.start();
        // Play through all steps — recorder captures in real-time
        const speed = Math.min(parseFloat(speedSel.value), 1);
        for (let s = 0; s < steps.length - 1; s++) {
            if (!tlRecording) break;
            await morphToStep(s, s + 1, speed);
        }
        playing = false;
        setTimeout(() => recorder.stop(), 200);
    }

    function tlDownloadBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 5000);
    }

    function tlFinishRecording() {
        tlRecording = false;
        tlRecordBtn.classList.remove('active');
        tlRecordBtn.title = 'Record animation as video';
    }

    // --- Initial load ---
    // Load tree chart first (sets up canvas, toolbar etc)
    const overrides = { ...compoundControls };
    if (overrides.base_profile_id) overrides.profile_id = overrides.base_profile_id;
    inst.overrideParams = overrides;

    // Resolve view for tree chart options
    const tcOpts = subView.tree_chart_options || {};
    const resolvedView = { ...subView };
    if (tcOpts.diff_mode && tcOpts.diff_mode.edge_params) {
        const resolved = { ...tcOpts.diff_mode.edge_params };
        for (const [k, v] of Object.entries(resolved)) {
            if (typeof v === 'string' && v.startsWith('$')) {
                const ref = v.substring(1);
                resolved[k] = compoundControls[ref] ?? globalControls[ref] ?? v;
            }
        }
        resolvedView.tree_chart_options = { ...tcOpts, diff_mode: { ...tcOpts.diff_mode, edge_params: resolved } };
    }

    await inst.load(subKey, resolvedView);

    // Then load axis data and show first step
    await loadAxis(initialAxisIdx);
}

/**
 * Render a bar chart sub-view (stacked bar chart for diversity statistics).
 *
 * bar_chart_options:
 *   data_query      — named query returning rows with x, group, and value columns
 *   x_key           — column name for X axis categories (default: "age_label")
 *   x_order_key     — column name for X axis ordering (default: "age_order")
 *   group_key        — column name for grouping/coloring (default: "group_name")
 *   value_key        — column name for Y values (default: "count")
 *   grouping_param   — query parameter name for rank (default: "grouping_rank")
 *   grouping_ranks   — [{value, label}] options for the grouping selector
 *   default_grouping — default grouping rank value (optional)
 */
async function renderCompoundBarChartSubView(subKey, subView, containerEl) {
    const opts = subView.bar_chart_options || {};
    const dataQuery = subView.source_query || opts.data_query;
    if (!dataQuery) {
        containerEl.innerHTML = '<div class="text-danger">bar_chart_options.data_query or source_query required</div>';
        return;
    }

    const xKey = opts.x_key || 'age_label';
    const xOrderKey = opts.x_order_key || 'age_order';
    const groupKey = opts.group_key || 'group_name';
    const valueKey = opts.value_key || 'count';
    const groupingParam = opts.grouping_param || 'grouping_rank';
    const groupingRanks = opts.grouping_ranks || [];
    let currentGrouping = opts.default_grouping || (groupingRanks[0]?.value ?? 'family');

    // Build toolbar HTML
    let toolbarHtml = '';
    if (groupingRanks.length > 0) {
        toolbarHtml += '<div class="bar-chart-control"><label class="bar-chart-control-label">Group by</label>';
        toolbarHtml += '<select id="bar-group-select" class="bar-chart-select">';
        for (const r of groupingRanks) {
            const sel = r.value === currentGrouping ? ' selected' : '';
            toolbarHtml += `<option value="${r.value}"${sel}>${r.label}</option>`;
        }
        toolbarHtml += '</select></div>';
    }

    containerEl.innerHTML = `<div class="bar-chart-view" style="height:100%; display:flex; flex-direction:column;">
        <div class="bar-chart-toolbar" id="bar-chart-toolbar">${toolbarHtml}</div>
        <div class="bar-chart-container" id="bar-chart-container" style="flex:1; min-height:0; overflow:hidden;"></div>
        <div class="bar-chart-legend" id="bar-chart-legend"></div>
    </div>`;

    await ensureD3Loaded();

    const chartContainer = document.getElementById('bar-chart-container');
    const groupSelect = document.getElementById('bar-group-select');

    async function renderChart() {
        const params = { [groupingParam]: currentGrouping };
        const rows = await fetchCompoundQuery(dataQuery, params);

        if (!rows || rows.length === 0) {
            chartContainer.innerHTML = '<div class="text-muted text-center p-4">No data available</div>';
            return;
        }

        // Parse data: build ordered X categories and grouped stacks
        const xMap = new Map(); // value → { label, order }
        for (const r of rows) {
            const xVal = String(r[xKey]);
            if (!xMap.has(xVal)) {
                xMap.set(xVal, { label: xVal, order: r[xOrderKey] ?? 0 });
            }
        }
        const categories = [...xMap.entries()]
            .sort((a, b) => a[1].order - b[1].order)
            .map(e => e[0]);

        // Collect unique groups
        const groupSet = new Set();
        for (const r of rows) groupSet.add(String(r[groupKey]));
        const groups = [...groupSet].sort();

        // Build matrix: category → group → value
        const dataMatrix = new Map();
        for (const cat of categories) {
            const gMap = new Map();
            for (const g of groups) gMap.set(g, 0);
            dataMatrix.set(cat, gMap);
        }
        for (const r of rows) {
            const cat = String(r[xKey]);
            const g = String(r[groupKey]);
            const gMap = dataMatrix.get(cat);
            if (gMap) gMap.set(g, (gMap.get(g) || 0) + (Number(r[valueKey]) || 0));
        }

        // Compute totals per group for sorting legend
        const groupTotals = new Map();
        for (const g of groups) {
            let total = 0;
            for (const gMap of dataMatrix.values()) total += gMap.get(g) || 0;
            groupTotals.set(g, total);
        }
        groups.sort((a, b) => (groupTotals.get(b) || 0) - (groupTotals.get(a) || 0));

        // Build D3 stack data
        const stackData = categories.map(cat => {
            const entry = { _category: cat };
            const gMap = dataMatrix.get(cat);
            for (const g of groups) entry[g] = gMap.get(g) || 0;
            return entry;
        });

        const stack = d3.stack().keys(groups);
        const series = stack(stackData);

        // Dimensions
        const rect = chartContainer.getBoundingClientRect();
        const margin = { top: 20, right: 20, bottom: 80, left: 50 };
        const width = rect.width - margin.left - margin.right;
        const height = rect.height - margin.top - margin.bottom;
        if (width < 50 || height < 50) return;

        // Clear previous
        chartContainer.innerHTML = '';

        const svg = d3.select(chartContainer)
            .append('svg')
            .attr('width', rect.width)
            .attr('height', rect.height);

        const g = svg.append('g')
            .attr('transform', `translate(${margin.left},${margin.top})`);

        // Scales
        const x = d3.scaleBand()
            .domain(categories)
            .range([0, width])
            .padding(0.15);

        const yMax = d3.max(series, s => d3.max(s, d => d[1])) || 1;
        const y = d3.scaleLinear()
            .domain([0, yMax])
            .nice()
            .range([height, 0]);

        const color = d3.scaleOrdinal()
            .domain(groups)
            .range(d3.schemeTableau10.concat(d3.schemePastel1, d3.schemeSet3));

        // X axis
        g.append('g')
            .attr('transform', `translate(0,${height})`)
            .call(d3.axisBottom(x))
            .selectAll('text')
            .attr('transform', 'rotate(-45)')
            .style('text-anchor', 'end')
            .style('font-size', '0.7rem');

        // Y axis
        g.append('g')
            .call(d3.axisLeft(y).ticks(Math.min(10, yMax)))
            .selectAll('text')
            .style('font-size', '0.75rem');

        // Y axis label
        g.append('text')
            .attr('transform', 'rotate(-90)')
            .attr('y', -margin.left + 14)
            .attr('x', -height / 2)
            .attr('text-anchor', 'middle')
            .style('font-size', '0.75rem')
            .style('fill', '#6c757d')
            .text('Genera');

        // Bars
        const barGroups = g.selectAll('.bar-series')
            .data(series)
            .join('g')
            .attr('class', 'bar-series')
            .attr('fill', d => color(d.key));

        barGroups.selectAll('rect')
            .data(d => d)
            .join('rect')
            .attr('x', d => x(d.data._category))
            .attr('y', d => y(d[1]))
            .attr('height', d => y(d[0]) - y(d[1]))
            .attr('width', x.bandwidth());

        // Tooltip
        const tooltip = d3.select(chartContainer)
            .append('div')
            .style('position', 'absolute')
            .style('pointer-events', 'none')
            .style('background', 'rgba(255,255,255,0.95)')
            .style('border', '1px solid #dee2e6')
            .style('border-radius', '4px')
            .style('padding', '6px 10px')
            .style('font-size', '0.8rem')
            .style('box-shadow', '0 2px 8px rgba(0,0,0,0.12)')
            .style('display', 'none')
            .style('z-index', '20');

        barGroups.selectAll('rect')
            .on('mouseover', function (event, d) {
                const groupName = d3.select(this.parentNode).datum().key;
                const value = d[1] - d[0];
                tooltip
                    .style('display', 'block')
                    .html(`<strong>${d.data._category}</strong><br>${groupName}: <strong>${value}</strong>`);
                d3.select(this).style('opacity', 0.8);
            })
            .on('mousemove', function (event) {
                const [mx, my] = d3.pointer(event, chartContainer);
                tooltip
                    .style('left', (mx + 12) + 'px')
                    .style('top', (my - 10) + 'px');
            })
            .on('mouseout', function () {
                tooltip.style('display', 'none');
                d3.select(this).style('opacity', 1);
            });

        // Legend — HTML div below the chart (outside overflow:hidden container)
        const legendDiv = document.getElementById('bar-chart-legend');
        legendDiv.innerHTML = '';
        for (const gName of groups) {
            const item = document.createElement('span');
            item.className = 'bar-legend-item';
            item.innerHTML = `<span class="bar-legend-swatch" style="background:${color(gName)}"></span>${gName}`;
            legendDiv.appendChild(item);
        }
    }

    // Initial render
    await renderChart();

    // Grouping selector change
    if (groupSelect) {
        groupSelect.addEventListener('change', async () => {
            currentGrouping = groupSelect.value;
            queryCache = {};
            await renderChart();
        });
    }

    // Resize handler
    let resizeTimer;
    const resizeObserver = new ResizeObserver(() => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => renderChart(), 150);
    });
    resizeObserver.observe(chartContainer);
}

/**
 * Render a table view using manifest definition and query execution
 */
async function renderTableView(viewKey) {
    const view = manifest.views[viewKey];
    if (!view || view.type !== 'table') return;

    const header = document.getElementById('table-view-header');
    const toolbar = document.getElementById('table-view-toolbar');
    const body = document.getElementById('table-view-body');

    // Header (with optional Add button in admin mode)
    const tableEntityType = findEntityTypeForView(viewKey);
    const addBtn = tableEntityType ? renderAddButton(tableEntityType) : '';
    header.innerHTML = `<div class="d-flex align-items-center"><h5 class="mb-0"><i class="bi ${view.icon || 'bi-table'}"></i> ${view.title}</h5>${addBtn}</div>
                        <p class="text-muted mb-0">${view.description || ''}</p>`;

    // Toolbar (search)
    if (view.searchable) {
        toolbar.innerHTML = `<div class="table-view-search">
            <i class="bi bi-search"></i>
            <input type="text" class="form-control form-control-sm"
                   placeholder="Search..." id="table-search-input"
                   oninput="onTableSearch(this.value)" value="${tableViewSearchTerm}">
        </div>`;
    } else {
        toolbar.innerHTML = '';
    }

    // Load data (from shared cache or fetch)
    body.innerHTML = '<div class="loading">Loading...</div>';

    try {
        tableViewData = await fetchQuery(view.source_query);
        renderTableViewRows(viewKey);
    } catch (error) {
        body.innerHTML = `<div class="text-danger">Error: ${error.message}</div>`;
    }
}

/**
 * Render table rows with current sort and search applied
 */
function renderTableViewRows(viewKey) {
    const view = manifest.views[viewKey];
    if (!view || !view.columns) return;

    const body = document.getElementById('table-view-body');
    let rows = [...tableViewData];

    // Apply search
    if (tableViewSearchTerm) {
        const term = tableViewSearchTerm.toLowerCase();
        const searchableCols = view.columns.filter(c => c.searchable).map(c => c.key);
        rows = rows.filter(row =>
            searchableCols.some(key => {
                const val = row[key];
                return val && String(val).toLowerCase().includes(term);
            })
        );
    }

    // Apply sort
    if (tableViewSort) {
        const { key, direction } = tableViewSort;
        rows.sort((a, b) => {
            let va = a[key], vb = b[key];
            if (va == null) va = '';
            if (vb == null) vb = '';
            if (typeof va === 'number' && typeof vb === 'number') {
                return direction === 'asc' ? va - vb : vb - va;
            }
            va = String(va).toLowerCase();
            vb = String(vb).toLowerCase();
            if (va < vb) return direction === 'asc' ? -1 : 1;
            if (va > vb) return direction === 'asc' ? 1 : -1;
            return 0;
        });
    }

    // Build table
    let html = `<div class="table-view-stats text-muted mb-2">${rows.length} of ${tableViewData.length} records</div>`;
    html += '<table class="manifest-table"><thead><tr>';

    view.columns.forEach(col => {
        const sortIcon = getSortIcon(col.key);
        const sortable = col.sortable ? `onclick="onTableSort('${viewKey}', '${col.key}')"` : '';
        const sortableClass = col.sortable ? 'sortable' : '';
        html += `<th class="${sortableClass}" ${sortable}>${col.label} ${sortIcon}</th>`;
    });
    html += '</tr></thead><tbody>';

    // Manifest-driven click handler
    const rowClick = view.on_row_click;
    const getClick = rowClick
        ? (row) => `onclick="openDetail('${rowClick.detail_view}', ${row[rowClick.id_key]})"`
        : null;

    // row_color_key: color rows based on a column value (e.g. diff_status)
    const rowColorKey = view.row_color_key;
    const rowColorMap = view.row_color_map || {};

    if (rows.length === 0) {
        html += `<tr><td colspan="${view.columns.length}" class="text-center text-muted py-4">No matching records</td></tr>`;
    } else {
        rows.forEach(row => {
            const clickAttr = getClick ? getClick(row) : '';
            let rowClass = '';
            if (rowColorKey && row[rowColorKey]) {
                const colorName = rowColorMap[row[rowColorKey]];
                if (colorName) rowClass = ` class="table-${colorName}"`;
            }
            html += `<tr${rowClass} ${clickAttr}>`;
            view.columns.forEach(col => {
                let val = row[col.key];
                if (col.type === 'color') {
                    const color = val || '';
                    val = color ? `<span class="color-chip" style="background-color:${color}" title="${color}"></span> ${color}` : '';
                } else if (col.type === 'boolean') {
                    val = val ? (col.true_label || BOOLEAN_TRUE_LABEL) : (col.false_label || BOOLEAN_FALSE_LABEL);
                } else if (val == null) {
                    val = '';
                }
                const italic = col.italic ? `<i>${val}</i>` : val;
                html += `<td>${italic}</td>`;
            });
            html += '</tr>';
        });
    }

    html += '</tbody></table>';
    body.innerHTML = html;
}

/**
 * Get sort indicator icon for a column
 */
function getSortIcon(key) {
    if (!tableViewSort || tableViewSort.key !== key) return '';
    return tableViewSort.direction === 'asc'
        ? '<i class="bi bi-caret-up-fill"></i>'
        : '<i class="bi bi-caret-down-fill"></i>';
}

/**
 * Handle table column sort click
 */
function onTableSort(viewKey, key) {
    if (tableViewSort && tableViewSort.key === key) {
        tableViewSort.direction = tableViewSort.direction === 'asc' ? 'desc' : 'asc';
    } else {
        tableViewSort = { key, direction: 'asc' };
    }
    renderTableViewRows(viewKey);
}

/**
 * Handle table search input
 */
function onTableSearch(value) {
    tableViewSearchTerm = value;
    renderTableViewRows(currentView);
}

/**
 * Render ICS Chronostratigraphic Chart as a hierarchical colored table
 */
async function renderNestedTableView(viewKey) {
    const view = manifest.views[viewKey];
    if (!view) return;

    const hOpts = view.hierarchy_options || {};
    const ntOpts = view.nested_table_display || {};
    const opts = { ...hOpts, ...ntOpts };

    const header = document.getElementById('chart-view-header');
    const body = document.getElementById('chart-view-body');

    header.innerHTML = `<h5><i class="bi ${view.icon || 'bi-clock-history'}"></i> ${view.title}</h5>
                        <p class="text-muted mb-0">${view.description || ''}</p>`;

    body.innerHTML = '<div class="loading">Loading...</div>';

    try {
        const rows = await fetchQuery(view.source_query);

        // Build rank→column mapping from manifest
        const rankColumns = opts.rank_columns || [
            {rank: 'Eon'}, {rank: 'Era'}, {rank: 'Period'},
            {rank: 'Sub-Period'}, {rank: 'Epoch'}, {rank: 'Age'}
        ];
        const rankColMap = {};
        rankColumns.forEach((rc, i) => { rankColMap[rc.rank] = i; });
        const colCount = rankColumns.length + 1; // +1 for value column

        // Build tree from flat data
        const tree = buildHierarchy(rows, hOpts);
        // Compute leaf counts for rowspan
        tree.forEach(node => computeLeafCount(node));
        // Collect leaf rows (each row = root→leaf path)
        const leafRows = [];
        tree.forEach(node => collectLeafRows(node, [], leafRows, 0, rankColMap, opts));

        // Render HTML table
        body.innerHTML = renderChartHTML(leafRows, opts);
    } catch (error) {
        body.innerHTML = `<div class="text-danger">Error: ${error.message}</div>`;
    }
}

/**
 * Resolve view variants: if the view defines variant_key + variants,
 * merge the matching variant (by current global param value) over the base view.
 * This lets a single view definition switch source_query, correlation_display, etc.
 * based on a global control like provenance_id.
 */
function resolveViewVariant(view) {
    if (!view.variants || !view.variant_key) return view;
    const paramValue = String(globalControls[view.variant_key] ?? view.default_variant ?? '');
    const variant = view.variants[paramValue];
    if (!variant) return view;
    // Shallow merge: variant properties override base view properties
    return { ...view, ...variant };
}

/**
 * Render a map-based supergroup selector (e.g. Korean peninsula with clickable markers).
 * Reads map data from manifest.supergroup_map.
 */
function renderMapSelectorView(viewKey) {
    const container = document.getElementById('map-selector-content');
    if (!container) return;

    const mapData = manifest.supergroup_map;
    if (!mapData || !mapData.supergroups) {
        container.innerHTML = '<div class="text-muted p-4">No map data available</div>';
        return;
    }

    const vb = mapData.map?.viewBox || '0 0 200 360';
    const paths = mapData.map?.paths || {};
    const supergroups = mapData.supergroups;
    const currentSg = globalControls.supergroup_id || supergroups[0]?.id;

    const [, , vbW, vbH] = vb.split(/\s+/).map(Number);
    const bgImage = mapData.map?.background_image || '/static/images/kmap.png';

    // SVG overlay: transparent background, markers only
    let svg = `<svg viewBox="${vb}" class="map-selector-overlay" xmlns="http://www.w3.org/2000/svg">`;
    svg += '<defs><filter id="map-shadow"><feDropShadow dx="0" dy="1" stdDeviation="2" flood-opacity="0.15"/></filter></defs>';

    // Supergroup markers
    for (const sg of supergroups) {
        const m = sg.marker;
        const isActive = sg.id === currentSg;
        const r = 50;
        svg += `<g class="map-marker" data-sg-id="${sg.id}" style="cursor:pointer">`;
        svg += `<circle cx="${m.x}" cy="${m.y}" r="${r}" fill="${sg.color}" fill-opacity="0.75" stroke="white" stroke-width="4" filter="url(#map-shadow)" />`;
        svg += `<text x="${m.x}" y="${m.y - r - 16}" text-anchor="middle" class="map-marker-name">${sg.name_ko}</text>`;
        svg += `<text x="${m.x}" y="${m.y - r - 48}" text-anchor="middle" class="map-marker-age">${sg.age_range}</text>`;
        svg += `</g>`;
    }

    svg += '</svg>';

    // Title + subtitle
    const title = mapData.map?.title || 'Stratigraphy';
    const subtitle = mapData.map?.subtitle || '';
    container.innerHTML = `
        <div class="map-selector-header">
            <h4>${title}</h4>
            <p class="text-muted">${subtitle}</p>
        </div>
        <div class="map-selector-body">
            <div class="map-selector-frame">
                <img src="${bgImage}" class="map-selector-bg" alt="Korean Peninsula" />
                ${svg}
            </div>
        </div>
    `;

    // Click handlers
    container.querySelectorAll('.map-marker').forEach(g => {
        g.addEventListener('click', () => {
            const sgId = g.dataset.sgId;
            enterSupergroupView(sgId);
        });
    });
}

/**
 * Filter provenance dropdown to only show entries matching the given IDs.
 */
function updateProvenanceFilter(allowedIds) {
    const pvSelect = document.getElementById('gc-provenance_id');
    if (!pvSelect) return;
    for (const opt of pvSelect.options) {
        const val = parseInt(opt.value, 10);
        opt.style.display = allowedIds.includes(val) ? '' : 'none';
    }
}

/**
 * Show the map landing page (hides tabs and controls, full-screen map).
 */
function showMapLanding() {
    // Hide tabs bar and all view containers
    document.querySelector('.view-tabs-bar').style.display = 'none';
    document.querySelectorAll('.view-container').forEach(el => el.style.display = 'none');

    // Show map container
    const mapEl = document.getElementById('view-map');
    mapEl.style.display = '';
    renderMapSelectorView('map_selector');

    // Wire up Home button to return to map landing
    const homeLink = document.getElementById('navbar-home');
    if (homeLink) {
        homeLink.onclick = (e) => {
            e.preventDefault();
            showMapLanding();
        };
    }
}

/**
 * Enter a supergroup: show tabs + controls, switch to the supergroup's default view.
 */
function enterSupergroupView(sgId) {
    const sg = manifest.supergroup_map.supergroups.find(s => s.id === sgId);
    if (!sg) return;

    // Set global controls
    globalControls.supergroup_id = sgId;
    if (sg.provenance_ids && sg.provenance_ids.length > 0) {
        globalControls.provenance_id = sg.provenance_ids[0];
    }

    // Save preference
    fetch(`${API_BASE}/preferences/supergroup_id`, {
        method: 'PUT', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({value: sgId})
    }).catch(() => {});

    // Hide map, show tabs bar
    document.getElementById('view-map').style.display = 'none';
    document.querySelector('.view-tabs-bar').style.display = '';

    // Build tabs (excluding map_selector) and render global controls
    const viewKeys = Object.keys(manifest.views).filter(k =>
        manifest.views[k].type !== 'detail' && manifest.views[k].display !== 'map_selector'
    );
    currentView = sg.default_view || viewKeys[0] || 'strat_tree';
    buildViewTabs();
    renderGlobalControls();
    queryCache = {};
    switchToView(currentView);

    // Init search if not done
    initGlobalSearch();
    preloadSearchIndex();
}

/**
 * Render a correlation chart — pre-computed rows with explicit rowspan values.
 * Each row has columns with _rowspan suffix fields; rowspan=0 means skip (covered by previous).
 */
async function renderCorrelationView(viewKey) {
    const baseView = manifest.views[viewKey];
    if (!baseView) return;

    // Resolve variant: merge variant-specific config over base view
    const view = resolveViewVariant(baseView);

    const corrOpts = view.correlation_display || {};
    const columns = corrOpts.columns || [];

    const header = document.getElementById('chart-view-header');
    const body = document.getElementById('chart-view-body');

    header.innerHTML = `<h5><i class="bi ${view.icon || 'bi-layers-half'}"></i> ${view.title}</h5>
                        <p class="text-muted mb-0">${view.description || ''}</p>`;
    body.innerHTML = '<div class="loading">Loading...</div>';

    try {
        const rows = await fetchQuery(view.source_query);

        // Build column groups for header
        const colGroups = corrOpts.column_groups || [];

        let html = '<table class="ics-chart correlation-chart">';

        // Header row 1: group spans
        if (colGroups.length > 0) {
            html += '<thead><tr>';
            colGroups.forEach(g => {
                const cs = g.colspan > 1 ? ` colspan="${g.colspan}"` : '';
                html += `<th${cs}>${g.label}</th>`;
            });
            html += '</tr>';
        } else {
            html += '<thead>';
        }

        // Header row 2: individual column labels
        html += '<tr>';
        columns.forEach(col => {
            html += `<th>${col.label}</th>`;
        });
        html += '</tr></thead><tbody>';

        // Data rows
        rows.forEach(row => {
            html += '<tr>';
            columns.forEach(col => {
                const val = row[col.key];
                const rsField = col.rowspan_key;
                const rs = rsField ? (row[rsField] || 0) : 1;

                // rowspan 0 = skip (covered by previous row's cell)
                if (rsField && rs === 0) return;

                const rsAttr = rs > 1 ? ` rowspan="${rs}"` : '';
                let cls = col.css_class || '';
                // border_follow: hide top border when the referenced formation is a continuation row
                const hideBorder = col.border_follow && (row[col.border_follow] || 0) === 0;
                const showBottom = col.border_bottom_values && col.border_bottom_values.includes(val);
                const italic = col.italic ? 'font-style:italic;' : '';
                const borderStyle = (hideBorder ? 'border-top:hidden;' : '')
                                  + (showBottom ? 'border-bottom:1px solid rgba(0,0,0,0.3);' : '');
                const styleStr = (italic || borderStyle) ? ` style="${italic}${borderStyle}"` : '';

                const displayVal = val ? (val + (col.suffix || '')) : '';
                html += `<td${rsAttr} class="${cls}"${styleStr}>${displayVal}</td>`;
            });
            html += '</tr>';
        });

        html += '</tbody></table>';
        body.innerHTML = html;
    } catch (error) {
        body.innerHTML = `<div class="text-danger">Error: ${error.message}</div>`;
    }
}

/**
 * Build tree from flat rows (unified hierarchy builder).
 * sort_by: "label" (alphabetical) or "order_key" (numerical).
 * skip_ranks: ranks to skip (children promoted to parent level).
 */
function buildHierarchy(rows, opts) {
    opts = opts || {};
    const idKey = opts.id_key || 'id';
    const parentKey = opts.parent_key || 'parent_id';
    const labelKey = opts.label_key || 'name';
    const rankKey = opts.rank_key || 'rank';
    const sortBy = opts.sort_by || 'label';
    const orderKey = opts.order_key || 'id';
    const skipRanks = opts.skip_ranks || [];

    const byId = {};
    rows.forEach(r => { byId[r[idKey]] = { ...r, children: [] }; });

    const roots = [];
    rows.forEach(r => {
        const node = byId[r[idKey]];
        if (r[parentKey] && byId[r[parentKey]]) {
            const parent = byId[r[parentKey]];
            if (skipRanks.includes(parent[rankKey])) {
                roots.push(node);
            } else {
                parent.children.push(node);
            }
        } else if (!r[parentKey]) {
            if (skipRanks.includes(r[rankKey])) {
                // Don't add skipped rank itself; its children will be promoted
            } else {
                roots.push(node);
            }
        }
    });

    // Sort based on sort_by option
    function sortChildren(node) {
        if (sortBy === 'order_key') {
            node.children.sort((a, b) => (a[orderKey] || 0) - (b[orderKey] || 0));
        } else {
            node.children.sort((a, b) => (a[labelKey] || '').localeCompare(b[labelKey] || ''));
        }
        node.children.forEach(sortChildren);
    }
    if (sortBy === 'order_key') {
        roots.sort((a, b) => (a[orderKey] || 0) - (b[orderKey] || 0));
    } else {
        roots.sort((a, b) => (a[labelKey] || '').localeCompare(b[labelKey] || ''));
    }
    roots.forEach(sortChildren);

    return roots;
}

/**
 * Compute leaf count for each node (= rowspan).
 * A leaf node (no children) has leafCount = 1.
 */
function computeLeafCount(node) {
    if (node.children.length === 0) {
        node.leafCount = 1;
        return 1;
    }
    let count = 0;
    node.children.forEach(c => { count += computeLeafCount(c); });
    node.leafCount = count;
    return count;
}

/**
 * Check if a node has a direct child at the next rank column (for colspan calculation).
 * e.g., Period (col 2) checking if any child is Sub-Period (col 3).
 */
function hasDirectChildRank(node, parentCol, rankColMap, rankKey) {
    return node.children.some(c => rankColMap[c[rankKey]] === parentCol + 1);
}

/**
 * Collect leaf rows via DFS. Each leaf produces one table row.
 * path = array of { node, col, colspan, rowspan } for ancestors that start at this leaf's row.
 * parentEndCol = the first column after the parent's span (used to detect gaps like Pridoli)
 * rankColMap = rank→column index mapping from nested_table_display
 */
function collectLeafRows(node, ancestorPath, leafRows, parentEndCol, rankColMap, opts) {
    opts = opts || {};
    const rankKey = opts.rank_key || 'rank';
    const maxCol = Object.keys(rankColMap).length - 1; // last rank column index

    let col = rankColMap[node[rankKey]] !== undefined ? rankColMap[node[rankKey]] : maxCol;

    // If node has children but no direct child at col+1, extend colspan to bridge the gap
    let colspan = 1;
    if (node.children.length > 0 && !hasDirectChildRank(node, col, rankColMap, rankKey)) {
        const childCols = node.children.map(c => rankColMap[c[rankKey]]).filter(c => c !== undefined);
        if (childCols.length > 0) {
            const minChildCol = Math.min(...childCols);
            if (minChildCol > col + 1) {
                colspan = minChildCol - col;
            }
        }
    }

    // Adjust for parent-child column gap (e.g., Pridoli: Age directly under Period)
    if (parentEndCol !== undefined && col > parentEndCol) {
        const originalEndCol = col + colspan - 1;
        col = parentEndCol;
        colspan = originalEndCol - col + 1;
    }

    const entry = { node, col, colspan, rowspan: node.leafCount };
    const myEndCol = col + colspan;

    if (node.children.length === 0) {
        // Leaf: extend colspan to fill remaining columns up to last rank column
        const endCol = col + colspan - 1;
        if (endCol < maxCol) {
            colspan = maxCol - col + 1; // extend to last rank col inclusive
            entry.colspan = colspan;
        }

        // Build the row: ancestor cells + this cell
        const row = [...ancestorPath, entry];
        leafRows.push(row);
    } else {
        // Non-leaf: first child inherits this node in its path, rest don't
        node.children.forEach((child, i) => {
            if (i === 0) {
                collectLeafRows(child, [...ancestorPath, entry], leafRows, myEndCol, rankColMap, opts);
            } else {
                collectLeafRows(child, [], leafRows, myEndCol, rankColMap, opts);
            }
        });
    }
}

/**
 * Determine if a hex color is light (for text contrast)
 */
function isLightColor(hex) {
    if (!hex) return true;
    hex = hex.replace('#', '');
    if (hex.length === 3) hex = hex[0]+hex[0]+hex[1]+hex[1]+hex[2]+hex[2];
    const r = parseInt(hex.substr(0, 2), 16);
    const g = parseInt(hex.substr(2, 2), 16);
    const b = parseInt(hex.substr(4, 2), 16);
    // Luminance formula
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.5;
}

/**
 * Render the ICS chart as an HTML table (manifest-driven)
 */
function renderChartHTML(leafRows, opts) {
    opts = opts || {};
    const rankColumns = opts.rank_columns || [
        {rank: 'Eon', label: 'Eon'}, {rank: 'Era', label: 'Era'},
        {rank: 'Period', label: 'System / Period'}, {rank: 'Sub-Period', label: 'Sub-Period'},
        {rank: 'Epoch', label: 'Series / Epoch'}, {rank: 'Age', label: 'Stage / Age'}
    ];
    const valueCol = opts.value_column || {key: 'start_mya', label: 'Age (Ma)'};
    const cellClick = opts.cell_click || {id_key: 'id'};
    const labelKey = opts.label_key || 'name';
    const colorKey = opts.color_key || 'color';
    const idKey = opts.id_key || 'id';

    const headers = rankColumns.map(rc => rc.label).concat(valueCol.label);

    let html = '<table class="ics-chart"><thead><tr>';
    headers.forEach(h => { html += `<th>${h}</th>`; });
    html += '</tr></thead><tbody>';

    leafRows.forEach(row => {
        html += '<tr>';
        // Render ancestor + leaf cells
        row.forEach(entry => {
            const n = entry.node;
            const bgColor = n[colorKey] || '#f8f9fa';
            const textColor = isLightColor(bgColor) ? '#222' : '#fff';
            const rs = entry.rowspan > 1 ? ` rowspan="${entry.rowspan}"` : '';
            const cs = entry.colspan > 1 ? ` colspan="${entry.colspan}"` : '';
            const vk = valueCol.key;
            const title = n[vk] != null ? `${n[labelKey]} (${n[vk]}–${n.end_mya || 0} Ma)` : n[labelKey];
            const clickAttr = cellClick.detail_view
                ? `onclick="openDetail('${cellClick.detail_view}', ${n[cellClick.id_key || idKey]})"`
                : '';
            html += `<td${rs}${cs} style="background-color:${bgColor}; color:${textColor};" `
                  + `title="${title}" ${clickAttr}>`
                  + `${n[labelKey]}</td>`;
        });

        // Value column: use the leaf node's value
        const leaf = row[row.length - 1].node;
        const ageMa = leaf[valueCol.key] != null ? leaf[valueCol.key] : '';
        html += `<td class="ics-age">${ageMa}</td>`;

        html += '</tr>';
    });

    html += '</tbody></table>';
    return html;
}

/**
 * Load tree from manifest source_query (flat data → client-side tree)
 */
async function loadTree() {
    const container = document.getElementById('tree-container');

    try {
        // Use manifest source_query if available, otherwise fallback
        let tree;
        const viewDef = manifest && manifest.views && currentTreeViewKey && manifest.views[currentTreeViewKey];
        if (viewDef && viewDef.source_query && viewDef.hierarchy_options) {
            const rows = await fetchQuery(viewDef.source_query);
            tree = buildHierarchy(rows, viewDef.hierarchy_options);
        } else {
            throw new Error('No manifest tree definition found');
        }

        // Compute genera_count dynamically: fetch direct genus counts per parent,
        // then propagate up the tree so each node shows total descendant genera.
        const tOpts = (viewDef && viewDef.tree_display) || {};
        if (tOpts.count_key === 'genera_count') {
            try {
                const countRows = await fetchQuery('taxonomy_tree_genera_counts');
                const directCounts = {};
                countRows.forEach(r => { directCounts[r.parent_id] = r.genera_count; });
                const idKey = viewDef.hierarchy_options.id_key || 'id';
                function propagateCounts(node) {
                    let sum = directCounts[node[idKey]] || 0;
                    if (node.children) {
                        node.children.forEach(child => { sum += propagateCounts(child); });
                    }
                    node.genera_count = sum;
                    return sum;
                }
                tree.forEach(propagateCounts);
            } catch (e) { /* genera counts unavailable — ignore */ }
        }

        container.innerHTML = '';

        tree.forEach(node => {
            container.appendChild(createTreeNode(node));
        });
    } catch (error) {
        container.innerHTML = `<div class="text-danger">Error loading tree: ${error.message}</div>`;
    }
}

/**
 * Create tree node element recursively (manifest-driven)
 */
function createTreeNode(node) {
    const div = document.createElement('div');
    div.className = 'tree-node';

    const viewDef = manifest && manifest.views && currentTreeViewKey && manifest.views[currentTreeViewKey];
    const hOpts = (viewDef && viewDef.hierarchy_options) || {};
    const tOpts = (viewDef && viewDef.tree_display) || {};
    const leafRank = tOpts.leaf_rank || null;
    const rankKey = hOpts.rank_key || 'rank';
    const labelKey = hOpts.label_key || 'name';
    const countKey = tOpts.count_key || null;
    const idKey = hOpts.id_key || 'id';

    const hasChildren = node.children && node.children.length > 0;
    const isLeaf = node[rankKey] === leafRank || (!hasChildren && leafRank);

    // Node content
    const content = document.createElement('div');
    content.className = `tree-node-content rank-${node[rankKey]}`;
    content.dataset.id = node[idKey];
    content.dataset.rank = node[rankKey];
    content.dataset.name = node[labelKey];

    // Toggle icon
    const toggle = document.createElement('span');
    toggle.className = 'tree-toggle';
    if (hasChildren) {
        toggle.innerHTML = '<i class="bi bi-chevron-down"></i>';
    }
    content.appendChild(toggle);

    // Folder/File icon
    const icon = document.createElement('span');
    icon.className = 'tree-icon';
    if (isLeaf) {
        icon.innerHTML = '<i class="bi bi-folder-fill"></i>';
    } else {
        icon.innerHTML = '<i class="bi bi-folder2"></i>';
    }
    content.appendChild(icon);

    // Label (with rank abbreviation from manifest.rank_display)
    const label = document.createElement('span');
    label.className = 'tree-label';
    const rankAbbr = manifest?.rank_display?.[node[rankKey]]?.abbr;
    label.textContent = node[labelKey] + (rankAbbr ? ' ' + rankAbbr : '');
    content.appendChild(label);

    // Count (for leaf nodes)
    if (isLeaf && node[countKey] > 0) {
        const count = document.createElement('span');
        count.className = 'tree-count';
        count.textContent = `(${node[countKey]})`;
        content.appendChild(count);
    }

    // Info icon — detail view from manifest
    const infoBtn = document.createElement('span');
    infoBtn.className = 'tree-info';
    infoBtn.innerHTML = '<i class="bi bi-info-circle"></i>';
    infoBtn.title = 'View details';
    infoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const infoOpts = tOpts.on_node_info || {};
        if (infoOpts.detail_view) {
            openDetail(infoOpts.detail_view, node[infoOpts.id_key || idKey]);
        }
    });
    content.appendChild(infoBtn);

    // Click handler
    content.addEventListener('click', (e) => {
        if (hasChildren) {
            // Toggle children visibility
            const children = div.querySelector('.tree-children');
            if (children) {
                children.classList.toggle('collapsed');
                const chevron = toggle.querySelector('i');
                chevron.className = children.classList.contains('collapsed')
                    ? 'bi bi-chevron-right'
                    : 'bi bi-chevron-down';
            }
        }

        if (isLeaf) {
            selectTreeLeaf(node[idKey], node[labelKey]);
        }
    });

    div.appendChild(content);

    // Children container
    if (hasChildren) {
        const childrenDiv = document.createElement('div');
        childrenDiv.className = 'tree-children';

        node.children.forEach(child => {
            childrenDiv.appendChild(createTreeNode(child));
        });

        div.appendChild(childrenDiv);
    }

    return div;
}

/**
 * Select a tree leaf node and load its items (manifest-driven)
 */
async function selectTreeLeaf(leafId, leafName) {
    // Close mobile drawer when a leaf is selected
    closeMobileTree();

    // Update selection highlight
    document.querySelectorAll('.tree-node-content.selected').forEach(el => {
        el.classList.remove('selected');
    });
    document.querySelector(`.tree-node-content[data-id="${leafId}"]`)?.classList.add('selected');

    selectedLeafId = leafId;

    const viewDef = manifest && manifest.views && currentTreeViewKey && manifest.views[currentTreeViewKey];
    const tOpts = (viewDef && viewDef.tree_display) || {};
    const filterDef = tOpts.item_valid_filter || {};
    const hasFilterDef = filterDef.key ? true : false;

    // Update header with filter checkbox (only if filter is defined)
    const header = document.getElementById('list-header');
    const filterHtml = hasFilterDef ? `
            <div class="form-check">
                <input class="form-check-input" type="checkbox" id="validOnlyCheck"
                       ${showOnlyValid ? 'checked' : ''} onchange="toggleValidFilter()">
                <label class="form-check-label" for="validOnlyCheck">${filterDef.label || 'Valid only'}</label>
            </div>` : '';
    header.innerHTML = `
        <div class="d-flex justify-content-between align-items-center">
            <h5 class="mb-0">
                <button class="mobile-tree-toggle" onclick="toggleMobileTree()" title="Show tree">
                    <i class="bi bi-layout-sidebar"></i>
                </button>
                <i class="bi bi-folder-fill"></i> ${leafName}
            </h5>
            ${filterHtml}
        </div>`;

    // Load items via named query from manifest
    const container = document.getElementById('list-container');
    container.innerHTML = '<div class="loading">Loading...</div>';

    try {
        let items;
        if (tOpts.item_query && tOpts.item_param) {
            const baseUrl = `${API_BASE}/queries/${tOpts.item_query}/execute`;
            const qp = new URLSearchParams({ ...globalControls, [tOpts.item_param]: leafId });
            const url = `${baseUrl}?${qp}`;
            const response = await fetch(url);
            if (!response.ok) throw new Error('Failed to load items');
            const data = await response.json();
            items = data.rows;
        } else {
            throw new Error('No manifest item query defined');
        }

        currentItems = items;  // Store for filtering
        renderTreeItemTable();

    } catch (error) {
        container.innerHTML = `<div class="text-danger">Error loading items: ${error.message}</div>`;
    }
}


/**
 * Toggle valid-only filter
 */
function toggleValidFilter() {
    showOnlyValid = document.getElementById('validOnlyCheck').checked;
    renderTreeItemTable();
}

/**
 * Render tree leaf item table with current filter (manifest-driven columns)
 */
function renderTreeItemTable() {
    const container = document.getElementById('list-container');

    const viewDef = manifest && manifest.views && currentTreeViewKey && manifest.views[currentTreeViewKey];
    const hOpts = (viewDef && viewDef.hierarchy_options) || {};
    const tOpts = (viewDef && viewDef.tree_display) || {};
    const filterDef = tOpts.item_valid_filter || {};
    const filterKey = filterDef.key || null;
    const columns = tOpts.item_columns || [
        {key: 'name', label: 'Name'},
        {key: 'id', label: 'ID'}
    ];
    const clickDef = tOpts.on_item_click || {id_key: 'id'};
    const idKey = hOpts.id_key || 'id';

    const hasFilter = filterKey && currentItems.some(g => filterKey in g);
    const items = (hasFilter && showOnlyValid)
        ? currentItems.filter(g => g[filterKey])
        : currentItems;

    if (items.length === 0) {
        const message = hasFilter && showOnlyValid && currentItems.length > 0
            ? `No valid items (${currentItems.length} invalid)`
            : 'No items found';
        container.innerHTML = `
            <div class="empty-state">
                <i class="bi bi-inbox"></i>
                <p>${message}</p>
            </div>`;
        return;
    }

    // Count stats
    let html = '';
    if (hasFilter) {
        const validCount = currentItems.filter(g => g[filterKey]).length;
        const invalidCount = currentItems.length - validCount;
        const statsText = showOnlyValid
            ? `Showing ${validCount} valid` + (invalidCount > 0 ? ` (${invalidCount} invalid hidden)` : '')
            : `Showing all ${currentItems.length} (${validCount} valid, ${invalidCount} invalid)`;
        html += `<div class="item-stats text-muted mb-2">${statsText}</div>`;
    } else {
        html += `<div class="item-stats text-muted mb-2">${items.length} items</div>`;
    }

    html += '<table class="item-table"><thead><tr>';
    columns.forEach(col => { html += `<th>${col.label}</th>`; });
    html += '</tr></thead><tbody>';

    items.forEach(g => {
        const rowClass = (hasFilter && !g[filterKey]) ? 'invalid' : '';
        const detailView = clickDef.detail_view;
        const clickAttr = detailView
            ? `onclick="openDetail('${detailView}', ${g[clickDef.id_key || idKey]})"`
            : '';
        html += `<tr class="${rowClass}" ${clickAttr}>`;
        columns.forEach(col => {
            let val = g[col.key];
            if (col.truncate && val) val = truncate(val, col.truncate);
            if (col.type === 'boolean' || col.format === 'boolean') {
                val = val ? (col.true_label || BOOLEAN_TRUE_LABEL) : (col.false_label || BOOLEAN_FALSE_LABEL);
            } else if (val == null) {
                val = '';
            }
            if (col.italic) {
                html += `<td class="item-name"><i>${val}</i></td>`;
            } else {
                html += `<td>${val}</td>`;
            }
        });
        html += '</tr>';
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}

/**
 * Expand tree path to a specific node and highlight it
 */
function expandTreeToNode(nodeId) {
    const nodeContent = document.querySelector(`.tree-node-content[data-id="${nodeId}"]`);
    if (!nodeContent) return;

    // Walk up DOM to expand all collapsed parent containers
    let element = nodeContent.parentElement;
    while (element) {
        if (element.classList && element.classList.contains('tree-children') && element.classList.contains('collapsed')) {
            element.classList.remove('collapsed');
            const parentContent = element.previousElementSibling;
            if (parentContent) {
                const chevron = parentContent.querySelector('.tree-toggle i');
                if (chevron) chevron.className = 'bi bi-chevron-down';
            }
        }
        element = element.parentElement;
    }

    // Highlight the node
    document.querySelectorAll('.tree-node-content.selected').forEach(el => {
        el.classList.remove('selected');
    });
    nodeContent.classList.add('selected');
    nodeContent.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/**
 * Expand all tree nodes
 */
function expandAll() {
    document.querySelectorAll('.tree-children.collapsed').forEach(el => {
        el.classList.remove('collapsed');
    });
    document.querySelectorAll('.tree-toggle i').forEach(el => {
        el.className = 'bi bi-chevron-down';
    });
}

/**
 * Collapse all tree nodes
 */
function collapseAll() {
    document.querySelectorAll('.tree-children').forEach(el => {
        el.classList.add('collapsed');
    });
    document.querySelectorAll('.tree-toggle i').forEach(el => {
        el.className = 'bi bi-chevron-right';
    });
}

/**
 * Build temporal range HTML.
 * Reads link target from field.link.detail_view and mapping data key from
 * field.mapping_key — all manifest-driven, no hardcoded domain knowledge.
 */
function buildTemporalRangeHTML(field, data) {
    const code = resolveDataPath(data, field.key);
    if (!code) return '-';
    let html = `<code>${code}</code>`;
    const mappingKey = field.mapping_key;
    const detailView = field.link && field.link.detail_view;
    if (mappingKey && detailView) {
        const mapping = resolveDataPath(data, mappingKey);
        if (mapping && Array.isArray(mapping) && mapping.length > 0) {
            const links = mapping.map(m =>
                `<a class="detail-link" onclick="openDetail('${detailView}', ${m.id})">${m.name}</a>` +
                (m.mapping_type && m.mapping_type !== 'exact' ? ` <small class="text-muted">(${m.mapping_type})</small>` : '')
            ).join(', ');
            html += ` &rarr; ${links}`;
        }
    }
    return html;
}

/**
 * Build hierarchy HTML.
 * Reads link target from field.link.detail_view and data key from field.data_key
 * — all manifest-driven, no hardcoded domain knowledge.
 */
function buildHierarchyHTML(field, data) {
    const dataKey = field.data_key || field.key;
    const arr = resolveDataPath(data, dataKey);
    if (arr && Array.isArray(arr) && arr.length > 0) {
        const detailView = field.link && field.link.detail_view;
        return arr.map(h => {
            if (detailView && h.id != null) {
                return `<a class="detail-link" onclick="openDetail('${detailView}', ${h.id})">${h.name}</a>`;
            }
            return h.name || h;
        }).join(' &rarr; ');
    }
    return '-';
}

/**
 * Truncate text with ellipsis
 */
function truncate(text, maxLength) {
    if (!text) return '';
    return text.length > maxLength ? text.substring(0, maxLength) + '...' : text;
}

/**
 * Build the static HTML for the annotation section (form + placeholder for list)
 */
function buildAnnotationSectionHTML(entityType, entityId) {
    return `
        <div class="annotation-section" id="annotation-section-${entityType}-${entityId}">
            <h6>My Notes</h6>
            <div id="annotation-list-${entityType}-${entityId}">
                <div class="loading">Loading notes...</div>
            </div>
            ${overlayReadonly ? '' : `<div class="annotation-form mt-2">
                <div class="mb-2">
                    <select class="form-select form-select-sm" id="annotation-type-${entityType}-${entityId}">
                        <option value="note">Note</option>
                        <option value="correction">Correction</option>
                        <option value="alternative">Alternative</option>
                        <option value="link">Link</option>
                    </select>
                </div>
                <div class="mb-2">
                    <textarea class="form-control form-control-sm" id="annotation-content-${entityType}-${entityId}"
                              rows="2" placeholder="Add a note..."></textarea>
                </div>
                <div class="d-flex gap-2">
                    <input type="text" class="form-control form-control-sm" id="annotation-author-${entityType}-${entityId}"
                           placeholder="Author (optional)" style="max-width: 200px;">
                    <button class="btn btn-sm btn-outline-primary"
                            onclick="addAnnotation('${entityType}', ${entityId})">Add</button>
                </div>
            </div>`}
        </div>`;
}

/**
 * Load annotations for an entity and render them
 */
async function loadAnnotations(entityType, entityId) {
    const listContainer = document.getElementById(`annotation-list-${entityType}-${entityId}`);
    if (!listContainer) return;

    try {
        const annUrl = `${API_BASE}/annotations/${entityType}/${entityId}`;
        const response = await fetch(annUrl);
        const annotations = await response.json();

        if (annotations.length === 0) {
            listContainer.innerHTML = '<p class="text-muted mb-0" style="font-size:0.85rem;">No notes yet.</p>';
            return;
        }

        let html = '';
        annotations.forEach(a => {
            const typeBadge = {
                'note': 'bg-info',
                'correction': 'bg-warning text-dark',
                'alternative': 'bg-success',
                'link': 'bg-primary'
            }[a.annotation_type] || 'bg-secondary';

            html += `
                <div class="annotation-item">
                    <div class="d-flex justify-content-between align-items-start">
                        <div>
                            <span class="badge ${typeBadge}" style="font-size:0.7rem;">${a.annotation_type}</span>
                            ${a.author ? `<small class="text-muted ms-1">${a.author}</small>` : ''}
                            <small class="text-muted ms-1">${a.created_at}</small>
                        </div>
                        ${overlayReadonly ? '' : `<button class="btn btn-sm btn-outline-danger" style="padding:0 4px; font-size:0.7rem;"
                                onclick="deleteAnnotation(${a.id}, '${entityType}', ${entityId})">
                            <i class="bi bi-x"></i>
                        </button>`}
                    </div>
                    <div style="margin-top:4px; font-size:0.9rem;">${a.content}</div>
                </div>`;
        });

        listContainer.innerHTML = html;
    } catch (error) {
        listContainer.innerHTML = `<div class="text-danger" style="font-size:0.85rem;">Error loading notes.</div>`;
    }
}

/**
 * Add a new annotation
 */
async function addAnnotation(entityType, entityId) {
    const contentEl = document.getElementById(`annotation-content-${entityType}-${entityId}`);
    const typeEl = document.getElementById(`annotation-type-${entityType}-${entityId}`);
    const authorEl = document.getElementById(`annotation-author-${entityType}-${entityId}`);

    const content = contentEl.value.trim();
    if (!content) return;

    try {
        const postUrl = `${API_BASE}/annotations`;
        const response = await fetch(postUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                entity_type: entityType,
                entity_id: entityId,
                annotation_type: typeEl.value,
                content: content,
                author: authorEl.value.trim() || null
            })
        });

        if (response.ok) {
            contentEl.value = '';
            loadAnnotations(entityType, entityId);
        }
    } catch (error) {
        // Silent fail
    }
}

/**
 * Delete an annotation
 */
async function deleteAnnotation(annotationId, entityType, entityId) {
    try {
        const delUrl = `${API_BASE}/annotations/${annotationId}`;
        const response = await fetch(delUrl, {
            method: 'DELETE'
        });

        if (response.ok) {
            loadAnnotations(entityType, entityId);
        }
    } catch (error) {
        // Silent fail
    }
}


// ═══════════════════════════════════════════════════════════════════════
// Generic Manifest-Driven Detail Renderer (Phase 39)
// ═══════════════════════════════════════════════════════════════════════

/**
 * Open a detail view by manifest key. Falls back to auto-detail if view is missing.
 */
async function openDetail(viewKey, entityId) {
    if (manifest && manifest.views[viewKey]) {
        await renderDetailFromManifest(viewKey, entityId);
    } else if (viewKey.endsWith('_detail')) {
        const table = viewKey.replace('_detail', '');
        await renderAutoDetail(table, entityId);
    }
}

/**
 * Render an auto-generated detail modal for a table row (fallback when no manifest detail view).
 */
async function renderAutoDetail(table, entityId) {
    const modalBody = document.getElementById('detailModalBody');
    const modalTitle = document.getElementById('detailModalTitle');

    modalBody.innerHTML = '<div class="loading">Loading...</div>';
    detailModal.show();

    try {
        const response = await fetch(`${API_BASE}/auto/detail/${table}?id=${entityId}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();

        modalTitle.textContent = data.name || data.title || data.code || `${table} #${entityId}`;

        let html = '<div class="row g-2">';
        for (const [key, value] of Object.entries(data)) {
            if (value == null) continue;
            const label = key.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
            html += `<div class="col-md-4 fw-bold text-muted">${label}</div>`;
            html += `<div class="col-md-8">${value}</div>`;
        }
        html += '</div>';
        modalBody.innerHTML = html;
    } catch (error) {
        modalBody.innerHTML = `<div class="text-danger">Error loading details: ${error.message}</div>`;
    }
}

/**
 * Resolve a dotted path (e.g., "parent.name") on a data object.
 */
function resolveDataPath(data, path) {
    if (!data || !path) return undefined;
    return path.split('.').reduce((obj, key) => (obj != null ? obj[key] : undefined), data);
}

/**
 * Check a condition against data. Supports:
 *  - string key: truthy check (arrays check length > 0)
 *  - falsy/missing condition: always true
 */
function checkCondition(data, condition) {
    if (!condition) return true;
    const val = resolveDataPath(data, condition);
    if (Array.isArray(val)) return val.length > 0;
    return !!val;
}

/**
 * Build the modal title from a title_template and data.
 */
function buildDetailTitle(template, data) {
    if (!template || !template.format) return data.name || '';
    let title = template.format;
    // Replace {icon} with Bootstrap icon
    if (template.icon) {
        title = title.replace('{icon}', `<i class="bi ${template.icon}"></i>`);
    } else {
        title = title.replace('{icon}', '');
    }
    // Replace {field} placeholders
    title = title.replace(/\{(\w+)\}/g, (match, key) => {
        const val = data[key];
        return (val != null && val !== '') ? val : '';
    });
    return title.trim();
}

/**
 * Compute a derived value. Built-in compute functions.
 */
function computeValue(computeName, data, row) {
    const src = row || data;
    switch (computeName) {
        case 'time_range':
            if (src.start_mya != null && src.end_mya != null)
                return `${src.start_mya} — ${src.end_mya} Ma`;
            return '-';
        default:
            return '-';
    }
}

/**
 * Format a cell value according to field definition.
 */
function formatFieldValue(field, value, data) {
    const fmt = field.format;

    if (fmt === 'computed') {
        value = computeValue(field.compute, data);
    }

    if (value == null || value === '') {
        // For boolean, treat null/undefined as false
        if (fmt === 'boolean') return field.false_label || BOOLEAN_FALSE_LABEL;
        return '-';
    }

    switch (fmt) {
        case 'italic':
            return `<i>${value}</i>`;
        case 'boolean': {
            const cls = value ? '' : (field.false_class || '');
            const label = value ? (field.true_label || BOOLEAN_TRUE_LABEL) : (field.false_label || BOOLEAN_FALSE_LABEL);
            return cls ? `<span class="${cls}">${label}</span>` : label;
        }
        case 'link': {
            const linkDef = field.link;
            if (!linkDef) return value;
            const linkId = resolveDataPath(data, linkDef.id_path || linkDef.id_key);
            if (linkId == null) return value;
            return `<a class="detail-link" onclick="openDetail('${linkDef.detail_view}', ${linkId})">${value}</a>`;
        }
        case 'color_chip':
            return `<span class="color-chip" style="background-color:${value}"></span> ${value}`;
        case 'code':
            return `<code>${value}</code>`;
        case 'hierarchy':
            return buildHierarchyHTML(field, data);
        case 'temporal_range':
            return buildTemporalRangeHTML(field, data);
        case 'computed':
            return value; // already computed above
        default:
            return value;
    }
}

/**
 * Render a field_grid section.
 */
function renderFieldGrid(section, data) {
    const fields = section.fields || [];
    let gridHtml = '';

    for (const field of fields) {
        // Per-field condition check
        if (field.condition && !checkCondition(data, field.condition)) continue;

        let value = resolveDataPath(data, field.key);
        let formatted = formatFieldValue(field, value, data);

        // Suffix support (e.g., year + year_suffix)
        if (field.suffix_key) {
            const suffix = resolveDataPath(data, field.suffix_key);
            if (suffix) {
                if (field.suffix_format) {
                    formatted += ` <small class="text-muted">${field.suffix_format.replace('{value}', suffix)}</small>`;
                } else {
                    formatted += suffix;
                }
            }
        }

        gridHtml += `
            <span class="detail-label">${field.label}:</span>
            <span class="detail-value">${formatted}</span>`;
    }

    if (!gridHtml) return '';
    const titleHtml = section.title ? `<h6>${section.title}</h6>` : '';
    return `
        <div class="detail-section">
            ${titleHtml}
            <div class="detail-grid">${gridHtml}
            </div>
        </div>`;
}

/**
 * Render a linked_table section.
 */
function renderLinkedTable(section, data) {
    const rows = data[section.data_key] || [];
    const columns = section.columns || [];
    const onClick = section.on_row_click;
    const title = section.title ? section.title.replace('{count}', rows.length) : '';

    // Admin: check if this linked_table has an editable entity_type
    const sectionEntity = section.entity_type;
    const hasAdmin = appMode === 'admin' && sectionEntity && entitySchemas && entitySchemas[sectionEntity];
    const sectionSchema = hasAdmin ? entitySchemas[sectionEntity] : null;
    const canCreate = hasAdmin && (sectionSchema.operations || []).includes('create');
    const canUpdate = hasAdmin && (sectionSchema.operations || []).includes('update');
    const canDelete = hasAdmin && (sectionSchema.operations || []).includes('delete');
    const entityIdKey = section.entity_id_key || 'id';

    // Build title with optional Add button
    let titleHtml = '';
    if (title) {
        titleHtml = `<div class="d-flex align-items-center gap-2"><h6 class="mb-0">${title}</h6>`;
        if (canCreate) {
            // Resolve default values from parent data
            const defaults = {};
            for (const [field, source] of Object.entries(section.entity_defaults || {})) {
                defaults[field] = data[source];
            }
            const defaultsJson = escapeHtml(JSON.stringify(defaults));
            titleHtml += `<button class="btn btn-sm btn-outline-success py-0 px-1" onclick="openCreateFormWithDefaults('${sectionEntity}', '${defaultsJson}')" title="Add"><i class="bi bi-plus"></i></button>`;
        }
        titleHtml += '</div>';
    }

    // Empty handling
    if (rows.length === 0) {
        if (section.show_empty || canCreate) {
            return `
                <div class="detail-section">
                    ${titleHtml}
                    <p class="text-muted">${section.empty_message || 'No data.'}</p>
                </div>`;
        }
        return '';
    }

    // Header
    let html = `
        <div class="detail-section">
            ${titleHtml}
            <div class="detail-list">
                <table class="manifest-table">
                    <thead><tr>`;
    columns.forEach(col => {
        let label = col.label;
        if (col.label_map && rows.length > 0) {
            const values = new Set(rows.map(r => r[col.label_map.key]));
            if (values.size === 1) {
                label = col.label_map.map[values.values().next().value] || label;
            }
        }
        html += `<th>${label}</th>`;
    });
    if (canUpdate || canDelete) html += '<th></th>';
    html += '</tr></thead><tbody>';

    // Rows
    rows.forEach(row => {
        const rowPk = row[entityIdKey];
        const clickAttr = onClick
            ? ` onclick="openDetail('${onClick.detail_view}', ${row[onClick.id_key]})"`
            : '';
        html += `<tr${clickAttr}>`;

        columns.forEach(col => {
            let val = (col.format === 'computed')
                ? computeValue(col.compute, data, row)
                : row[col.key];

            // Column-level link (e.g., link within item table)
            if (col.link && val) {
                const linkId = row[col.link.id_key];
                if (linkId != null) {
                    val = `<a class="detail-link" onclick="event.stopPropagation(); openDetail('${col.link.detail_view}', ${linkId})">${val}</a>`;
                }
            } else if (col.format === 'boolean') {
                val = val ? (col.true_label || BOOLEAN_TRUE_LABEL) : (col.false_label || BOOLEAN_FALSE_LABEL);
            } else if (col.format === 'color_chip') {
                val = val ? `<span class="color-chip" style="background-color:${val}"></span> ${val}` : '';
            } else if (col.format === 'code') {
                val = val ? `<code>${val}</code>` : '';
            } else if (col.italic) {
                val = val ? `<i>${val}</i>` : '';
            } else {
                val = val != null ? val : '';
            }

            html += `<td>${val}</td>`;
        });

        // Admin action buttons per row
        if ((canUpdate || canDelete) && rowPk != null) {
            html += '<td class="text-end text-nowrap">';
            if (canUpdate) {
                html += `<button class="btn btn-sm btn-link p-0 me-1" onclick="event.stopPropagation(); openEditForm('${sectionEntity}', ${rowPk})" title="Edit"><i class="bi bi-pencil"></i></button>`;
            }
            if (canDelete) {
                html += `<button class="btn btn-sm btn-link text-danger p-0" onclick="event.stopPropagation(); confirmDelete('${sectionEntity}', ${rowPk})" title="Delete"><i class="bi bi-trash"></i></button>`;
            }
            html += '</td>';
        }

        html += '</tr>';
    });

    html += '</tbody></table></div></div>';
    return html;
}

/**
 * Render a tagged_list section (badge + text items).
 */
function renderTaggedList(section, data) {
    const items = data[section.data_key] || [];
    if (items.length === 0) return '';

    const titleHtml = section.title ? `<h6>${section.title}</h6>` : '';
    let html = `
        <div class="detail-section">
            ${titleHtml}
            <ul class="list-unstyled">`;

    items.forEach(item => {
        const badge = item[section.badge_key] || '';
        const text = item[section.text_key] || '';
        const badgeHtml = section.badge_format === 'code'
            ? `<code>${badge}</code>`
            : `<span class="badge bg-secondary">${badge}</span>`;
        html += `<li>${badgeHtml} <small class="text-muted ms-1">(${text})</small></li>`;
    });

    html += '</ul></div>';
    return html;
}

/**
 * Render a raw_text section (monospace or paragraph).
 */
function renderRawText(section, data) {
    const value = data[section.data_key];
    if (!value) return '';

    const inner = section.format === 'paragraph'
        ? `<p>${value}</p>`
        : `<div class="raw-entry">${value}</div>`;

    const titleHtml = section.title ? `<h6>${section.title}</h6>` : '';
    return `
        <div class="detail-section">
            ${titleHtml}
            ${inner}
        </div>`;
}

/**
 * Render an annotations section (My Notes with CRUD).
 */
function renderAnnotationsSection(section, data) {
    let entityType;
    if (section.entity_type) {
        entityType = section.entity_type;
    } else if (section.entity_type_from) {
        entityType = (data[section.entity_type_from] || '').toLowerCase();
    }
    if (!entityType) return '';
    return buildAnnotationSectionHTML(entityType, data.id);
}

/**
 * Dispatch section rendering by type.
 */
function renderDetailSection(section, data) {
    // Section-level condition check
    if (section.condition && !checkCondition(data, section.condition)) return '';

    switch (section.type) {
        case 'field_grid':      return renderFieldGrid(section, data);
        case 'linked_table':    return renderLinkedTable(section, data);
        case 'tagged_list':     return renderTaggedList(section, data);
        case 'raw_text':        return renderRawText(section, data);
        case 'annotations':     return renderAnnotationsSection(section, data);
        default:
            // Fallback: if section has data_key and data is an array, render as linked_table
            if (section.data_key && Array.isArray(data[section.data_key])) {
                return renderLinkedTable(section, data);
            }
            return '';
    }
}

/**
 * Main entry point: render a detail view from manifest definition.
 */
async function renderDetailFromManifest(viewKey, entityId) {
    const view = manifest.views[viewKey];
    if (!view || view.type !== 'detail') return;

    const modalBody = document.getElementById('detailModalBody');
    const modalTitle = document.getElementById('detailModalTitle');

    modalBody.innerHTML = '<div class="loading">Loading...</div>';
    detailModal.show();

    try {
        const url = view.source
            ? resolveApiUrl(view.source.replace('{id}', entityId))
            : `${API_BASE}/composite/${viewKey}?id=${entityId}`;
        const response = await fetch(url);
        if (!response.ok) {
            const err = await response.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${response.status}`);
        }
        const data = await response.json();

        // Redirect: if a more specific detail view exists based on a data field, use it
        // redirect: {"key": "field_name", "map": {"value": "target_view"}}
        if (view.redirect) {
            const redirectValue = data[view.redirect.key];
            const redirectView = redirectValue && view.redirect.map[redirectValue];
            if (redirectView && redirectView !== viewKey && manifest.views[redirectView]) {
                return renderDetailFromManifest(redirectView, entityId);
            }
        }

        // Title + admin buttons
        let titleHtml = buildDetailTitle(view.title_template, data);
        const entityType = findEntityTypeForView(viewKey);
        if (entityType && data.id != null) {
            titleHtml += renderAdminButtons(entityType, data.id, data);
        }
        modalTitle.innerHTML = titleHtml;

        // Sections
        let html = '';
        for (const section of view.sections) {
            html += renderDetailSection(section, data);
        }
        modalBody.innerHTML = html;

        // Post-render: load annotations for any annotations sections
        for (const section of view.sections) {
            if (section.type === 'annotations') {
                let entityType;
                if (section.entity_type) {
                    entityType = section.entity_type;
                } else if (section.entity_type_from) {
                    entityType = (data[section.entity_type_from] || '').toLowerCase();
                }
                if (entityType) {
                    loadAnnotations(entityType, data.id);
                }
            }
        }

    } catch (error) {
        modalBody.innerHTML = `<div class="text-danger">Error loading details: ${error.message}</div>`;
    }
}


// ═══════════════════════════════════════════════════════════════════════
// Global Search (Manifest-Driven)
// ═══════════════════════════════════════════════════════════════════════

/**
 * Escape HTML to prevent XSS
 */
function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/**
 * Build search categories from manifest tab views (non-detail views with source_query + columns).
 */
function buildSearchCategories() {
    if (!manifest || !manifest.views) return [];

    const categories = [];
    for (const [key, view] of Object.entries(manifest.views)) {
        if (view.type === 'detail' || !view.source_query || !view.columns || !view.columns.length) continue;

        categories.push({
            key,
            query: view.source_query,
            label: view.title,
            icon: view.icon || 'bi-square',
            fields: view.columns.map(c => c.key),
            displayField: view.columns[0].key,
            displayItalic: !!view.columns[0].italic,
            metaFields: view.columns.slice(1, 3).map(c => c.key),
            detailView: view.on_row_click ? view.on_row_click.detail_view : null,
            idKey: view.on_row_click ? (view.on_row_click.id_key || 'id') : 'id',
            defaultLimit: 5
        });
    }

    return categories;
}

/**
 * Initialize global search: event listeners, Ctrl+K shortcut, outside click
 */
function initGlobalSearch() {
    const input = document.getElementById('global-search-input');
    const resultsEl = document.getElementById('global-search-results');
    if (!input || !resultsEl) return;

    // Build categories from manifest
    searchCategories = buildSearchCategories();

    // Input event with debounce
    input.addEventListener('input', () => {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            performSearch(input.value);
        }, 200);
    });

    // Keyboard navigation
    input.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveSearchHighlight(1);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveSearchHighlight(-1);
        } else if (e.key === 'Enter') {
            e.preventDefault();
            selectSearchHighlight();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            hideSearchResults();
            input.blur();
        }
    });

    // Ctrl+K shortcut
    document.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            input.focus();
            input.select();
        }
    });

    // Outside click closes dropdown
    document.addEventListener('click', (e) => {
        const container = document.querySelector('.global-search-container');
        if (container && !container.contains(e.target)) {
            hideSearchResults();
        }
    });
}

/**
 * Preload search index: fetch all category queries in parallel
 */
async function preloadSearchIndex() {
    if (searchIndex || searchIndexLoading) return;
    if (searchCategories.length === 0) return;
    searchIndexLoading = true;

    searchIndex = {};

    const promises = searchCategories.map(async (cat) => {
        try {
            const rows = await fetchQuery(cat.query);

            // Pre-compute _searchText for fast matching
            rows.forEach(row => {
                row._searchText = cat.fields
                    .map(f => (row[f] || ''))
                    .join(' ')
                    .toLowerCase();
            });

            searchIndex[cat.key] = rows;
        } catch (e) {
            searchIndex[cat.key] = [];
        }
    });

    await Promise.all(promises);
    searchIndexLoading = false;
}

/**
 * Perform search across all categories
 */
function performSearch(query) {
    const resultsEl = document.getElementById('global-search-results');
    if (!resultsEl) return;

    query = (query || '').trim();

    if (query.length < 2) {
        hideSearchResults();
        return;
    }

    // Show loading if index not ready
    if (!searchIndex) {
        resultsEl.innerHTML = '<div class="search-status"><i class="bi bi-hourglass-split"></i> Building search index...</div>';
        resultsEl.classList.add('visible');
        if (!searchIndexLoading) preloadSearchIndex();
        setTimeout(() => performSearch(query), 300);
        return;
    }

    const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 0);
    searchResults = [];
    searchHighlightIndex = -1;
    searchExpandedCategories = {};

    let html = '';
    let totalResults = 0;

    searchCategories.forEach(cat => {
        const rows = searchIndex[cat.key] || [];

        // Multi-term AND matching
        let matches = rows.filter(row =>
            terms.every(term => row._searchText.includes(term))
        );

        if (matches.length === 0) return;

        // Sort: prefix match on display field first, then alphabetical
        const firstTerm = terms[0];
        matches.sort((a, b) => {
            const aName = (a[cat.displayField] || '').toLowerCase();
            const bName = (b[cat.displayField] || '').toLowerCase();
            const aPrefix = aName.startsWith(firstTerm) ? 0 : 1;
            const bPrefix = bName.startsWith(firstTerm) ? 0 : 1;
            if (aPrefix !== bPrefix) return aPrefix - bPrefix;
            return aName.localeCompare(bName);
        });

        totalResults += matches.length;

        // Category header
        html += `<div class="search-category-header">
            <i class="bi ${cat.icon}"></i> ${cat.label}
            <span class="search-cat-count">${matches.length}</span>
        </div>`;

        // Show limited results
        const limit = cat.defaultLimit;
        const visible = matches.slice(0, limit);
        const remaining = matches.length - limit;

        visible.forEach(row => {
            const idx = searchResults.length;
            searchResults.push({ cat, row });
            html += renderSearchResultItem(cat, row, terms, idx);
        });

        // "+N more" expander
        if (remaining > 0) {
            const catKey = cat.key;
            html += `<div class="search-more-item" data-cat="${catKey}" onclick="expandSearchCategory('${catKey}', this)">+${remaining} more</div>`;
            searchExpandedCategories[catKey] = { matches: matches.slice(limit), cat, startIdx: searchResults.length };
        }
    });

    if (totalResults === 0) {
        html = '<div class="search-status">No results found</div>';
    }

    resultsEl.innerHTML = html;
    resultsEl.classList.add('visible');
}

/**
 * Render a single search result item
 */
function renderSearchResultItem(cat, row, terms, idx) {
    const displayVal = row[cat.displayField] || '';
    const highlighted = highlightTerms(escapeHtml(displayVal), terms);

    let mainHtml = cat.displayItalic
        ? `<i>${highlighted}</i>`
        : highlighted;

    let metaHtml = '';
    if (cat.metaFields && cat.metaFields.length > 0) {
        const metaParts = cat.metaFields
            .map(f => row[f] || '')
            .filter(v => v)
            .join(', ');
        if (metaParts) {
            const metaText = truncate(metaParts, 60);
            metaHtml = `<span class="search-result-meta">${escapeHtml(metaText)}</span>`;
        }
    }

    const clickable = cat.detailView ? '' : ' style="cursor:default; opacity:0.7;"';

    return `<div class="search-result-item" data-idx="${idx}"
                 onclick="onSearchResultClick(${idx})"
                 onmouseenter="searchHighlightIndex=${idx}; updateSearchHighlight()"${clickable}>
        <span class="search-result-main">${mainHtml}</span>
        ${metaHtml}
    </div>`;
}

/**
 * Highlight search terms in text using <mark> tags
 */
function highlightTerms(escapedText, terms) {
    let result = escapedText;
    terms.forEach(term => {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(`(${escaped})`, 'gi');
        result = result.replace(regex, '<mark>$1</mark>');
    });
    return result;
}

/**
 * Expand a "+N more" category to show all results
 */
function expandSearchCategory(catKey, el) {
    const data = searchExpandedCategories[catKey];
    if (!data) return;

    const input = document.getElementById('global-search-input');
    const query = (input ? input.value : '').trim();
    const terms = query.toLowerCase().split(/\s+/).filter(t => t.length > 0);

    let html = '';
    data.matches.forEach(row => {
        const idx = searchResults.length;
        searchResults.push({ cat: data.cat, row });
        html += renderSearchResultItem(data.cat, row, terms, idx);
    });

    el.insertAdjacentHTML('afterend', html);
    el.remove();
    delete searchExpandedCategories[catKey];
}

/**
 * Handle search result click
 */
function onSearchResultClick(idx) {
    const item = searchResults[idx];
    if (!item || !item.cat.detailView) return;

    hideSearchResults();

    const id = item.row[item.cat.idKey];
    openDetail(item.cat.detailView, id);
}

/**
 * Move highlight up/down
 */
function moveSearchHighlight(delta) {
    if (searchResults.length === 0) return;

    searchHighlightIndex += delta;
    if (searchHighlightIndex < 0) searchHighlightIndex = searchResults.length - 1;
    if (searchHighlightIndex >= searchResults.length) searchHighlightIndex = 0;

    updateSearchHighlight();
}

/**
 * Update highlight visual
 */
function updateSearchHighlight() {
    const resultsEl = document.getElementById('global-search-results');
    if (!resultsEl) return;

    resultsEl.querySelectorAll('.search-result-item').forEach(el => {
        el.classList.toggle('highlighted', parseInt(el.dataset.idx) === searchHighlightIndex);
    });

    // Scroll into view
    const highlighted = resultsEl.querySelector('.search-result-item.highlighted');
    if (highlighted) {
        highlighted.scrollIntoView({ block: 'nearest' });
    }
}

/**
 * Select the currently highlighted result
 */
function selectSearchHighlight() {
    if (searchHighlightIndex >= 0 && searchHighlightIndex < searchResults.length) {
        onSearchResultClick(searchHighlightIndex);
    }
}

/**
 * Hide search results dropdown
 */
function hideSearchResults() {
    const resultsEl = document.getElementById('global-search-results');
    if (resultsEl) {
        resultsEl.classList.remove('visible');
    }
    searchHighlightIndex = -1;
}


// ═══════════════════════════════════════════════════════════════════════
// Admin Mode — CRUD UI
// ═══════════════════════════════════════════════════════════════════════

/**
 * Find the entity type for a given detail view key or table view key.
 */
function findEntityTypeForView(viewKey) {
    if (!entitySchemas) return null;
    // Direct match: view key starts with entity name
    for (const etype of Object.keys(entitySchemas)) {
        if (viewKey.startsWith(etype)) return etype;
    }
    // Check source_query mapping
    const view = manifest && manifest.views && manifest.views[viewKey];
    if (view && view.source_query) {
        for (const [etype, schema] of Object.entries(entitySchemas)) {
            if (schema.table === etype || view.source_query.includes(etype)) return etype;
        }
    }
    return null;
}

/**
 * Render admin buttons (Edit/Delete) in the detail modal header.
 */
function renderAdminButtons(entityType, entityId, data) {
    if (appMode !== 'admin' || !entitySchemas || !entitySchemas[entityType]) return '';
    const schema = entitySchemas[entityType];
    const ops = schema.operations || [];
    let html = '<div class="admin-buttons ms-auto d-flex gap-1">';
    if (ops.includes('update')) {
        html += `<button class="btn btn-sm btn-outline-primary" onclick="openEditForm('${entityType}', ${entityId})"><i class="bi bi-pencil"></i> Edit</button>`;
    }
    if (ops.includes('delete')) {
        html += `<button class="btn btn-sm btn-outline-danger" onclick="confirmDelete('${entityType}', ${entityId})"><i class="bi bi-trash"></i> Delete</button>`;
    }
    html += '</div>';
    return html;
}

/**
 * Build a form for creating/editing an entity.
 */
function buildEntityForm(entityType, data, isEdit) {
    const schema = entitySchemas[entityType];
    if (!schema) return '';
    let html = `<form id="entity-form" data-entity-type="${entityType}" data-pk="${isEdit ? data[schema.pk] : ''}">`;
    for (const [fname, fdef] of Object.entries(schema.fields)) {
        const label = fdef.label || fname.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
        const value = data ? (data[fname] ?? fdef.default ?? '') : (fdef.default ?? '');
        const required = fdef.required ? 'required' : '';
        html += `<div class="mb-3">`;
        html += `<label class="form-label">${label}${fdef.required ? ' <span class="text-danger">*</span>' : ''}</label>`;
        if (isEdit && fdef.readonly_on_edit) {
            // Read-only on edit: show as static text + hidden input to preserve value
            html += `<input type="hidden" name="${fname}" value="${value}">`;
            html += `<p class="form-control-plaintext" data-fk-readonly="${fname}">${escapeHtml(String(value))}</p>`;
        } else if (fdef.enum) {
            html += `<select class="form-select" name="${fname}" ${required}>`;
            html += `<option value="">-- Select --</option>`;
            for (const opt of fdef.enum) {
                const sel = String(value) === String(opt) ? 'selected' : '';
                html += `<option value="${opt}" ${sel}>${opt}</option>`;
            }
            html += `</select>`;
        } else if (fdef.type === 'boolean') {
            const checked = value ? 'checked' : '';
            html += `<div class="form-check"><input class="form-check-input" type="checkbox" name="${fname}" ${checked}></div>`;
        } else if (fdef.fk) {
            html += `<div class="fk-autocomplete" data-fk="${fdef.fk}">`;
            html += `<input type="hidden" name="${fname}" value="${value}">`;
            html += `<input type="text" class="form-control" data-fk-search="${fname}" placeholder="Search..." value="${value}" autocomplete="off">`;
            html += `<div class="fk-results list-group" style="display:none; position:absolute; z-index:1000; max-height:200px; overflow-y:auto;"></div>`;
            html += `</div>`;
        } else if (fdef.type === 'integer' || fdef.type === 'real') {
            const step = fdef.type === 'real' ? 'step="any"' : '';
            html += `<input type="number" class="form-control" name="${fname}" value="${value}" ${step} ${required}>`;
        } else {
            html += `<input type="text" class="form-control" name="${fname}" value="${escapeHtml(String(value))}" ${required}>`;
        }
        html += `</div>`;
    }
    html += `<div class="d-flex gap-2 justify-content-end">`;
    html += `<button type="button" class="btn btn-secondary" data-bs-dismiss="modal">Cancel</button>`;
    html += `<button type="submit" class="btn btn-primary">${isEdit ? 'Save' : 'Create'}</button>`;
    html += `</div></form>`;
    return html;
}

/**
 * Open the edit form for an entity.
 */
async function openEditForm(entityType, entityId) {
    const modalBody = document.getElementById('detailModalBody');
    const modalTitle = document.getElementById('detailModalTitle');
    modalBody.innerHTML = '<div class="loading">Loading...</div>';

    try {
        const resp = await fetch(`${API_BASE}/entities/${entityType}/${entityId}`);
        if (!resp.ok) throw new Error('Failed to load entity');
        const data = await resp.json();
        modalTitle.innerHTML = `Edit ${entityType}`;
        modalBody.innerHTML = buildEntityForm(entityType, data, true);
        setupFormHandlers(entityType, true, entityId);
        await resolveFkDisplayNames(entityType, data);
    } catch (e) {
        modalBody.innerHTML = `<div class="text-danger">${e.message}</div>`;
    }
}

/**
 * Open the create form for an entity type.
 */
function openCreateForm(entityType) {
    const modalBody = document.getElementById('detailModalBody');
    const modalTitle = document.getElementById('detailModalTitle');
    modalTitle.innerHTML = `New ${entityType}`;
    modalBody.innerHTML = buildEntityForm(entityType, null, false);
    detailModal.show();
    setupFormHandlers(entityType, false);
}

/**
 * Open the create form with pre-filled defaults (e.g., from a parent detail view).
 */
async function openCreateFormWithDefaults(entityType, defaultsJson) {
    const defaults = JSON.parse(defaultsJson);
    const modalBody = document.getElementById('detailModalBody');
    const modalTitle = document.getElementById('detailModalTitle');
    modalTitle.innerHTML = `New ${entityType}`;
    modalBody.innerHTML = buildEntityForm(entityType, defaults, false);
    detailModal.show();
    setupFormHandlers(entityType, false);
    await resolveFkDisplayNames(entityType, defaults);
}

/**
 * Build a short display label for an FK entity row using schema-defined fields.
 * Uses first 2 non-FK fields (e.g. "Paramicroparia (Genus)", "JELL (2002)").
 */
function fkDisplayLabel(entity, entityType) {
    const schema = entitySchemas[entityType];
    if (!schema) return String(Object.values(entity)[0]);
    const display = Object.entries(schema.fields)
        .filter(([, fd]) => !fd.fk)
        .slice(0, 2)
        .map(([fname]) => entity[fname])
        .filter(v => v != null && String(v) !== '');
    if (display.length === 0) return String(entity[schema.pk]);
    if (display.length === 1) return String(display[0]);
    return `${display[0]} (${display[1]})`;
}

/**
 * Resolve FK field IDs to display names in the form.
 * For each FK field with a numeric value, fetches the referenced entity
 * and shows its name instead of the raw ID.
 */
async function resolveFkDisplayNames(entityType, data) {
    const schema = entitySchemas[entityType];
    if (!schema || !data) return;
    const form = document.getElementById('entity-form');
    if (!form) return;

    const resolved = {};
    const promises = [];
    for (const [fname, fdef] of Object.entries(schema.fields)) {
        if (!fdef.fk || data[fname] == null || data[fname] === '') continue;
        const [fkTable] = fdef.fk.split('.');
        let searchType = null;
        for (const [etype, s] of Object.entries(entitySchemas)) {
            if (s.table === fkTable) { searchType = etype; break; }
        }
        if (!searchType) continue;

        const fkId = data[fname];
        // Target: editable search input or readonly display element
        const searchInput = form.querySelector(`[data-fk-search="${fname}"]`);
        const readonlyEl = form.querySelector(`[data-fk-readonly="${fname}"]`);
        if (!searchInput && !readonlyEl) continue;

        promises.push(
            fetch(`${API_BASE}/entities/${searchType}/${fkId}`)
                .then(r => r.ok ? r.json() : null)
                .then(entity => {
                    if (!entity) return;
                    const label = fkDisplayLabel(entity, searchType);
                    if (searchInput) searchInput.value = label;
                    if (readonlyEl) readonlyEl.textContent = label;
                    resolved[fname] = entity;
                })
                .catch(() => {})
        );
    }
    await Promise.all(promises);

    // Store subject taxon rank on the object_taxon search input for PLACED_IN filtering
    if (resolved['subject_taxon_id'] && resolved['subject_taxon_id'].rank) {
        const objInput = form.querySelector('[data-fk-search="object_taxon_id"]');
        if (objInput) objInput._subjectRank = resolved['subject_taxon_id'].rank;
    }
}

/**
 * Set up form submit handler and FK autocomplete.
 */
function setupFormHandlers(entityType, isEdit, entityId) {
    const form = document.getElementById('entity-form');
    if (!form) return;

    // Form submit
    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const formData = new FormData(form);
        const data = {};
        const schema = entitySchemas[entityType];
        for (const [fname, fdef] of Object.entries(schema.fields)) {
            if (fdef.type === 'boolean') {
                data[fname] = formData.has(fname) ? 1 : 0;
            } else {
                const val = formData.get(fname);
                if (val !== null && val !== '') {
                    data[fname] = (fdef.type === 'integer') ? parseInt(val, 10) :
                                  (fdef.type === 'real') ? parseFloat(val) : val;
                }
            }
        }

        try {
            const url = isEdit ? `${API_BASE}/entities/${entityType}/${entityId}` : `${API_BASE}/entities/${entityType}`;
            const method = isEdit ? 'PATCH' : 'POST';
            const resp = await fetch(url, {method, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data)});
            if (!resp.ok) {
                const err = await resp.json().catch(() => ({}));
                throw new Error(err.error || `HTTP ${resp.status}`);
            }
            detailModal.hide();
            // Refresh current view
            queryCache = {};
            if (currentView) switchToView(currentView);
        } catch (err) {
            let alertEl = form.querySelector('.alert');
            if (!alertEl) {
                alertEl = document.createElement('div');
                alertEl.className = 'alert alert-danger mt-2';
                form.prepend(alertEl);
            }
            alertEl.textContent = err.message;
        }
    });

    // Rank hierarchy for PLACED_IN filtering (low → high)
    const RANK_ORDER = ['Genus', 'Subfamily', 'Family', 'Superfamily', 'Suborder', 'Order', 'Class'];

    function getHigherRanks(rank) {
        const normalized = rank.charAt(0).toUpperCase() + rank.slice(1).toLowerCase();
        const idx = RANK_ORDER.indexOf(normalized);
        if (idx < 0) return null;
        return RANK_ORDER.slice(idx + 1);
    }

    // FK autocomplete
    form.querySelectorAll('[data-fk-search]').forEach(input => {
        const fname = input.dataset.fkSearch;
        const hiddenInput = form.querySelector(`input[name="${fname}"]`);
        const wrapper = input.closest('.fk-autocomplete');
        const fk = wrapper.dataset.fk;
        const [fkTable] = fk.split('.');
        const resultsList = wrapper.querySelector('.fk-results');
        let debounce = null;

        input.addEventListener('input', () => {
            clearTimeout(debounce);
            debounce = setTimeout(async () => {
                const q = input.value.trim();
                if (q.length < 1) { resultsList.style.display = 'none'; return; }
                // Find the entity type that maps to this FK table
                let searchType = null;
                for (const [etype, schema] of Object.entries(entitySchemas)) {
                    if (schema.table === fkTable) { searchType = etype; break; }
                }
                if (!searchType) { resultsList.style.display = 'none'; return; }

                // Build search URL with optional rank filter
                let searchUrl = `${API_BASE}/search/${searchType}?q=${encodeURIComponent(q)}`;
                const predSel = form.querySelector('[name="predicate"]');
                if (fname === 'object_taxon_id' && predSel && predSel.value === 'PLACED_IN') {
                    // Resolve subject taxon rank for filtering
                    const subjectId = form.querySelector('input[name="subject_taxon_id"]')?.value;
                    if (subjectId && input._subjectRank) {
                        const higher = getHigherRanks(input._subjectRank);
                        if (higher && higher.length > 0) {
                            searchUrl += `&rank=${encodeURIComponent(higher.join(','))}`;
                        }
                    }
                }

                const resp = await fetch(searchUrl);
                if (!resp.ok) return;
                const results = await resp.json();
                resultsList.innerHTML = '';
                for (const row of results) {
                    const pk = row[entitySchemas[searchType].pk];
                    const displayText = fkDisplayLabel(row, searchType);
                    const item = document.createElement('a');
                    item.className = 'list-group-item list-group-item-action';
                    item.href = '#';
                    item.textContent = displayText;
                    item.addEventListener('click', (e) => {
                        e.preventDefault();
                        hiddenInput.value = pk;
                        input.value = displayText;
                        resultsList.style.display = 'none';
                        // Update subject rank on object_taxon input for PLACED_IN filtering
                        if (fname === 'subject_taxon_id' && row.rank) {
                            const objInput = form.querySelector('[data-fk-search="object_taxon_id"]');
                            if (objInput) objInput._subjectRank = row.rank;
                        }
                    });
                    resultsList.appendChild(item);
                }
                resultsList.style.display = results.length ? 'block' : 'none';
            }, 200);
        });

        // Hide on blur
        input.addEventListener('blur', () => setTimeout(() => resultsList.style.display = 'none', 200));
    });
}

/**
 * Confirm and delete an entity.
 */
async function confirmDelete(entityType, entityId) {
    if (!confirm(`Delete this ${entityType}? This cannot be undone.`)) return;
    try {
        const resp = await fetch(`${API_BASE}/entities/${entityType}/${entityId}`, {method: 'DELETE'});
        if (!resp.ok) {
            const err = await resp.json().catch(() => ({}));
            throw new Error(err.error || `HTTP ${resp.status}`);
        }
        detailModal.hide();
        queryCache = {};
        if (currentView) switchToView(currentView);
    } catch (e) {
        alert(`Delete failed: ${e.message}`);
    }
}

/**
 * Render "Add" button for a table/list view if admin mode + entity is editable.
 */
function renderAddButton(entityType) {
    if (appMode !== 'admin' || !entitySchemas || !entitySchemas[entityType]) return '';
    const ops = entitySchemas[entityType].operations || [];
    if (!ops.includes('create')) return '';
    return `<button class="btn btn-sm btn-success ms-2" onclick="openCreateForm('${entityType}')"><i class="bi bi-plus-lg"></i> Add</button>`;
}

/**
 * Hub Refresh — trigger server-side hub sync.
 * Button visibility is set after manifest loads (see initApp).
 */

async function hubRefresh() {
    const btn = document.getElementById('hub-refresh-btn');
    if (!btn || btn.disabled) return;

    btn.disabled = true;
    btn.querySelector('i').classList.add('syncing');

    try {
        const res = await fetch('/api/hub/sync', { method: 'POST' });
        if (res.status === 404 || res.status === 405) {
            btn.title = 'Hub sync not available in this mode';
            return;
        }
        const data = await res.json();
        if (data.status === 'ok') {
            const n = data.synced || 0;
            const msg = n > 0 ? `${n} package(s) synced. Reloading...` : 'Already up to date.';
            btn.title = msg;
            if (n > 0) {
                // Reload to pick up new/updated packages
                setTimeout(() => location.reload(), 800);
            }
        } else {
            btn.title = `Sync error: ${data.detail || 'unknown'}`;
        }
    } catch (e) {
        btn.title = `Sync failed: ${e.message}`;
    } finally {
        btn.disabled = false;
        const icon = btn.querySelector('i');
        if (icon) icon.classList.remove('syncing');
    }
}

/**
 * Hamburger menu toggle for mobile
 */
(function initHamburger() {
    document.addEventListener('DOMContentLoaded', () => {
        const toggle = document.getElementById('hamburger-toggle');
        const tabs = document.getElementById('view-tabs');
        if (!toggle || !tabs) return;

        toggle.addEventListener('click', (e) => {
            e.stopPropagation();
            const open = tabs.classList.toggle('mobile-open');
            toggle.innerHTML = open
                ? '<i class="bi bi-x-lg"></i>'
                : '<i class="bi bi-list"></i>';
        });

        // Close menu when a tab is clicked
        tabs.addEventListener('click', (e) => {
            if (e.target.closest('.view-tab') && tabs.classList.contains('mobile-open')) {
                tabs.classList.remove('mobile-open');
                toggle.innerHTML = '<i class="bi bi-list"></i>';
            }
        });

        // Close menu when clicking outside
        document.addEventListener('click', (e) => {
            if (tabs.classList.contains('mobile-open') &&
                !tabs.contains(e.target) && e.target !== toggle) {
                tabs.classList.remove('mobile-open');
                toggle.innerHTML = '<i class="bi bi-list"></i>';
            }
        });
    });
})();

// ── Mobile Tree Drawer ────────────────────────────────────────
function toggleMobileTree() {
    const panel = document.querySelector('#view-tree .tree-panel');
    const backdrop = document.getElementById('tree-backdrop');
    if (!panel || !backdrop) return;
    const isOpen = panel.classList.contains('mobile-open');
    if (isOpen) {
        panel.classList.remove('mobile-open');
        backdrop.classList.remove('visible');
    } else {
        panel.classList.add('mobile-open');
        backdrop.classList.add('visible');
    }
}

function closeMobileTree() {
    const panel = document.querySelector('#view-tree .tree-panel');
    const backdrop = document.getElementById('tree-backdrop');
    if (!panel || !backdrop) return;
    panel.classList.remove('mobile-open');
    backdrop.classList.remove('visible');
}

// ---------------------------------------------------------------------------
// Meta-Package UI
// ---------------------------------------------------------------------------

async function renderMetaPackageUI() {
    // Hide tabs and global controls
    const tabContainer = document.getElementById('view-tabs');
    if (tabContainer) tabContainer.innerHTML = '';
    const gcContainer = document.getElementById('global-controls');
    if (gcContainer) gcContainer.innerHTML = '';

    // Hide all existing view containers
    document.querySelectorAll('.view-container').forEach(el => el.style.display = 'none');

    // Create meta-package container (full viewport)
    const wrapper = document.querySelector('.view-container')?.parentElement || document.body;
    const metaView = document.createElement('div');
    metaView.className = 'view-container';
    metaView.id = 'view-meta';
    metaView.style.cssText = 'display:flex; align-items:center; justify-content:center; height:calc(100vh - 56px); overflow:hidden;';
    metaView.innerHTML = '<div id="meta-tree-root" style="width:100%; height:100%;"></div>';
    wrapper.appendChild(metaView);

    const mt = metaManifestData.meta_tree;
    const bn = metaManifestData.package_bindings;
    if (!mt || !bn) {
        document.getElementById('meta-tree-root').innerHTML =
            '<div class="text-danger p-4">Meta tree data not available</div>';
        return;
    }

    // Get package info
    let packageInfo = {};
    try {
        const resp = await fetch('/api/packages');
        if (resp.ok) {
            const pkgs = await resp.json();
            pkgs.forEach(p => { packageInfo[p.name] = p; });
        }
    } catch (e) { /* ignore */ }

    // Build D3 hierarchy data
    const bindingMap = {};
    bn.bindings.forEach(b => {
        (bindingMap[b.node_id] = bindingMap[b.node_id] || []).push(b);
    });

    const nodeMap = {};
    mt.nodes.forEach(n => { nodeMap[n.id] = n; });

    function buildHierarchy(nodeId) {
        const node = nodeMap[nodeId];
        if (!node) return null;

        const result = {
            id: node.id,
            name: node.label,
            rank: node.rank || '',
            type: 'meta', // internal meta node
            children: [],
        };

        // Add child meta-nodes
        mt.nodes.forEach(n => {
            if (n.parent === nodeId) {
                const child = buildHierarchy(n.id);
                if (child) result.children.push(child);
            }
        });

        // Add package leaf nodes from bindings
        const nodeBindings = (bindingMap[nodeId] || [])
            .sort((a, b) => (a.priority || 99) - (b.priority || 99));
        nodeBindings.forEach(b => {
            const pkg = packageInfo[b.package_id];
            result.children.push({
                id: `pkg:${b.package_id}`,
                name: b.root_taxon.name,
                rank: b.root_taxon.rank,
                type: pkg ? 'package' : 'unavailable',
                packageId: b.package_id,
                packageTitle: pkg ? (pkg.title || b.package_id) : b.package_id,
                recordCount: pkg ? pkg.record_count : 0,
                source: b.source || '',
            });
        });

        return result;
    }

    const roots = mt.nodes.filter(n => !n.parent);
    let treeData;
    if (roots.length === 1) {
        treeData = buildHierarchy(roots[0].id);
    } else {
        treeData = { id: 'root', name: 'Life', rank: '', type: 'meta', children: [] };
        roots.forEach(r => {
            const child = buildHierarchy(r.id);
            if (child) treeData.children.push(child);
        });
    }

    // Load D3 and render
    await ensureD3Loaded();
    renderMetaRadialTree(treeData);
}

function upperFirst(s) {
    if (!s) return s;
    return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

function renderMetaRadialTree(treeData) {
    const container = document.getElementById('meta-tree-root');
    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;
    const radius = Math.min(width, height) / 2 - 140;

    const root = d3.hierarchy(treeData);
    const treeLayout = d3.tree()
        .size([2 * Math.PI, radius])
        .separation((a, b) => (a.parent === b.parent ? 1 : 2) / a.depth);

    treeLayout(root);

    const svg = d3.select(container)
        .append('svg')
        .attr('width', width)
        .attr('height', height)
        .style('font', '12px sans-serif');

    const g = svg.append('g')
        .attr('transform', `translate(${width / 2},${height / 2})`);

    // Zoom
    const zoom = d3.zoom()
        .scaleExtent([0.3, 3])
        .on('zoom', (event) => g.attr('transform',
            `translate(${width/2 + event.transform.x},${height/2 + event.transform.y}) scale(${event.transform.k})`));
    svg.call(zoom);

    // Links (curved)
    g.selectAll('.meta-link')
        .data(root.links())
        .join('path')
        .attr('class', 'meta-link')
        .attr('fill', 'none')
        .attr('stroke', d => d.target.data.type === 'unavailable' ? '#21262d' : '#30363d')
        .attr('stroke-width', 1.5)
        .attr('d', d3.linkRadial()
            .angle(d => d.x)
            .radius(d => d.y));

    // Nodes
    const node = g.selectAll('.meta-node')
        .data(root.descendants())
        .join('g')
        .attr('class', 'meta-node')
        .attr('transform', d => `rotate(${d.x * 180 / Math.PI - 90}) translate(${d.y},0)`);

    // Package node radius based on record count (log scale, /100 first)
    function pkgRadius(d) {
        const rc = d.data.recordCount || 0;
        if (rc <= 100) return 5;
        return 5 + Math.log10(rc / 100) * 8; // 1000→~8, 3000→~12, 20000→~18, 40000→~21
    }

    // Circles
    node.append('circle')
        .attr('r', d => {
            if (d.data.type === 'package') return pkgRadius(d);
            if (d.data.type === 'unavailable') return 3;
            return d.children ? 4 : 3;
        })
        .attr('fill', d => {
            if (d.data.type === 'package') return '#58a6ff';
            if (d.data.type === 'unavailable') return '#21262d';
            return d.children ? '#8b949e' : '#484f58';
        })
        .attr('stroke', d => d.data.type === 'package' ? '#1f6feb' : 'none')
        .attr('stroke-width', 1.5)
        .style('cursor', d => d.data.type === 'package' ? 'pointer' : 'default');

    // Click handler for package nodes
    node.filter(d => d.data.type === 'package')
        .style('cursor', 'pointer')
        .on('click', (event, d) => {
            event.stopPropagation();
            window.location.href = `/${d.data.packageId}/`;
        });

    // Hover effect for package nodes
    node.filter(d => d.data.type === 'package')
        .on('mouseover', function(event, d) {
            d3.select(this).select('circle').attr('r', pkgRadius(d) + 2).attr('fill', '#79c0ff');
        })
        .on('mouseout', function(event, d) {
            d3.select(this).select('circle').attr('r', pkgRadius(d)).attr('fill', '#58a6ff');
        });

    // Two-line labels: rank (top, small) + name (bottom, main)
    // First pass: measure and draw background rects for meta nodes
    node.filter(d => d.data.type === 'meta').each(function(d) {
        const g = d3.select(this);
        const isRight = (d.x < Math.PI) === !d.children;
        const xOff = isRight ? 10 : -10;
        const name = upperFirst(d.data.name);
        const rank = d.data.rank ? upperFirst(d.data.rank) : '';
        const fontSize = d.depth === 0 ? 12 : 11;

        // Measure with temporary texts
        const tmpName = g.append('text').text(name).attr('font-size', fontSize + 'px').attr('font-weight', '500');
        const tmpRank = g.append('text').text(rank).attr('font-size', '8px');
        const nameW = tmpName.node().getBBox().width;
        const rankW = tmpRank.node().getBBox().width;
        tmpName.remove(); tmpRank.remove();

        const w = Math.max(nameW, rankW);
        const h = fontSize + 14; // rank line + name line
        const pad = 4;
        g.append('rect')
            .attr('x', isRight ? xOff - pad : xOff - w - pad)
            .attr('y', -h / 2 - pad + 2)
            .attr('width', w + pad * 2)
            .attr('height', h + pad * 2)
            .attr('rx', 3)
            .attr('fill', '#f0f0f0')
            .attr('stroke', '#d0d0d0')
            .attr('stroke-width', 0.5)
            .attr('transform', d.x >= Math.PI ? 'rotate(180)' : null);
    });

    // Text x-offset: accounts for circle radius on package nodes
    function labelX(d) {
        const base = d.data.type === 'package' ? pkgRadius(d) + 6 : 10;
        const isRight = (d.x < Math.PI) === !d.children;
        return isRight ? base : -base;
    }

    // Rank labels (top line) — all nodes with rank
    node.filter(d => d.data.rank)
        .append('text')
        .attr('dy', d => d.data.type === 'meta' ? '-0.5em' : '-0.6em')
        .attr('x', d => labelX(d))
        .attr('text-anchor', d => (d.x < Math.PI) === !d.children ? 'start' : 'end')
        .attr('transform', d => d.x >= Math.PI ? 'rotate(180)' : null)
        .attr('fill', d => d.data.type === 'package' ? '#79c0ff' : '#888')
        .attr('font-size', d => d.data.type === 'package' ? '10px' : '8px')
        .style('cursor', d => d.data.type === 'package' ? 'pointer' : 'default')
        .text(d => upperFirst(d.data.rank))
        .on('click', (event, d) => {
            if (d.data.type === 'package') {
                event.stopPropagation();
                window.location.href = `/${d.data.packageId}/`;
            }
        });

    // Name labels (bottom line) — all nodes
    node.append('text')
        .attr('dy', d => d.data.rank ? '0.9em' : '0.31em')
        .attr('x', d => labelX(d))
        .attr('text-anchor', d => (d.x < Math.PI) === !d.children ? 'start' : 'end')
        .attr('transform', d => d.x >= Math.PI ? 'rotate(180)' : null)
        .attr('fill', d => {
            if (d.data.type === 'package') return '#58a6ff';
            if (d.data.type === 'unavailable') return '#484f58';
            return '#222';
        })
        .attr('font-weight', d => d.data.type === 'package' ? '600' : '500')
        .attr('font-size', d => d.data.type === 'package' ? '14px' : d.depth === 0 ? '12px' : '11px')
        .style('cursor', d => d.data.type === 'package' ? 'pointer' : 'default')
        .text(d => upperFirst(d.data.name))
        .on('click', (event, d) => {
            if (d.data.type === 'package') {
                event.stopPropagation();
                window.location.href = `/${d.data.packageId}/`;
            }
        });

    // Brownian motion animation
    const allNodes = root.descendants();
    const drift = new Map(); // per-node velocity state
    allNodes.forEach(d => {
        drift.set(d, { vx: 0, vy: 0, dx: 0, dy: 0 });
    });

    const maxDrift = 12;    // max displacement in px
    const damping = 0.99;   // velocity decay
    const jitter = 0.02;    // random impulse strength

    function animateBrownian() {
        allNodes.forEach(d => {
            const s = drift.get(d);
            // Random impulse
            s.vx += (Math.random() - 0.5) * jitter;
            s.vy += (Math.random() - 0.5) * jitter;
            // Damping
            s.vx *= damping;
            s.vy *= damping;
            // Update displacement
            s.dx += s.vx;
            s.dy += s.vy;
            // Clamp to max drift range
            const dist = Math.sqrt(s.dx * s.dx + s.dy * s.dy);
            if (dist > maxDrift) {
                const scale = maxDrift / dist;
                s.dx *= scale;
                s.dy *= scale;
                // Bounce back gently
                s.vx -= s.dx * 0.05;
                s.vy -= s.dy * 0.05;
            }
        });

        node.attr('transform', d => {
            const s = drift.get(d);
            const angle = d.x * 180 / Math.PI - 90;
            return `rotate(${angle}) translate(${d.y + s.dx},${s.dy})`;
        });

        g.selectAll('.meta-link')
            .attr('d', d3.linkRadial()
                .angle(d => {
                    const s = drift.get(d);
                    return d.x + (s ? s.dy * 0.002 : 0);
                })
                .radius(d => {
                    const s = drift.get(d);
                    return d.y + (s ? s.dx : 0);
                }));

        requestAnimationFrame(animateBrownian);
    }

    requestAnimationFrame(animateBrownian);
}

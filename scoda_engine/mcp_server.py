import sqlite3
import os
import sys
import re
import argparse
import logging
from mcp.server import Server
from mcp.server.stdio import stdio_server
from mcp.types import Tool, TextContent
import json
import asyncio
from starlette.applications import Starlette
from starlette.routing import Route
from starlette.responses import Response
import uvicorn

logger = logging.getLogger(__name__)

from scoda_engine_core import get_db, get_mcp_tools, get_registry
from scoda_engine_core.scoda_package import get_active_package_name

def row_to_dict(row):
    return dict(row)

# ---------------------------------------------------------------------------
# SQL validation for dynamic tools
# ---------------------------------------------------------------------------

_FORBIDDEN_SQL = re.compile(
    r'\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|ATTACH|DETACH|PRAGMA|VACUUM|REINDEX)\b',
    re.IGNORECASE
)


def _validate_sql(sql):
    """Validate that SQL is a read-only SELECT/WITH statement.

    Raises ValueError if SQL contains forbidden keywords.
    """
    stripped = sql.strip()
    if not stripped.upper().startswith(('SELECT', 'WITH')):
        raise ValueError(f"SQL must start with SELECT or WITH, got: {stripped[:30]!r}")
    if _FORBIDDEN_SQL.search(stripped):
        match = _FORBIDDEN_SQL.search(stripped)
        raise ValueError(f"Forbidden SQL keyword: {match.group()}")


# ---------------------------------------------------------------------------
# Internal query helpers (use existing conn, no open/close)
# ---------------------------------------------------------------------------

def _execute_named_query_internal(conn, query_name, params=None):
    """Execute a named query from ui_queries. Returns result dict or error dict."""
    cursor = conn.cursor()
    if params is None:
        params = {}

    cursor.execute("SELECT sql, params_json FROM ui_queries WHERE name = ?", (query_name,))
    query_row = cursor.fetchone()
    if not query_row:
        logger.warning("Named query not found: %s", query_name)
        return {"error": f"Named query '{query_name}' not found."}

    sql_query = query_row['sql']
    # params_json declares the query's parameters, as a list of names
    # (["country_id"]) or a name -> type map ({"country_name": "text"}). It holds
    # no values: fill each declared parameter the caller left out with None, as
    # the web API does, so COALESCE(:param, default) works.
    merged_params = dict(params)
    if query_row['params_json']:
        try:
            declared = json.loads(query_row['params_json'])
        except ValueError:
            declared = []
        if isinstance(declared, (list, dict)):
            for pname in declared:
                if isinstance(pname, str):
                    merged_params.setdefault(pname, None)

    try:
        cursor.execute(sql_query, merged_params)
        columns = [desc[0] for desc in cursor.description]
        rows = cursor.fetchall()
        logger.debug("Named query '%s' returned %d rows", query_name, len(rows))
        return {
            'query': query_name,
            'columns': columns,
            'row_count': len(rows),
            'rows': [row_to_dict(row) for row in rows]
        }
    except Exception as e:
        logger.error("Named query '%s' failed: %s", query_name, e)
        return {"error": f"Error executing named query '{query_name}': {str(e)}"}


def _execute_composite_for_mcp(conn, view_name, entity_id):
    """Execute a composite detail query (same logic as app.py composite endpoint).

    Reads the manifest, finds the view definition, executes source_query + sub_queries,
    and returns a merged dict.
    """
    cursor = conn.cursor()

    # Read manifest
    cursor.execute("SELECT manifest_json FROM ui_manifest WHERE name = 'default'")
    row = cursor.fetchone()
    if not row:
        return {"error": "No manifest found"}

    manifest = json.loads(row['manifest_json'])
    views = manifest.get('views', {})
    view = views.get(view_name)
    if not view or view.get('type') != 'detail' or 'source_query' not in view:
        return {"error": f"Detail view not found: {view_name}"}

    # Main query
    source_param = view.get('source_param', 'id')
    result = _execute_named_query_internal(conn, view['source_query'], {source_param: entity_id})
    if result is None or result.get('row_count', 0) == 0:
        return {"error": "Not found"}
    if 'error' in result:
        return result

    data = dict(result['rows'][0])

    # Sub-queries
    for key, sub_def in view.get('sub_queries', {}).items():
        params = {}
        for param_name, value_source in sub_def.get('params', {}).items():
            if value_source == 'id':
                params[param_name] = entity_id
            elif value_source.startswith('result.'):
                field = value_source[7:]
                params[param_name] = data.get(field, '')
            else:
                params[param_name] = value_source
        sub_result = _execute_named_query_internal(conn, sub_def['query'], params)
        data[key] = sub_result['rows'] if sub_result and 'rows' in sub_result else []

    return data


# ---------------------------------------------------------------------------
# Package resolution (multi-package serving)
# ---------------------------------------------------------------------------
#
# The MCP server can see several packages at once: the production server scans a
# directory, the desktop GUI registers several .scoda files. Every tool takes an
# optional ``package`` argument. Without it the default package is used:
#
#   1. the active package (GUI/CLI selection, single --scoda-path file);
#   2. legacy single-DB mode (SCODA_DB_PATH, --db-path, tests);
#   3. the only data package in the registry;
#   4. legacy auto-resolution when the registry holds no data package.
#
# With two or more data packages and none of the above, the call fails with a
# message that lists the package names (see the ``list_packages`` tool).
# Meta-packages have no data DB and cannot be queried directly.

PACKAGE_ARG = 'package'

_WRITE_TOOLS = {'add_annotation', 'delete_annotation'}


def _overlay_readonly():
    """True when overlay writes are disabled (SCODA_OVERLAY_READONLY=1).

    The production web server (serve_web) sets it by default; the annotation
    write tools are then not listed and refuse to run.
    """
    return os.environ.get('SCODA_OVERLAY_READONLY', '0').strip() == '1'


class PackageSelectionError(Exception):
    """The tool call could not be bound to a single data package."""


def _legacy_configured():
    """True when a single DB was set up outside the registry (tests, --db-path, SCODA_DB_PATH)."""
    from scoda_engine_core import scoda_package as _sp
    return _sp._canonical_db is not None or bool(os.environ.get('SCODA_DB_PATH'))


def _registry_packages():
    """Return {name: info} for every registered package (meta-packages included)."""
    return {p['name']: p for p in get_registry().list_packages()}


def _data_package_names():
    """Names of registered packages that have a data DB (not meta-packages)."""
    return [n for n, p in _registry_packages().items() if p.get('kind') != 'meta-package']


def _default_package_name():
    """Return the package used when a call names none.

    Returns a package name, or None for legacy single-DB mode. Raises
    PackageSelectionError when several data packages are loaded and none is
    the default.
    """
    active = get_active_package_name()
    if active:
        return active
    if _legacy_configured():
        return None
    names = _data_package_names()
    if len(names) == 1:
        return names[0]
    if not names:
        return None
    raise PackageSelectionError(
        f"Several packages are loaded; pass '{PACKAGE_ARG}'. "
        f"Available: {', '.join(sorted(names))}"
    )


def _resolve_package(package=None):
    """Return the package name a call targets (None = legacy single DB)."""
    if not package:
        return _default_package_name()
    packages = _registry_packages()
    if package not in packages:
        if package == get_active_package_name():
            return package
        names = sorted(n for n, p in packages.items() if p.get('kind') != 'meta-package')
        raise PackageSelectionError(
            f"Package not found: {package}. Available: {', '.join(names) or '(none)'}"
        )
    info = packages[package]
    if info.get('kind') == 'meta-package':
        members = ', '.join(info.get('member_packages') or []) or '(none)'
        raise PackageSelectionError(
            f"'{package}' is a meta-package and has no data of its own; "
            f"query one of its member packages: {members}"
        )
    return package


def _connect(package_name):
    """Open a connection for a resolved package (None = legacy single DB)."""
    if package_name is None:
        return get_db()
    return get_registry().get_db(package_name)


def _open_db(package=None):
    """Resolve ``package`` and open its DB. Returns (package_name, conn)."""
    name = _resolve_package(package)
    return name, _connect(name)


# ---------------------------------------------------------------------------
# Dynamic tool execution
# ---------------------------------------------------------------------------

def _execute_dynamic_tool(tool_def, arguments, conn=None):
    """Execute a dynamically defined MCP tool based on its query_type.

    Uses ``conn`` if given (it stays open), otherwise opens the default
    package DB and closes it afterwards.

    Returns a result dict suitable for JSON serialization.
    """
    query_type = tool_def.get('query_type')
    logger.debug("Dynamic tool: query_type=%s", query_type)
    own_conn = conn is None
    if own_conn:
        conn = get_db()

    try:
        if query_type == 'single':
            sql = tool_def['sql']
            _validate_sql(sql)

            # Build params from arguments + defaults
            params = dict(tool_def.get('default_params', {}))
            params.update(arguments)

            cursor = conn.cursor()
            cursor.execute(sql, params)
            columns = [desc[0] for desc in cursor.description]
            rows = cursor.fetchall()
            return {
                'columns': columns,
                'row_count': len(rows),
                'rows': [row_to_dict(row) for row in rows]
            }

        elif query_type == 'named_query':
            named_query = tool_def['named_query']
            # Map input arguments to query params
            param_mapping = tool_def.get('param_mapping', {})
            params = {}
            for query_param, input_key in param_mapping.items():
                if input_key in arguments:
                    params[query_param] = arguments[input_key]
            return _execute_named_query_internal(conn, named_query, params)

        elif query_type == 'composite':
            view_name = tool_def['view_name']
            param_mapping = tool_def.get('param_mapping', {})
            # Get the entity_id from the first mapped param
            entity_id = None
            for query_param, input_key in param_mapping.items():
                if input_key in arguments:
                    entity_id = arguments[input_key]
                    break
            if entity_id is None:
                return {"error": "Missing required entity ID parameter"}
            return _execute_composite_for_mcp(conn, view_name, entity_id)

        else:
            return {"error": f"Unknown query_type: {query_type}"}
    finally:
        if own_conn:
            conn.close()


# ---------------------------------------------------------------------------
# Built-in tool handler functions
# ---------------------------------------------------------------------------
#
# Each takes an optional ``package``; see "Package resolution" above.

def execute_named_query(query_name: str, params: dict = None, package: str = None) -> list[dict] | dict:
    """Execute a predefined named SQL query from the ui_queries table."""
    _, conn = _open_db(package)
    try:
        return _execute_named_query_internal(conn, query_name, params)
    finally:
        conn.close()


def get_metadata(package: str = None) -> dict:
    """Return the artifact_metadata key/value pairs."""
    _, conn = _open_db(package)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT key, value FROM artifact_metadata")
        return {row['key']: row['value'] for row in cursor.fetchall()}
    finally:
        conn.close()


def get_annotations(entity_type: str, entity_id: int, package: str = None) -> list[dict]:
    """Retrieve user annotations for a specific entity."""
    _, conn = _open_db(package)
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, entity_type, entity_id, entity_name, annotation_type, content, author, created_at
            FROM overlay.user_annotations
            WHERE entity_type = ? AND entity_id = ?
            ORDER BY created_at DESC, id DESC
        """, (entity_type, entity_id))
        return [row_to_dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


def add_annotation(entity_type: str, entity_id: int, entity_name: str, annotation_type: str,
                   content: str, author: str = None, package: str = None) -> dict:
    """Add a new user annotation to an entity. This writes to the package's overlay database."""
    if not entity_type:
        return {"error": "entity_type is required"}
    if not annotation_type:
        return {"error": "annotation_type is required"}

    _, conn = _open_db(package)
    try:
        cursor = conn.cursor()
        cursor.execute("""
            INSERT INTO overlay.user_annotations (entity_type, entity_id, entity_name, annotation_type, content, author)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (entity_type, entity_id, entity_name, annotation_type, content, author))
        conn.commit()
        annotation_id = cursor.lastrowid
        cursor.execute("""
            SELECT id, entity_type, entity_id, entity_name, annotation_type, content, author, created_at
            FROM overlay.user_annotations WHERE id = ?
        """, (annotation_id,))
        return row_to_dict(cursor.fetchone())
    finally:
        conn.close()


def delete_annotation(annotation_id: int, package: str = None) -> dict:
    """Delete a user annotation by its ID."""
    _, conn = _open_db(package)
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM overlay.user_annotations WHERE id = ?", (annotation_id,))
        if not cursor.fetchone():
            return {"error": f"Annotation with ID {annotation_id} not found."}
        cursor.execute("DELETE FROM overlay.user_annotations WHERE id = ?", (annotation_id,))
        conn.commit()
        return {"message": f"Annotation with ID {annotation_id} deleted."}
    finally:
        conn.close()


def get_provenance(package: str = None) -> list[dict]:
    """Get data provenance information."""
    _, conn = _open_db(package)
    try:
        cursor = conn.cursor()
        cursor.execute("""
            SELECT id, source_type, citation, description, year, url
            FROM provenance
            ORDER BY id
        """)
        return [row_to_dict(s) for s in cursor.fetchall()]
    finally:
        conn.close()


def list_available_queries(package: str = None) -> list[dict]:
    """Get list of available named queries."""
    _, conn = _open_db(package)
    try:
        # Packages differ: only name/sql are required columns of ui_queries.
        cols = {r[1] for r in conn.execute("PRAGMA main.table_info(ui_queries)")}
        wanted = [c for c in ('id', 'name', 'description', 'params_json', 'created_at')
                  if c in cols]
        rows = conn.execute(
            f"SELECT {', '.join(wanted)} FROM main.ui_queries ORDER BY name").fetchall()
        return [row_to_dict(q) for q in rows]
    finally:
        conn.close()


def search_taxa(name: str, package: str = None, rank: str = None, match: str = 'auto',
                valid_only: bool = False, limit: int = 20) -> dict:
    """Find taxa by name in one package, or in every searchable package when none is named."""
    from scoda_engine import taxon_search

    if package:
        targets = [_resolve_package(package)]
    elif _legacy_configured() and get_active_package_name() is None:
        targets = [None]
    else:
        targets = sorted(_data_package_names()) or [None]
    limit = max(1, min(int(limit or 20), taxon_search.MAX_LIMIT))

    found, searched, skipped = [], [], []
    for pkg in targets:
        conn = _connect(pkg)
        try:
            res = taxon_search.search(conn, name, rank=rank, match=match,
                                      valid_only=valid_only, limit=limit)
        except LookupError:
            if package or len(targets) == 1:
                raise
            skipped.append(pkg)
            continue
        finally:
            conn.close()
        searched.append(pkg)
        found.append((pkg, res))

    # 'auto' across packages: if any package matched exactly, prefix hits elsewhere are noise.
    if match == 'auto' and any(r['match'] == 'exact' and r['total'] for _, r in found):
        found = [(p, r) for p, r in found if r['match'] == 'exact']
    used = sorted({r['match'] for _, r in found if r['total']}) or [match]

    results, total = [], 0
    for pkg, res in found:
        total += res['total']
        results.extend({'package': pkg, **row} if pkg else row for row in res['results'])
    out = {'query': name, 'match': used[0] if len(used) == 1 else used,
           'searched': searched, 'total': total, 'results': results[:limit]}
    if skipped:
        out['not_searchable'] = skipped
    if total > len(out['results']):
        out['truncated'] = True
    return out


def list_packages() -> dict:
    """List the packages this server can query, and which one is the default."""
    try:
        default = _default_package_name()
        default_error = None
    except PackageSelectionError as e:
        default, default_error = None, str(e)

    catalog = _dynamic_catalog()
    tools_by_pkg = {}
    for tool_name, defs in catalog.items():
        for pkg_name in defs:
            tools_by_pkg.setdefault(pkg_name, []).append(tool_name)

    packages = []
    for name, info in _registry_packages().items():
        if _legacy_configured() and get_active_package_name() is None:
            break  # legacy single-DB mode: the registry entry is not what tools query
        entry = {
            'name': name,
            'title': info.get('title'),
            'version': info.get('version'),
            'kind': info.get('kind', 'package'),
            'description': info.get('description', ''),
            'record_count': info.get('record_count', 0),
            'is_default': name == default,
            'dynamic_tools': sorted(tools_by_pkg.get(name, [])),
        }
        if info.get('kind') == 'meta-package':
            entry['queryable'] = False
            entry['member_packages'] = info.get('member_packages', [])
        else:
            entry['queryable'] = True
        packages.append(entry)

    result = {'default_package': default, 'packages': packages,
              'overlay_readonly': _overlay_readonly()}
    if not packages:
        result['mode'] = 'single-db'
        result['dynamic_tools'] = sorted(tools_by_pkg.get(None, []))
    if default_error:
        result['note'] = default_error
    return result


# ---------------------------------------------------------------------------
# Built-in tools (always provided, regardless of mcp_tools.json)
# ---------------------------------------------------------------------------

_BUILTIN_TOOL_NAMES = {
    'execute_named_query', 'list_available_queries',
    'get_metadata', 'get_provenance',
    'get_annotations', 'add_annotation', 'delete_annotation',
    'list_packages', 'search_taxa',
}

_PACKAGE_PROPERTY = {
    "type": "string",
    "description": (
        "Optional: name of the package to query (see list_packages). "
        "Required only when several packages are loaded and none is the default."
    ),
}


def _with_package_arg(schema, names=None):
    """Return a copy of an input schema with an optional ``package`` property."""
    schema = json.loads(json.dumps(schema or {"type": "object"}))
    schema.setdefault("type", "object")
    props = schema.setdefault("properties", {})
    prop = dict(_PACKAGE_PROPERTY)
    if names:
        prop["enum"] = sorted(names)
    props[PACKAGE_ARG] = prop
    return schema


def _get_builtin_tools():
    """Return the built-in Tool definitions (generic, not domain-specific)."""
    try:
        names = _data_package_names() if not _legacy_configured() else None
    except Exception:  # registry problems must not break tool listing
        logger.exception("Could not list packages for tool schemas")
        names = None
    if names is not None and len(names) < 2:
        names = None  # no point in an enum with a single choice

    def schema(properties=None, required=None):
        return _with_package_arg(
            {"type": "object", "properties": properties or {}, "required": required or []},
            names,
        )

    tools = [
        Tool(
            name="list_packages",
            description=(
                "List the data packages this server can query, which one is used when a tool "
                "call names none, and each package's domain-specific tools."
            ),
            inputSchema={"type": "object", "properties": {}, "required": []}
        ),
        Tool(
            name="search_taxa",
            description=(
                "Find taxa (genus, family, ...) by name. Ignores case, accents and punctuation; "
                "ä/ö/ü match ae/oe/ue and a/o/u. Without 'package' it searches every package. "
                "Each hit has id, name, rank, author, year, is_valid, the names it is a junior "
                "synonym of (synonym_of) and its junior synonyms (synonyms), and the named query "
                "to call for details (detail)."
            ),
            inputSchema=_with_package_arg({
                "type": "object",
                "properties": {
                    "name": {"type": "string", "description": "Taxon name or its beginning."},
                    "rank": {"type": "string", "description": "Optional rank filter, e.g. Genus or Family."},
                    "match": {"type": "string", "enum": ["auto", "exact", "prefix", "contains"],
                              "default": "auto",
                              "description": "auto: exact matches, or prefix matches when there are none."},
                    "valid_only": {"type": "boolean", "default": False,
                                   "description": "Leave out names marked invalid (is_valid = 0)."},
                    "limit": {"type": "integer", "default": 20, "minimum": 1, "maximum": 200},
                },
                "required": ["name"],
            }, names),
        ),
        Tool(
            name="execute_named_query",
            description="Execute a predefined named SQL query from the ui_queries table.",
            inputSchema=schema({
                "query_name": {"type": "string", "description": "The name of the query to execute (see list_available_queries)."},
                "params": {"type": "object", "description": "A dictionary of parameters to pass to the query.", "additionalProperties": True, "default": {}}
            }, ["query_name"])
        ),
        Tool(
            name="list_available_queries",
            description="List all available named queries stored in the database.",
            inputSchema=schema()
        ),
        Tool(
            name="get_metadata",
            description="Get SCODA artifact metadata (name, version, license, etc.).",
            inputSchema=schema()
        ),
        Tool(
            name="get_provenance",
            description="Get provenance information about the data sources.",
            inputSchema=schema()
        ),
        Tool(
            name="get_annotations",
            description="Retrieve user annotations for a specific entity (genus, family, etc.).",
            inputSchema=schema({
                "entity_type": {"type": "string", "description": "The type of entity (e.g., 'genus', 'family', 'order')."},
                "entity_id": {"type": "integer", "description": "The ID of the entity."}
            }, ["entity_type", "entity_id"])
        ),
        Tool(
            name="add_annotation",
            description="Add a new user annotation to an entity. This writes to the package's local overlay database.",
            inputSchema=schema({
                "entity_type": {"type": "string", "description": "The type of entity (e.g., 'genus', 'family', 'order')."},
                "entity_id": {"type": "integer", "description": "The ID of the entity."},
                "entity_name": {"type": "string", "description": "The name of the entity for matching across releases."},
                "annotation_type": {"type": "string", "description": "The type of annotation (e.g., 'note', 'correction', 'alternative', 'link')."},
                "content": {"type": "string", "description": "The content of the annotation."},
                "author": {"type": "string", "description": "Optional: The author of the annotation."}
            }, ["entity_type", "entity_id", "entity_name", "annotation_type", "content"])
        ),
        Tool(
            name="delete_annotation",
            description="Delete a user annotation by its ID.",
            inputSchema=schema({
                "annotation_id": {"type": "integer", "description": "The ID of the annotation to delete."}
            }, ["annotation_id"])
        ),
    ]
    if _overlay_readonly():
        tools = [t for t in tools if t.name not in _WRITE_TOOLS]
    return tools


# ---------------------------------------------------------------------------
# Dynamic tools (loaded from mcp_tools.json in .scoda packages)
# ---------------------------------------------------------------------------

def _get_dynamic_tools():
    """Load MCP tools from the default package's mcp_tools.json (single-package view).

    Returns a list of Tool objects, or empty list if no mcp_tools.json.
    """
    mcp_tools_data = get_mcp_tools()
    if not mcp_tools_data:
        return []

    tools = []
    for tool_def in mcp_tools_data.get('tools', []):
        tools.append(Tool(
            name=tool_def['name'],
            description=tool_def.get('description', ''),
            inputSchema=tool_def.get('input_schema', {"type": "object", "properties": {}, "required": []})
        ))
    return tools


def _get_dynamic_tool_defs():
    """Return the raw tool definitions from the default package's mcp_tools.json."""
    mcp_tools_data = get_mcp_tools()
    if not mcp_tools_data:
        return {}
    return {t['name']: t for t in mcp_tools_data.get('tools', [])}


def _dynamic_catalog():
    """Collect dynamic tools from every queryable package.

    Returns {tool_name: {package_name: tool_def}}. In legacy single-DB mode the
    package key is None. Tools whose name clashes with a built-in are skipped.
    """
    catalog = {}

    def add(pkg_name, data):
        for tool_def in (data or {}).get('tools', []):
            name = tool_def.get('name')
            if not name:
                continue
            if name in _BUILTIN_TOOL_NAMES:
                logger.warning("Package %s: dynamic tool '%s' shadows a built-in; skipped",
                               pkg_name, name)
                continue
            catalog.setdefault(name, {})[pkg_name] = tool_def

    if _legacy_configured() and get_active_package_name() is None:
        add(None, get_mcp_tools())
        return catalog

    reg = get_registry()
    names = _data_package_names()
    active = get_active_package_name()
    if active and active not in names:
        names.append(active)
    for pkg_name in names:
        try:
            add(pkg_name, reg.get_mcp_tools(pkg_name))
        except Exception:
            logger.exception("Could not load mcp_tools.json of %s", pkg_name)
    if not names:
        add(None, get_mcp_tools())
    return catalog


def _dynamic_tool_list(catalog):
    """Build Tool objects from the catalog, adding ``package`` where it matters."""
    multi = len({p for defs in catalog.values() for p in defs}) > 1
    tools = []
    for name, defs in catalog.items():
        pkgs = [p for p in defs if p is not None]
        first = next(iter(defs.values()))
        schema = first.get('input_schema', {"type": "object", "properties": {}, "required": []})
        description = first.get('description', '')
        if multi and pkgs:
            schema = _with_package_arg(schema, pkgs if len(pkgs) > 1 else None)
            if len(pkgs) == 1:
                description = f"[{pkgs[0]}] {description}"
            else:
                description = (f"[{', '.join(sorted(pkgs))}] {description} "
                               f"(defined by several packages; pass '{PACKAGE_ARG}').")
        tools.append(Tool(name=name, description=description, inputSchema=schema))
    return tools


def _pick_dynamic_def(defs, package):
    """Choose which package's definition of a dynamic tool to run.

    Returns (package_name, tool_def). Raises PackageSelectionError.
    """
    if package:
        if package not in defs:
            raise PackageSelectionError(
                f"Package '{package}' does not define this tool. "
                f"Defined by: {', '.join(sorted(str(p) for p in defs))}"
            )
        return _resolve_package(package), defs[package]
    if len(defs) == 1:
        pkg_name, tool_def = next(iter(defs.items()))
        return pkg_name, tool_def
    try:
        default = _default_package_name()
    except PackageSelectionError:
        default = None
    if default in defs:
        return default, defs[default]
    raise PackageSelectionError(
        f"Several packages define this tool; pass '{PACKAGE_ARG}'. "
        f"Defined by: {', '.join(sorted(str(p) for p in defs))}"
    )


# ---------------------------------------------------------------------------
# MCP Server setup
# ---------------------------------------------------------------------------

app = Server("scoda-desktop")


def _text(result):
    return [TextContent(type="text", text=json.dumps(result, indent=2, default=str))]


@app.list_tools()
async def list_tools() -> list[Tool]:
    """Return available MCP tools: builtin + dynamic (from every loaded package)."""
    builtin = _get_builtin_tools()
    try:
        dynamic = _dynamic_tool_list(_dynamic_catalog())
    except Exception:
        logger.exception("Could not load dynamic tools")
        dynamic = []
    return builtin + dynamic


@app.call_tool()
async def call_tool(name: str, arguments: dict) -> list[TextContent]:
    """Handle tool calls — dispatch to builtin handler or dynamic executor."""
    arguments = dict(arguments or {})
    logger.info("MCP call_tool: %s(%s)", name, ", ".join(f"{k}={v!r}" for k, v in arguments.items()) if arguments else "")
    try:
        return _text(_dispatch(name, arguments))
    except PackageSelectionError as e:
        return _text({"error": str(e)})
    except (ValueError, LookupError) as e:  # bad arguments / package lacks the convention
        return _text({"error": str(e)})
    except Exception as e:
        logger.exception("MCP tool %s failed", name)
        return _text({"error": f"{type(e).__name__}: {e}"})


def _dispatch(name, arguments):
    package = arguments.pop(PACKAGE_ARG, None) if name in _BUILTIN_TOOL_NAMES else None

    if name in _WRITE_TOOLS and _overlay_readonly():
        return {"error": "The overlay is read-only on this server; annotations cannot be added or deleted."}

    # --- Built-in tools ---
    if name == "list_packages":
        return list_packages()
    if name == "search_taxa":
        return search_taxa(arguments.get("name"), package, arguments.get("rank"),
                           arguments.get("match") or 'auto', bool(arguments.get("valid_only")),
                           arguments.get("limit") or 20)
    if name == "execute_named_query":
        return execute_named_query(arguments.get("query_name"), arguments.get("params"), package)
    if name == "get_metadata":
        return get_metadata(package)
    if name == "get_provenance":
        return get_provenance(package)
    if name == "list_available_queries":
        return list_available_queries(package)
    if name == "get_annotations":
        return get_annotations(arguments.get("entity_type"), arguments.get("entity_id"), package)
    if name == "add_annotation":
        return add_annotation(
            arguments.get("entity_type"), arguments.get("entity_id"),
            arguments.get("entity_name"), arguments.get("annotation_type"),
            arguments.get("content"), arguments.get("author"), package,
        )
    if name == "delete_annotation":
        return delete_annotation(arguments.get("annotation_id"), package)

    # --- Dynamic tools (from mcp_tools.json) ---
    catalog = _dynamic_catalog()
    if name in catalog:
        defs = catalog[name]
        own_props = (next(iter(defs.values())).get('input_schema') or {}).get('properties', {})
        if PACKAGE_ARG not in own_props:
            package = arguments.pop(PACKAGE_ARG, None)
        pkg_name, tool_def = _pick_dynamic_def(defs, package)
        conn = _connect(pkg_name)
        try:
            return _execute_dynamic_tool(tool_def, arguments, conn)
        finally:
            conn.close()

    logger.warning("Unknown MCP tool requested: %s", name)
    return {"error": f"Tool '{name}' not implemented."}

async def run_stdio():
    """Run MCP server in stdio mode (for Claude Desktop spawning)."""
    async with stdio_server() as (read_stream, write_stream):
        await app.run(read_stream, write_stream, app.create_initialization_options())

class StreamableHTTPApp:
    """Stateless Streamable HTTP endpoint (ASGI app).

    Each request is self-contained: no session is kept between requests, so any
    worker of a multi-worker server (gunicorn) can answer it.

    A session manager is created per request so that this app needs no lifespan
    hook; mounted sub-applications do not get one from FastAPI.
    """

    async def __call__(self, scope, receive, send):
        from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
        manager = StreamableHTTPSessionManager(app, stateless=True, json_response=True)
        async with manager.run():
            await manager.handle_request(scope, receive, send)


def create_mcp_app() -> Starlette:
    """Create the MCP HTTP app for mounting (at /mcp) or standalone use.

    Endpoints, relative to the mount point:
      /          Streamable HTTP, stateless (works with several workers)
      /health    health check

    The SSE transport (/sse, /messages) was removed in 0.3.12: it kept its
    session in one worker's memory and failed behind several workers.
    """
    async def health_check(request):
        """Simple health check endpoint."""
        return Response(
            content=json.dumps({
                "status": "ok",
                "service": "scoda-desktop-mcp",
                "transports": ["streamable-http"],
                "overlay_readonly": _overlay_readonly(),
            }),
            media_type="application/json"
        )

    return Starlette(
        routes=[
            Route("/health", endpoint=health_check),
            Route("/", endpoint=StreamableHTTPApp(), methods=["GET", "POST", "DELETE"]),
        ]
    )


def run_http(host: str = "localhost", port: int = 8081):
    """Run the MCP server standalone over HTTP (Streamable HTTP at /)."""
    starlette_app = create_mcp_app()

    logger.info("MCP Server (HTTP) starting on http://%s:%d", host, port)
    logger.info("   Streamable HTTP: http://%s:%d/", host, port)
    logger.info("   Health check: http://%s:%d/health", host, port)

    uvicorn.run(starlette_app, host=host, port=port, log_level="info")


run_sse = run_http  # old name; the server no longer speaks SSE


def _load_scoda_paths(paths, default_package=None):
    """Register .scoda files and scan directories into the default registry.

    One file and no ``default_package``: that file becomes the active package
    (the old single-package behaviour). Otherwise ``default_package``, if given,
    becomes active, and calls that name no package must pick one when several
    are loaded.
    """
    from scoda_engine_core import set_active_package, register_scoda_path
    from scoda_engine_core import scoda_package as _sp

    if len(paths) == 1 and os.path.isfile(paths[0]) and not default_package:
        register_scoda_path(os.path.abspath(paths[0]))
        return

    if _sp._registry is None:
        _sp._registry = _sp.PackageRegistry()  # do not scan the default directory
    reg = _sp._registry
    dirs = [os.path.abspath(p) for p in paths if os.path.isdir(p)]
    files = [os.path.abspath(p) for p in paths if not os.path.isdir(p)]
    if len(dirs) > 1:
        raise SystemExit("--scoda-path: give at most one directory (and any number of files)")
    if dirs:
        reg.scan(dirs[0])  # scan() rebuilds the registry, so it goes first
    for f in files:
        reg.register_path(f)
    if default_package:
        set_active_package(default_package)


def main():
    """Main entry point - parse args and run in appropriate mode."""
    parser = argparse.ArgumentParser(description="SCODA Desktop MCP Server")
    parser.add_argument(
        "--mode",
        choices=["stdio", "http", "sse"],
        default="stdio",
        help="Server mode: stdio (for Claude Desktop) or http (Streamable HTTP server; 'sse' is an old alias for http)"
    )
    parser.add_argument(
        "--host",
        default="localhost",
        help="Host to bind the HTTP server to (http mode only)"
    )
    parser.add_argument(
        "--port",
        type=int,
        default=8081,
        help="Port for the HTTP server (http mode only)"
    )
    parser.add_argument(
        "--scoda-path",
        type=str,
        nargs="+",
        default=None,
        help=("One or more .scoda files or directories. A directory is scanned for "
              "*.scoda files. A single file becomes the default package.")
    )
    parser.add_argument(
        "--package",
        type=str,
        default=None,
        help="Default package for tool calls that name none (multi-package mode)"
    )

    args = parser.parse_args()

    if args.scoda_path:
        _load_scoda_paths(args.scoda_path, args.package)
    elif args.package:
        from scoda_engine_core import set_active_package
        set_active_package(args.package)

    if args.mode == "stdio":
        asyncio.run(run_stdio())
    else:
        # http (or the old 'sse' alias): Streamable HTTP via uvicorn
        run_http(args.host, args.port)

if __name__ == "__main__":
    main()

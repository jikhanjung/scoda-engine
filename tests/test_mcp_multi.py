"""
MCP server with several packages loaded (directory scan / several .scoda files).

Two .scoda packages, ``alpha`` and ``beta``, are built from the generic fixture DB
with different artifact metadata. ``alpha`` ships mcp_tools.json with
``test_search`` and ``alpha_only``; ``beta`` ships ``test_search`` too, so that
tool name is defined by both.
"""
import json
import os
import shutil
import sqlite3
import sys
from contextlib import asynccontextmanager

import pytest

from scoda_engine_core import ScodaPackage, scoda_package


def _make_package(tmp_path, generic_db_path, name, tools):
    work = tmp_path / f"build_{name}"
    work.mkdir()
    db = work / f"{name}.db"
    shutil.copy(generic_db_path, db)
    conn = sqlite3.connect(db)
    conn.execute("UPDATE artifact_metadata SET value = ? WHERE key = 'artifact_id'", (name,))
    conn.execute("UPDATE artifact_metadata SET value = ? WHERE key = 'name'", (f"{name.title()} Data",))
    conn.commit()
    conn.close()
    tools_path = work / "mcp_tools.json"
    tools_path.write_text(json.dumps({"format_version": "1.0", "tools": tools}))
    out = tmp_path / "pkgs" / f"{name}.scoda"
    out.parent.mkdir(exist_ok=True)
    ScodaPackage.create(str(db), str(out), metadata={"name": name},
                        mcp_tools_path=str(tools_path))
    return str(out)


SEARCH_TOOL = {
    "name": "test_search",
    "description": "Search items by name",
    "input_schema": {"type": "object", "properties": {"pattern": {"type": "string"}},
                     "required": ["pattern"]},
    "query_type": "single",
    "sql": "SELECT id, name FROM items WHERE name LIKE :pattern ORDER BY id LIMIT 3",
}
ALPHA_TOOL = {
    "name": "alpha_only",
    "description": "Metadata name of this package",
    "input_schema": {"type": "object", "properties": {}, "required": []},
    "query_type": "single",
    "sql": "SELECT value FROM artifact_metadata WHERE key = 'artifact_id'",
}
WHO_TOOL = {
    "name": "test_search",
    "description": "Which package am I",
    "input_schema": {"type": "object", "properties": {"pattern": {"type": "string"}}},
    "query_type": "single",
    "sql": "SELECT value AS who FROM artifact_metadata WHERE key = 'artifact_id' AND :pattern = :pattern",
}


@pytest.fixture
def two_packages(generic_db, tmp_path):
    db_path, _ = generic_db
    alpha = _make_package(tmp_path, db_path, "alpha", [SEARCH_TOOL, ALPHA_TOOL])
    beta = _make_package(tmp_path, db_path, "beta", [WHO_TOOL])
    return os.path.dirname(alpha), alpha, beta


@pytest.fixture
def multi_registry(two_packages, monkeypatch):
    """Load both packages the way serve_web does (directory scan, no active package)."""
    pkg_dir, _, _ = two_packages
    monkeypatch.delenv("SCODA_DB_PATH", raising=False)
    scoda_package._reset_paths()
    from scoda_engine.mcp_server import _load_scoda_paths
    _load_scoda_paths([pkg_dir])
    yield
    scoda_package._reset_paths()


def _call(name, args=None):
    from scoda_engine.mcp_server import call_tool
    import asyncio
    out = asyncio.run(call_tool(name, args or {}))
    return json.loads(out[0].text)


class TestMultiPackageDispatch:
    def test_list_packages(self, multi_registry):
        result = _call("list_packages")
        names = {p["name"] for p in result["packages"]}
        assert names == {"alpha", "beta"}
        assert result["default_package"] is None
        assert "pass 'package'" in result["note"]
        alpha = next(p for p in result["packages"] if p["name"] == "alpha")
        assert alpha["dynamic_tools"] == ["alpha_only", "test_search"]

    def test_builtin_without_package_is_an_error(self, multi_registry):
        result = _call("get_metadata")
        assert "error" in result
        assert "alpha" in result["error"] and "beta" in result["error"]

    def test_builtin_with_package(self, multi_registry):
        assert _call("get_metadata", {"package": "alpha"})["artifact_id"] == "alpha"
        assert _call("get_metadata", {"package": "beta"})["artifact_id"] == "beta"

    def test_unknown_package(self, multi_registry):
        result = _call("get_metadata", {"package": "nope"})
        assert "Package not found: nope" in result["error"]

    def test_named_query_per_package(self, multi_registry):
        result = _call("execute_named_query", {"query_name": "category_tree", "package": "beta"})
        assert result["row_count"] > 0

    def test_dynamic_tool_single_owner_needs_no_package(self, multi_registry):
        result = _call("alpha_only")
        assert result["rows"] == [{"value": "alpha"}]

    def test_dynamic_tool_shared_name_needs_package(self, multi_registry):
        assert "pass 'package'" in _call("test_search", {"pattern": "%"})["error"]
        beta = _call("test_search", {"pattern": "%", "package": "beta"})
        assert beta["rows"] == [{"who": "beta"}]
        alpha = _call("test_search", {"pattern": "%", "package": "alpha"})
        assert alpha["row_count"] == 3 and "name" in alpha["columns"]

    def test_dynamic_tool_wrong_package(self, multi_registry):
        result = _call("alpha_only", {"package": "beta"})
        assert "does not define this tool" in result["error"]

    def test_annotations_go_to_the_named_package(self, multi_registry):
        added = _call("add_annotation", {
            "entity_type": "item", "entity_id": 1, "entity_name": "x",
            "annotation_type": "note", "content": "hello", "package": "beta",
        })
        assert added["content"] == "hello"
        assert len(_call("get_annotations", {"entity_type": "item", "entity_id": 1, "package": "beta"})) == 1
        assert _call("get_annotations", {"entity_type": "item", "entity_id": 1, "package": "alpha"}) == []

    def test_tool_list_marks_packages(self, multi_registry):
        import asyncio
        from scoda_engine.mcp_server import list_tools
        tools = {t.name: t for t in asyncio.run(list_tools())}
        assert tools["get_metadata"].inputSchema["properties"]["package"]["enum"] == ["alpha", "beta"]
        assert tools["alpha_only"].description.startswith("[alpha]")
        assert tools["test_search"].inputSchema["properties"]["package"]["enum"] == ["alpha", "beta"]
        assert "package" not in tools["list_packages"].inputSchema["properties"]

    def test_default_package(self, two_packages, monkeypatch):
        pkg_dir, _, _ = two_packages
        monkeypatch.delenv("SCODA_DB_PATH", raising=False)
        scoda_package._reset_paths()
        from scoda_engine.mcp_server import _load_scoda_paths
        try:
            _load_scoda_paths([pkg_dir], default_package="beta")
            assert _call("get_metadata")["artifact_id"] == "beta"
            assert _call("test_search", {"pattern": "%"})["rows"] == [{"who": "beta"}]
            assert _call("get_metadata", {"package": "alpha"})["artifact_id"] == "alpha"
            assert _call("list_packages")["default_package"] == "beta"
        finally:
            scoda_package._reset_paths()

    def test_single_file_keeps_old_behaviour(self, two_packages, monkeypatch):
        _, alpha, _ = two_packages
        monkeypatch.delenv("SCODA_DB_PATH", raising=False)
        scoda_package._reset_paths()
        from scoda_engine.mcp_server import _load_scoda_paths
        try:
            _load_scoda_paths([alpha])
            assert _call("get_metadata")["artifact_id"] == "alpha"
            assert _call("alpha_only")["rows"] == [{"value": "alpha"}]
        finally:
            scoda_package._reset_paths()


# ---------------------------------------------------------------------------
# End to end over stdio
# ---------------------------------------------------------------------------

@asynccontextmanager
async def _stdio_session(*cli_args):
    from mcp.client.session import ClientSession
    from mcp.client.stdio import stdio_client, StdioServerParameters
    env = {k: v for k, v in os.environ.items() if k != "SCODA_DB_PATH"}
    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "scoda_engine.mcp_server", *cli_args],
        env=env,
    )
    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            yield session


@pytest.mark.asyncio
async def test_stdio_directory_of_packages(two_packages):
    pkg_dir, _, _ = two_packages
    async with _stdio_session("--scoda-path", pkg_dir) as session:
        names = {t.name for t in (await session.list_tools()).tools}
        assert {"list_packages", "get_metadata", "alpha_only", "test_search"} <= names

        res = await session.call_tool("get_metadata", {"package": "beta"})
        assert json.loads(res.content[0].text)["artifact_id"] == "beta"

        res = await session.call_tool("get_metadata", {})
        assert "error" in json.loads(res.content[0].text)


@pytest.mark.asyncio
async def test_stdio_several_files_with_default(two_packages):
    _, alpha, beta = two_packages
    async with _stdio_session("--scoda-path", alpha, beta, "--package", "alpha") as session:
        res = await session.call_tool("get_metadata", {})
        assert json.loads(res.content[0].text)["artifact_id"] == "alpha"
        res = await session.call_tool("list_packages", {})
        pkgs = json.loads(res.content[0].text)
        assert {p["name"] for p in pkgs["packages"]} == {"alpha", "beta"}


# ---------------------------------------------------------------------------
# Streamable HTTP endpoint mounted in the web app (/mcp)
# ---------------------------------------------------------------------------

_HTTP_HEADERS = {"Accept": "application/json, text/event-stream",
                 "Content-Type": "application/json"}


def _rpc(client, path, method, params=None, rid=1):
    body = {"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}
    resp = client.post(path, headers=_HTTP_HEADERS, json=body)
    assert resp.status_code == 200, resp.text
    return resp.json()


class TestStreamableHTTP:
    @pytest.mark.parametrize("path", ["/mcp", "/mcp/"])
    def test_stateless_requests(self, multi_registry, path):
        """Each request stands alone (no session), so any worker can serve it."""
        from fastapi.testclient import TestClient
        from scoda_engine.app import app
        with TestClient(app) as client:
            init = _rpc(client, path, "initialize", {
                "protocolVersion": "2025-03-26", "capabilities": {},
                "clientInfo": {"name": "pytest", "version": "0"},
            })
            assert init["result"]["serverInfo"]["name"] == "scoda-desktop"

            tools = _rpc(client, path, "tools/list", rid=2)["result"]["tools"]
            assert "list_packages" in {t["name"] for t in tools}

            res = _rpc(client, path, "tools/call",
                       {"name": "get_metadata", "arguments": {"package": "beta"}}, rid=3)
            assert json.loads(res["result"]["content"][0]["text"])["artifact_id"] == "beta"

    def test_health_lists_transports(self, multi_registry):
        from fastapi.testclient import TestClient
        from scoda_engine.app import app
        with TestClient(app) as client:
            body = client.get("/mcp/health").json()
        assert body["transports"] == ["streamable-http"]


# ---------------------------------------------------------------------------
# params_json is a declaration (names / name->type), never values
# ---------------------------------------------------------------------------

class TestParamsJsonDeclaration:
    @pytest.fixture
    def conn(self):
        c = sqlite3.connect(":memory:")
        c.row_factory = sqlite3.Row
        c.execute("CREATE TABLE ui_queries (name TEXT, sql TEXT, params_json TEXT)")
        c.execute("CREATE TABLE t (id INTEGER, label TEXT)")
        c.executemany("INSERT INTO t VALUES (?, ?)", [(1, "a"), (2, "b")])
        c.executemany("INSERT INTO ui_queries VALUES (?, ?, ?)", [
            ("by_id_list", "SELECT label FROM t WHERE id = :id", '["id"]'),
            ("by_id_map", "SELECT label FROM t WHERE id = :id", '{"id": "integer"}'),
            ("optional", "SELECT label FROM t WHERE id = COALESCE(:id, 2)", '{"id": "integer"}'),
            ("bad_json", "SELECT label FROM t WHERE id = :id", 'not json'),
        ])
        yield c
        c.close()

    def test_list_queries_minimal_schema(self, conn, tmp_path, monkeypatch):
        """ui_queries with only name/sql/params_json (10 hub packages): no 'no such column: id'."""
        from scoda_engine import mcp_server
        from scoda_engine.app import _fetch_queries
        qs = _fetch_queries(conn)
        assert [q["name"] for q in qs] == ["bad_json", "by_id_list", "by_id_map", "optional"]
        assert qs[0]["id"] is None and qs[0]["created_at"] is None
        assert _fetch_queries(sqlite3.connect(":memory:")) == []  # no ui_queries table
        db = tmp_path / "q.db"
        conn.commit()
        conn.execute(f"VACUUM INTO '{db}'")
        def _open(package=None):
            c = sqlite3.connect(db)
            c.row_factory = sqlite3.Row
            return None, c
        monkeypatch.setattr(mcp_server, "_open_db", _open)
        rows = mcp_server.list_available_queries()
        assert [r["name"] for r in rows][:2] == ["bad_json", "by_id_list"]
        assert set(rows[0]) == {"name", "params_json"}

    def test_list_form(self, conn):
        from scoda_engine.mcp_server import _execute_named_query_internal
        r = _execute_named_query_internal(conn, "by_id_list", {"id": 1})
        assert r["rows"] == [{"label": "a"}]

    def test_map_form(self, conn):
        from scoda_engine.mcp_server import _execute_named_query_internal
        r = _execute_named_query_internal(conn, "by_id_map", {"id": 2})
        assert r["rows"] == [{"label": "b"}]

    def test_omitted_param_is_null_not_type_name(self, conn):
        from scoda_engine.mcp_server import _execute_named_query_internal
        r = _execute_named_query_internal(conn, "optional", {})
        assert r["rows"] == [{"label": "b"}]  # COALESCE(NULL, 2), not "integer"

    def test_invalid_params_json_is_ignored(self, conn):
        from scoda_engine.mcp_server import _execute_named_query_internal
        r = _execute_named_query_internal(conn, "bad_json", {"id": 1})
        assert r["rows"] == [{"label": "a"}]


# ---------------------------------------------------------------------------
# Read-only overlay (SCODA_OVERLAY_READONLY=1; serve_web default)
# ---------------------------------------------------------------------------

class TestOverlayReadonly:
    def test_mcp_hides_and_refuses_write_tools(self, multi_registry, monkeypatch):
        import asyncio
        from scoda_engine.mcp_server import list_tools
        monkeypatch.setenv("SCODA_OVERLAY_READONLY", "1")
        names = {t.name for t in asyncio.run(list_tools())}
        assert "add_annotation" not in names and "delete_annotation" not in names
        assert "get_annotations" in names
        res = _call("add_annotation", {
            "entity_type": "item", "entity_id": 1, "entity_name": "x",
            "annotation_type": "note", "content": "hi", "package": "alpha"})
        assert "read-only" in res["error"]
        assert "read-only" in _call("delete_annotation", {"annotation_id": 1, "package": "alpha"})["error"]
        assert _call("get_annotations", {"entity_type": "item", "entity_id": 1, "package": "alpha"}) == []
        assert _call("list_packages")["overlay_readonly"] is True

    def test_mcp_writes_allowed_by_default(self, multi_registry, monkeypatch):
        import asyncio
        from scoda_engine.mcp_server import list_tools
        monkeypatch.delenv("SCODA_OVERLAY_READONLY", raising=False)
        assert "add_annotation" in {t.name for t in asyncio.run(list_tools())}

    def test_web_api_refuses_overlay_writes(self, generic_client, monkeypatch):
        monkeypatch.setenv("SCODA_OVERLAY_READONLY", "1")
        body = {"entity_type": "item", "entity_id": 1, "entity_name": "x",
                "annotation_type": "note", "content": "hi"}
        assert generic_client.post("/api/test/annotations", json=body).status_code == 403
        assert generic_client.delete("/api/test/annotations/1").status_code == 403
        assert generic_client.put("/api/test/preferences/p", json={"value": 1}).status_code == 403
        assert generic_client.get("/api/test/annotations/item/1").status_code == 200
        assert generic_client.get("/api/test/manifest").json()["overlay_readonly"] is True

    def test_web_api_writes_allowed_by_default(self, generic_client, monkeypatch):
        monkeypatch.delenv("SCODA_OVERLAY_READONLY", raising=False)
        body = {"entity_type": "item", "entity_id": 1, "entity_name": "x",
                "annotation_type": "note", "content": "hi"}
        assert generic_client.post("/api/test/annotations", json=body).status_code == 201
        assert generic_client.get("/api/test/manifest").json()["overlay_readonly"] is False

    def test_serve_web_defaults_to_readonly(self, monkeypatch):
        import os
        from scoda_engine import serve_web
        # create_app() writes os.environ directly: give it a private copy.
        env = {k: v for k, v in os.environ.items()
               if k not in ("SCODA_OVERLAY_READONLY", "SCODA_PATH")}
        env["SCODA_HUB_SYNC_INTERVAL"] = "0"
        monkeypatch.setattr(os, "environ", env)
        serve_web.create_app()
        assert env["SCODA_OVERLAY_READONLY"] == "1"

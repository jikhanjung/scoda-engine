"""Taxon name search (scoda_engine.taxon_search, MCP search_taxa, /api/{pkg}/taxa/search)."""
import json
import os
import shutil
import sqlite3

import pytest

from scoda_engine_core import ScodaPackage, scoda_package
from scoda_engine import taxon_search as ts

TAXA = {
    "fish": [
        (1, "Paradoxides", "Genus", "BRONGNIART", "1822", 1),
        (2, "Entomolithus", "Genus", "LINNAEUS", "1759", 0),
        (3, "Paradoxididae", "Family", "HAWLE & CORDA", "1847", 1),
        (4, "Šnajdria", "Genus", "PŘIBYL", "1946", 1),
        (5, "Müllerella", "Genus", None, None, 1),
        (6, "Tetratоmia", "Genus", "SCHMIDT", "1941", 1),   # Cyrillic о
        (7, "Paradoxus", "Genus", None, None, 1),
    ],
    "shell": [
        (1, "Lingula", "Genus", "BRUGUIÈRE", "1797", 1),
        (2, "Pharetra", "Genus", "BOLTON", "1798", 0),
        (3, "Paradoxides", "Genus", "SOMEONE", "1900", 1),  # homonym in another package
    ],
}
SYNONYMS = {"fish": [(2, 1, "suppressed")], "shell": [(2, 1, "j.s.s."), (2, 1, "j.s.s.")]}


def _taxon_db(path, name):
    c = sqlite3.connect(path)
    c.executescript("""
        CREATE TABLE taxon (id INTEGER PRIMARY KEY, name TEXT, rank TEXT, author TEXT,
                            year TEXT, is_valid INTEGER);
        CREATE TABLE assertion (id INTEGER PRIMARY KEY, subject_taxon_id INTEGER,
                                predicate TEXT, object_taxon_id INTEGER, synonym_type TEXT);
    """)
    c.executemany("INSERT INTO taxon VALUES (?,?,?,?,?,?)", TAXA[name])
    c.executemany("INSERT INTO assertion (subject_taxon_id, predicate, object_taxon_id, synonym_type)"
                  " VALUES (?, 'SYNONYM_OF', ?, ?)", SYNONYMS[name])
    c.execute("INSERT INTO ui_queries (name, description, sql, params_json, created_at) VALUES "
              "('taxon_detail', 'one taxon', 'SELECT * FROM taxon WHERE id = :taxon_id', "
              "'{\"taxon_id\": \"integer\"}', '2026-01-01')")
    c.execute("UPDATE artifact_metadata SET value = ? WHERE key = 'artifact_id'", (name,))
    c.commit()
    c.close()


@pytest.fixture
def taxon_packages(generic_db, tmp_path, monkeypatch):
    """Three packages: fish and shell follow the taxon convention, plain does not."""
    db_path, _ = generic_db
    out_dir = tmp_path / "pkgs"
    out_dir.mkdir()
    for name in ("fish", "shell", "plain"):
        db = tmp_path / f"{name}.db"
        shutil.copy(db_path, db)
        if name != "plain":
            _taxon_db(db, name)
        ScodaPackage.create(str(db), str(out_dir / f"{name}.scoda"), metadata={"name": name})
    monkeypatch.delenv("SCODA_DB_PATH", raising=False)
    scoda_package._reset_paths()
    from scoda_engine.mcp_server import _load_scoda_paths
    _load_scoda_paths([str(out_dir)])
    yield
    scoda_package._reset_paths()


def _call(name, args=None):
    import asyncio
    from scoda_engine.mcp_server import call_tool
    return json.loads(asyncio.run(call_tool(name, args or {}))[0].text)


# ---------------------------------------------------------------------------
# Folding
# ---------------------------------------------------------------------------

class TestFold:
    @pytest.mark.parametrize("a,b", [
        ("Šnajdria", "snajdria"), ("KLOUČEKIA", "kloucekia"), ("Müller", "Mueller"),
        ("Müller", "Muller"), ("Tetratоmia", "Tetratomia"), ("Hebetoechiинае", "Hebetoechiinae"),
        ("Straße", "strasse"), ("Ægir", "aegir"), ("Pfluckeria", "Pflückeria"),
        ("Aulacopleura (Paraaulacopleura)", "aulacopleura paraaulacopleura"),
        ("Agnostus  pisiformis", "agnostus-pisiformis"),
    ])
    def test_same(self, a, b):
        assert ts.fold_keys(a) & ts.fold_keys(b)

    @pytest.mark.parametrize("a,b", [("Paradoxides", "Paradoxus"), ("Lingula", "Lingulella")])
    def test_different(self, a, b):
        assert not ts.fold_keys(a) & ts.fold_keys(b)

    def test_empty(self):
        assert ts.fold_keys("") == frozenset() and ts.fold_keys(" .,") == frozenset()


# ---------------------------------------------------------------------------
# search() on one DB
# ---------------------------------------------------------------------------

class TestSearchOneDb:
    @pytest.fixture
    def conn(self, tmp_path, generic_db):
        db = tmp_path / "f.db"
        shutil.copy(generic_db[0], db)
        _taxon_db(db, "fish")
        c = sqlite3.connect(db)
        yield c
        c.close()

    def test_exact_with_folding_and_synonyms(self, conn):
        r = ts.search(conn, "SNAJDRIA")
        assert r["match"] == "exact" and [x["name"] for x in r["results"]] == ["Šnajdria"]
        p = ts.search(conn, "paradoxides")["results"][0]
        assert p["id"] == 1 and p["is_valid"] == 1 and p["author"] == "BRONGNIART"
        assert p["synonyms"] == [{"id": 2, "name": "Entomolithus", "synonym_type": "suppressed"}]
        assert p["synonym_of"] == []
        assert p["detail"] == {"query": "taxon_detail", "params": {"taxon_id": 1}}
        e = ts.search(conn, "Entomolithus")["results"][0]
        assert e["synonym_of"] == [{"id": 1, "name": "Paradoxides", "synonym_type": "suppressed"}]

    def test_auto_falls_back_to_prefix(self, conn):
        r = ts.search(conn, "paradox")
        assert r["match"] == "prefix"
        assert [x["name"] for x in r["results"]] == ["Paradoxus", "Paradoxides", "Paradoxididae"]

    def test_auto_prefers_exact(self, conn):
        assert [x["name"] for x in ts.search(conn, "Paradoxus")["results"]] == ["Paradoxus"]

    def test_contains_rank_valid_limit(self, conn):
        assert {x["name"] for x in ts.search(conn, "doxid", match="contains")["results"]} == \
            {"Paradoxides", "Paradoxididae"}
        assert [x["name"] for x in ts.search(conn, "paradox", rank="family")["results"]] == ["Paradoxididae"]
        r = ts.search(conn, "paradox", match="prefix", limit=1)
        assert r["total"] == 3 and len(r["results"]) == 1
        assert ts.search(conn, "Entomolithus", valid_only=True)["results"] == []

    def test_rank_filter_falls_back_when_exact_hit_filtered(self, conn):
        r = ts.search(conn, "Paradoxus", rank="Family")
        assert r["results"] == [] or all(x["rank"] == "Family" for x in r["results"])

    def test_cyrillic_lookalike_and_umlaut(self, conn):
        assert ts.search(conn, "tetratomia")["results"][0]["id"] == 6
        assert ts.search(conn, "Muellerella")["results"][0]["id"] == 5
        assert ts.search(conn, "Mullerella")["results"][0]["id"] == 5

    def test_bad_input(self, conn):
        with pytest.raises(ValueError):
            ts.search(conn, "  ")
        with pytest.raises(ValueError):
            ts.search(conn, "x", match="fuzzy")

    def test_not_searchable(self, generic_db):
        c = sqlite3.connect(generic_db[0])
        with pytest.raises(LookupError):
            ts.search(c, "x")
        c.close()

    def test_index_refreshes_when_db_changes(self, conn):
        assert ts.search(conn, "Newgenus")["results"] == []
        conn.execute("INSERT INTO taxon (id, name, rank) VALUES (99, 'Newgenus', 'Genus')")
        conn.commit()
        assert ts.search(conn, "Newgenus")["results"][0]["id"] == 99


# ---------------------------------------------------------------------------
# MCP tool and web API
# ---------------------------------------------------------------------------

class TestSearchTaxaTool:
    def test_listed(self, taxon_packages):
        import asyncio
        from scoda_engine.mcp_server import list_tools
        tool = next(t for t in asyncio.run(list_tools()) if t.name == "search_taxa")
        assert tool.inputSchema["required"] == ["name"]
        assert set(tool.inputSchema["properties"]["package"]["enum"]) == {"fish", "shell", "plain"}

    def test_all_packages(self, taxon_packages):
        r = _call("search_taxa", {"name": "Paradoxides"})
        assert r["searched"] == ["fish", "shell"] and r["not_searchable"] == ["plain"]
        assert {(x["package"], x["author"]) for x in r["results"]} == {
            ("fish", "BRONGNIART"), ("shell", "SOMEONE")}

    def test_exact_in_one_package_hides_prefix_elsewhere(self, taxon_packages):
        r = _call("search_taxa", {"name": "Lingula"})
        assert [(x["package"], x["name"]) for x in r["results"]] == [("shell", "Lingula")]
        assert r["match"] == "exact"

    def test_one_package_and_synonymy(self, taxon_packages):
        r = _call("search_taxa", {"name": "pharetra", "package": "shell"})
        assert r["searched"] == ["shell"]
        hit = r["results"][0]
        assert hit["is_valid"] == 0
        # the same pair asserted twice is listed once
        assert hit["synonym_of"] == [{"id": 1, "name": "Lingula", "synonym_type": "j.s.s."}]

    def test_errors(self, taxon_packages):
        assert "taxon" in _call("search_taxa", {"name": "x", "package": "plain"})["error"]
        assert "not found" in _call("search_taxa", {"name": "x", "package": "nope"})["error"]
        assert "letter" in _call("search_taxa", {"name": "..."})["error"]

    def test_web_api(self, taxon_packages):
        from fastapi.testclient import TestClient
        from scoda_engine.app import app
        client = TestClient(app)
        r = client.get("/api/fish/taxa/search", params={"q": "snajdria"})
        assert r.status_code == 200 and r.json()["results"][0]["name"] == "Šnajdria"
        assert client.get("/api/fish/taxa/search", params={"q": "paradox", "rank": "Family"}
                          ).json()["results"][0]["name"] == "Paradoxididae"
        assert client.get("/api/plain/taxa/search", params={"q": "x"}).status_code == 404
        assert client.get("/api/fish/taxa/search", params={"q": "x", "match": "bad"}).status_code == 400
        assert client.get("/api/nope/taxa/search", params={"q": "x"}).status_code == 404

# CLAUDE.md — SCODA Engine

## Shared guides (`.guides`)
Web deployment, data-safety and operations conventions: `.guides/web/README.md`; desktop app conventions (file locations, installer identity, CI, packaging): `.guides/desktop/README.md`; branding: `.guides/branding.md`. `.guides` is a local relative symlink to `../devdocs/guides` (gitignored).
If it is missing or broken, the sibling devdocs checkout is absent — devdocs is private and this repo is public, so **never commit the guides here.**

## Session Start

At the beginning of each session, read `HANDOFF.md` first to understand the current
project status, in-progress work, and next steps. Key architecture and dev setup are also
documented there.

## Quick Start

This is the **SCODA Engine** runtime — a generic viewer/server for `.scoda` data packages.
It was extracted from the Trilobase project. There is **no domain-specific code** here.

## Project Overview

SCODA Engine provides:
- FastAPI web server with manifest-driven generic viewer
- MCP server for LLM integration (stdio + Streamable HTTP)
- Tkinter GUI control panel
- `.scoda` ZIP package format support
- PyInstaller standalone build

## Repository Structure

```
scoda-engine/
├── pyproject.toml              # Desktop package metadata + dependencies
├── README.md
├── CLAUDE.md
├── HANDOFF.md                  # Project handoff document
├── DEPLOY.md                   # Production (dolfinid) layout + ops change log
├── pytest.ini                  # pytest config (testpaths=tests)
├── ScodaDesktop.spec           # PyInstaller build spec
├── launcher_gui.py             # GUI entry point
├── launcher_mcp.py             # MCP entry point
├── core/                       # scoda-engine-core (independent PyPI package)
│   ├── pyproject.toml          # Zero dependencies, pure stdlib
│   └── scoda_engine_core/
│       ├── __init__.py         # Public API re-exports
│       ├── scoda_package.py    # Core: .scoda ZIP, DB access, PackageRegistry
│       ├── hub_client.py       # Hub: fetch index, compare, download, SSL fallback
│       └── validate_manifest.py # Manifest validator/linter (pure functions)
├── scoda_engine/               # Desktop/server package
│   ├── __init__.py
│   ├── scoda_package.py        # Backward-compat shim → scoda_engine_core
│   ├── app.py                  # FastAPI web server (multi-package APIRouter + CRUD)
│   ├── entity_schema.py        # FieldDef/EntitySchema parser + validation
│   ├── crud_engine.py          # Generic CRUD engine (FK, constraints, hooks)
│   ├── mcp_server.py           # MCP server (stdio/Streamable HTTP)
│   ├── taxon_search.py         # Taxon name search (folding, convention: docs/TAXON_SEARCH.md)
│   ├── gui.py                  # Tkinter GUI
│   ├── serve.py                # uvicorn launcher
│   ├── serve_web.py            # Production web launcher (gunicorn/Docker)
│   ├── templates/index.html    # Generic viewer template (API_BASE injection)
│   ├── templates/landing.html  # Multi-package landing page (D3 force)
│   └── static/
│       ├── css/style.css       # Viewer styles (responsive, timeline)
│       ├── js/app.js           # Viewer main logic (timeline, morph, video export, bar chart)
│       ├── js/tree_chart.js    # D3 tree chart (radial/rect/SBS/diff/timeline/bar chart)
│       └── vendor/             # Offline vendor libs (D3, Bootstrap, icons)
├── deploy/                     # Docker deployment (docker-compose.yml)
├── design/                     # Design & concept documents (originals)
├── scripts/
│   ├── build.py                # PyInstaller EXE builder
│   ├── validate_manifest.py    # Manifest validator CLI (thin wrapper → core)
│   ├── init_overlay_db.py      # Overlay DB initializer
│   ├── release.py              # Release packager
│   ├── bump_version.py         # Version bump utility (+ docker-compose auto-update)
│   └── generate_hub_index.py   # Hub index generator
├── examples/genus-explorer/    # Example SPA
├── tests/
│   ├── conftest.py             # Shared fixtures
│   ├── test_runtime.py         # Runtime tests
│   ├── test_mcp.py             # MCP integration tests
│   ├── test_mcp_basic.py       # MCP basic test
│   ├── test_hub_client.py      # Hub client tests
│   └── test_crud.py            # CRUD framework tests
└── docs/                       # Guides & operational docs (+ symlinks to design/)
```

## Key Architecture

- **Zero domain code**: All domain logic comes from `.scoda` packages
- **Monorepo with core separation**: `scoda_engine_core` (pure stdlib) + `scoda_engine` (desktop/server)
- **Multi-package serving** (P29): All per-package endpoints under `/api/{package}/...`, global endpoints at app level
- **Manifest-driven UI**: Views, detail modals, and actions defined in DB `ui_manifest`
- **Named queries**: SQL in `ui_queries` table, executed via `/api/{package}/queries/<name>/execute`
- **Composite detail**: `/api/{package}/composite/<view>?id=N` assembles multi-query responses
- **MCP tools**: Built-in (9, incl. `list_packages`, `search_taxa`) + dynamic from `mcp_tools.json` of every loaded package; tools take optional `package`
- **3-DB architecture**: canonical (main) + overlay (user annotations) + dependency (ATTACH)
- **Meta-package**: `kind: "meta-package"` — `meta_tree.json` + `package_bindings.json`으로 하위 패키지 집약, D3 radial tree 시각화

## Testing

```bash
pip install -e ./core
pip install -e ".[dev]"
pytest tests/
```

Test fixtures use trilobase-style sample data but test **SCODA mechanisms** (manifest rendering, query execution, CORS, composite detail, etc.), not domain logic.

## Conventions

- Core library imports: `from scoda_engine_core import ScodaPackage, get_db`
- Desktop/server internal imports: `from scoda_engine_core import ...` (not relative)
- External/test imports use absolute (`from scoda_engine.app import app`)
- Backward-compat shim: `scoda_engine.scoda_package` still works via `sys.modules` redirect
- Subprocess calls use `-m` flag (`python -m scoda_engine.mcp_server`)

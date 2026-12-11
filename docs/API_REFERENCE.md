# SCODA Desktop REST API Reference

**Version:** 2.0.0
**Base URL:** `http://localhost:8080`

---

## Table of Contents

- [Overview](#overview)
- [Core API](#core-api)
- [Query API](#query-api)
- [Composite Detail API](#composite-detail-api)
- [Metadata API](#metadata-api)
- [Annotations API](#annotations-api)
- [Error Codes](#error-codes)
- [Example Code](#example-code)

---

## Overview

The SCODA Desktop REST API provides programmatic access to data contained in `.scoda` packages. All responses are in JSON format, and HTTP status codes indicate success or failure.

### Core Principles

- **Domain-Agnostic**: All endpoints are generic; data structure is defined by the `.scoda` package's manifest and named queries
- **Read-Only (Canonical DB)**: Package data is read-only
- **Read/Write (Overlay DB)**: Only user annotations are writable
- **CORS**: All origins allowed (external SPA support)

### Endpoint Summary

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/api/manifest` | GET | UI Manifest (view definitions) |
| `/api/provenance` | GET | Data provenance |
| `/api/display-intent` | GET | Display Intent hints |
| `/api/queries` | GET | Named Query list |
| `/api/{package}/taxa/search?q=` | GET | Taxon name search ([convention](TAXON_SEARCH.md)) |
| `/api/queries/<name>/execute` | GET | Execute Named Query |
| `/api/detail/<query_name>` | GET | Single record lookup (first row) |
| `/api/composite/<view_name>` | GET | Composite Detail lookup |
| `/api/annotations/<type>/<id>` | GET | Retrieve annotations |
| `/api/annotations` | POST | Create annotation |
| `/api/annotations/<id>` | DELETE | Delete annotation |

---

## Core API

### GET /api/manifest

Retrieves the UI Manifest (declarative view definitions). Used by the frontend to compose the interface.

**Parameters:** None

**Response:**
```json
{
  "name": "default",
  "description": "Default UI manifest",
  "manifest": {
    "default_view": "taxonomy_tree",
    "views": [
      {
        "id": "taxonomy_tree",
        "type": "tree",
        "title": "Taxonomy Tree",
        "query": "taxonomy_tree",
        "tree_options": { ... }
      },
      {
        "id": "genera_table",
        "type": "table",
        "title": "All Genera",
        "query": "genera_list",
        "columns": [ ... ],
        "on_row_click": { "detail_view": "genus_detail", "id_column": "id" }
      },
      {
        "id": "genus_detail",
        "type": "detail",
        "title_template": "{name}",
        "source_query": "genus_detail_main",
        "source_param": "id",
        "sections": [ ... ],
        "sub_queries": { ... }
      }
    ]
  },
  "created_at": "2026-02-05 10:00:00"
}
```

**View Types:**
- `tree`: Hierarchical tree view (includes tree_options)
- `table`: Table view (includes columns, on_row_click)
- `chart`: Chart view (includes chart_options)
- `detail`: Detail view (includes sections, source_query, sub_queries)

---

### GET /api/provenance

Retrieves data provenance information.

**Parameters:** None

**Response:**
```json
[
  {
    "id": 1,
    "source_type": "primary",
    "citation": "Jell, P.A. & Adrain, J.M. 2002",
    "description": "Available Generic Names for Trilobites",
    "year": 2002,
    "url": null
  }
]
```

---

### GET /api/display-intent

Retrieves SCODA Display Intent hints.

**Parameters:** None

**Response:**
```json
[
  {
    "id": 1,
    "entity": "genera",
    "default_view": "tree",
    "description": "Hierarchical taxonomy browser",
    "source_query": "taxonomy_tree",
    "priority": 1
  }
]
```

---

## Query API

### GET /api/queries

Retrieves the list of available Named Queries.

**Parameters:** None

**Response:**
```json
[
  {
    "id": 1,
    "name": "taxonomy_tree",
    "description": "Get full taxonomy tree from Class to Family",
    "params": "{}",
    "created_at": "2026-02-05 10:00:00"
  },
  {
    "id": 2,
    "name": "family_genera",
    "description": "Get all genera in a family",
    "params": "{\"family_id\": null}",
    "created_at": "2026-02-05 10:00:00"
  }
]
```

---

### GET /api/queries/:name/execute

Executes a Named Query.

**Parameters:**
- `name` (path, required): Query name
- Query-specific parameters (query string)

**Example:**
```
GET /api/queries/family_genera/execute?family_id=42
```

**Response:**
```json
{
  "query": "family_genera",
  "columns": ["id", "name", "author", "year"],
  "row_count": 89,
  "rows": [
    {"id": 100, "name": "Paradoxides", "author": "BRONGNIART", "year": 1822}
  ]
}
```

**Error:**
- `404`: Query not found
- `400`: SQL execution error

---

### GET /api/detail/:query_name

Executes a Named Query and returns the **first row** as flat JSON. Suitable for single record lookups.

**Parameters:**
- `query_name` (path, required): Query name
- Query-specific parameters (query string)

**Example:**
```
GET /api/detail/genus_detail_main?id=100
```

**Response:**
```json
{
  "id": 100,
  "name": "Paradoxides",
  "author": "BRONGNIART",
  "year": 1822,
  "rank": "Genus",
  "is_valid": 1
}
```

**Error:**
- `404`: Query not found or no results

---

## Composite Detail API

### GET /api/composite/:view_name

Executes a **composite query** based on a detail view defined in the Manifest. Merges the main query (source_query) with sub-queries (sub_queries) and returns the combined result.

**Parameters:**
- `view_name` (path, required): ID of the Manifest detail view
- `id` (query, required): Entity ID

**Example:**
```
GET /api/composite/genus_detail?id=100
```

**Response:**
```json
{
  "id": 100,
  "name": "Paradoxides",
  "author": "BRONGNIART",
  "year": 1822,
  "rank": "Genus",
  "is_valid": 1,
  "family_name": "Paradoxididae",
  "raw_entry": "Paradoxides BRONGNIART, 1822...",
  "synonyms": [
    {"junior_name": "Paradoxus", "synonym_type": "j.o.s.", "fide": "WHITTINGTON, 1997"}
  ],
  "formations": [
    {"name": "Jince Formation", "country": "Czech Republic"}
  ],
  "locations": [
    {"country": "Czech Republic", "region": "Bohemia"}
  ],
  "hierarchy": [
    {"id": 1, "name": "Trilobita", "rank": "Class"}
  ]
}
```

**How It Works:**
1. Finds the detail view matching `view_name` in the Manifest
2. Executes `source_query` with the `id` parameter (main data)
3. Executes `sub_queries` sequentially and merges results into the main data
4. Sub-query parameters are sourced from the URL (`"id"`) or from fields in the main result (`"result.field_name"`)

**Error:**
- `400`: Missing `id` parameter
- `404`: View not found, view is not a detail type, source_query missing, or entity not found

---

## Metadata API

Metadata is included in the `/api/manifest` response. There is no separate `/api/metadata` endpoint.

The top-level fields in the Manifest response (`name`, `description`, `created_at`) serve as package metadata. Detailed metadata can be retrieved via the MCP `get_metadata` tool.

---

## Annotations API

### GET /api/annotations/:entity_type/:entity_id

Retrieves user annotations for a specific entity.

**Parameters:**
- `entity_type` (path, required): `genus`, `family`, `order`, `suborder`, `superfamily`, `class`
- `entity_id` (path, required): taxonomic_ranks.id

**Response:**
```json
[
  {
    "id": 1,
    "entity_type": "genus",
    "entity_id": 100,
    "entity_name": "Paradoxides",
    "annotation_type": "note",
    "content": "Check formation data for accuracy",
    "author": "researcher_1",
    "created_at": "2026-02-09 10:00:00"
  }
]
```

**Annotation Types:**
- `note`: General memo
- `correction`: Correction suggestion
- `alternative`: Alternative interpretation
- `link`: External resource link

---

### POST /api/annotations

Creates a new annotation.

**Request Body:**
```json
{
  "entity_type": "genus",
  "entity_id": 100,
  "annotation_type": "note",
  "content": "Check formation data for accuracy",
  "author": "researcher_1"
}
```

**Required Fields:** `entity_type`, `entity_id`, `annotation_type`, `content`
**Optional Fields:** `author`

**Response:** The created annotation object (same structure as the GET response above)

**Error:**
- `400`: Invalid entity_type or annotation_type
- `400`: Missing required field

---

### DELETE /api/annotations/:annotation_id

Deletes an annotation.

**Parameters:**
- `annotation_id` (path, required): user_annotations.id

**Response:**
```json
{
  "message": "Annotation deleted successfully"
}
```

**Error:**
- `404`: Annotation not found

---

## Error Codes

| Code | Meaning | Description |
|------|---------|-------------|
| 200 | OK | Request succeeded |
| 400 | Bad Request | Invalid request parameters |
| 404 | Not Found | Resource not found |
| 500 | Internal Server Error | Internal server error |

**Error Response Format:**
```json
{
  "error": "Error message describing what went wrong"
}
```

---

## Example Code

### Python (requests)

```python
import requests

BASE = 'http://localhost:8080'

# Get manifest (view definitions + metadata)
manifest = requests.get(f'{BASE}/api/manifest').json()
print(f"Package: {manifest['name']}")

# Execute named query
result = requests.get(f'{BASE}/api/queries/genera_list/execute').json()
print(f"Found {result['row_count']} genera")

# Get composite detail (manifest-driven)
detail = requests.get(f'{BASE}/api/composite/genus_detail', params={'id': 100}).json()
print(f"{detail['name']} {detail['author']}, {detail['year']}")

# Create annotation
annotation = {
    "entity_type": "genus",
    "entity_id": 100,
    "annotation_type": "note",
    "content": "Interesting specimen from Jince Formation"
}
result = requests.post(f'{BASE}/api/annotations', json=annotation).json()
```

### JavaScript (fetch)

```javascript
const BASE = 'http://localhost:8080';

// Get manifest
const manifest = await (await fetch(`${BASE}/api/manifest`)).json();

// Execute named query
const result = await (await fetch(
  `${BASE}/api/queries/family_genera/execute?family_id=42`
)).json();

// Get composite detail
const detail = await (await fetch(
  `${BASE}/api/composite/genus_detail?id=100`
)).json();

// Create annotation
const annotation = await (await fetch(`${BASE}/api/annotations`, {
  method: 'POST',
  headers: {'Content-Type': 'application/json'},
  body: JSON.stringify({
    entity_type: 'genus',
    entity_id: 100,
    annotation_type: 'note',
    content: 'Check this later'
  })
})).json();
```

### cURL

```bash
# Get manifest
curl http://localhost:8080/api/manifest

# Execute named query
curl 'http://localhost:8080/api/queries/genera_list/execute'

# Composite detail
curl 'http://localhost:8080/api/composite/genus_detail?id=100'

# Get provenance
curl http://localhost:8080/api/provenance

# Create annotation
curl -X POST http://localhost:8080/api/annotations \
  -H "Content-Type: application/json" \
  -d '{
    "entity_type": "genus",
    "entity_id": 100,
    "annotation_type": "note",
    "content": "Interesting specimen"
  }'

# Delete annotation
curl -X DELETE http://localhost:8080/api/annotations/1
```

---

## Important Notes

### SCODA Principles

- **Canonical Data is Immutable**: Package data is read-only
- **Only User Annotations are Modifiable**: Writing is allowed only to the Overlay DB
- **Manifest-Driven**: View structure, queries, and detail composition are all defined via manifest/named queries

### Performance

- Named Queries are predefined in the server's `ui_queries` table and execute immediately
- Composite detail executes source_query + sub_queries sequentially, so slight latency is possible
- Indexes: Applied on name, rank, parent_id, is_valid, and other key columns

---

## Version History

- **v2.0.0** (2026-02-14): Domain-agnostic API (Phase 46 Step 3)
  - Removed 11 legacy domain-specific endpoints
  - Added `/api/composite/<view_name>` (manifest-driven composite lookup)
  - Added `/api/detail/<query_name>` (single record lookup)
  - All domain logic moved into `.scoda` packages
- **v1.0.0** (2026-02-09): Initial API release
  - 14 API endpoints (domain-specific)
  - SCODA metadata support
  - User annotations (Overlay DB)

---

## Related Documents

- [MCP Guide](MCP_GUIDE.md) - MCP server usage guide
- [SCODA Concept](SCODA_CONCEPT.md) - SCODA concept overview
- [HANDOFF](HANDOFF.md) - Project status

---

**Last Updated:** 2026-02-14

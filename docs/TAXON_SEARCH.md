# Taxon Name Search Convention

Since engine 0.3.14, SCODA Engine can find taxa by name in any package that follows this convention:

- **MCP**: the built-in tool `search_taxa`. Without `package` it searches every package.
- **Web API**: `GET /api/{package}/taxa/search?q=<name>`.

Packages do not ship any query or tool for this. The engine reads the tables below.

## Required: the `taxon` table

| Column | Type | Required | Meaning |
|---|---|---|---|
| `id` | INTEGER | yes | Taxon id, the value other queries take as `taxon_id` |
| `name` | TEXT | yes | The name as published, e.g. `Šnajdria`, without author or year |
| `rank` | TEXT | yes | `Genus`, `Family`, `Order`, … (the `rank` filter ignores case) |
| `author` | TEXT | no | Author string |
| `year` | TEXT | no | Year of publication (a letter suffix such as `1941a` is allowed) |
| `year_suffix` | TEXT | no | |
| `is_valid` | INTEGER | no | `1` valid, `0` not valid (junior synonym, nomen nudum, …). `valid_only` skips `0` |
| `is_placeholder` | INTEGER | no | `1` for structural placeholders (e.g. "Uncertain") |
| `family` | TEXT | no | |
| `temporal_code` | TEXT | no | |

Search returns the optional columns when they are present. Every other column is ignored.

**`name` holds one taxon name and nothing else.** Search ignores case, accents and punctuation, but it cannot repair these data problems:

- **Abbreviations and parser leftovers:** rows like `P.`, `=`, `scope:`, `Cryptostomata.]` or `uncertain),` become taxa that match nothing sensible. Leave them out.
- **Spelling variants:** `Kloucekia` and `Kloučekia` are the same name to search, but they are two rows and both come back. Keep one row per name. Record a real variant spelling as a `SPELLING_OF` assertion.
- **Look-alike letters:** search treats Cyrillic or Greek letters that look like Latin ones as Latin (e.g. `Tetratоmia` with Cyrillic `о`), but other tools do not. Store names in Latin letters only. Checking that every name matches `^[A-Za-zÀ-ÿĀ-žŠšŽž .()-]+$` catches most such slips.

## Optional: synonymy (`assertion` table)

If the package has an `assertion` table with `subject_taxon_id`, `predicate` and `object_taxon_id`, each hit gets two lists, built from the rows whose `predicate` is `SYNONYM_OF`:

- `synonym_of`: the names this taxon is a junior synonym of;
- `synonyms`: its junior synonyms.

Each entry is `{id, name, synonym_type?}`. `synonym_type` is filled in when the table has that column (e.g. `j.s.s.`, `j.o.s.`, `suppressed`).

**Direction:** the subject is always the junior name and the object the senior name: *Pharetra SYNONYM_OF Lingula*. A Treatise entry "Lingula [=Pharetra]" becomes `subject = Pharetra, object = Lingula`. The junior name gets `is_valid = 0`.

When the same pair is asserted by several references, it is listed once.

## Optional: the `taxon_detail` named query

If `ui_queries` has a query named `taxon_detail` that takes `taxon_id`, each hit carries
`"detail": {"query": "taxon_detail", "params": {"taxon_id": <id>}}`. An LLM can pass that straight to `execute_named_query`.

## Name folding

A query and a stored name match when one of their folded forms is the same. Folding works like this:

- Case is ignored.
- Accents and other diacritics are dropped: `Šnajdria` = `snajdria`, `Kloučekia` = `kloucekia`.
- `ä ö ü` match both `ae oe ue` and `a o u`: `Müller` = `Mueller` = `Muller`.
- Other letters are spelled out: `ß` = `ss`, `æ` = `ae`, `œ` = `oe`, `ø` = `o`, `ł` = `l`.
- Cyrillic and Greek letters that look like Latin ones count as those letters.
- Punctuation and runs of spaces become one space: `Aulacopleura (Paraaulacopleura)` = `aulacopleura paraaulacopleura`.

## Matching

| `match` | Rule |
|---|---|
| `auto` (default) | Exact matches. If there are none, names that start with the query. Across packages, prefix hits are dropped as soon as any package matches exactly |
| `exact` | Folded name equals the folded query |
| `prefix` | Folded name starts with the folded query |
| `contains` | Folded name contains the folded query |

Results are ordered so that exact matches come first, then shorter names, then by name. `limit` defaults to 20 and can be at most 200. `total` counts every match, and `truncated: true` says the list was cut.

## Response

MCP `search_taxa`:

```json
{
  "query": "pharetra",
  "match": "exact",
  "searched": ["brachiopoda", "bryozoa", "...", "trilobita"],
  "total": 1,
  "results": [
    {"package": "brachiopoda", "id": 6, "name": "Pharetra", "rank": "Genus",
     "author": "BOLTON", "year": "1798", "is_valid": 0,
     "synonym_of": [{"id": 1, "name": "Lingula", "synonym_type": "j.s.s."}],
     "synonyms": [],
     "detail": {"query": "taxon_detail", "params": {"taxon_id": 6}}}
  ]
}
```

- Packages without a `taxon` table are listed in `not_searchable`.
- The web API returns `{match, total, results}` for its one package. Results there have no `package` field.
- Errors:
  - Over MCP, a name with no letters or digits, or an unknown `match`, comes back as `{"error": …}`. The web API answers 400.
  - A package without the convention gives an error over MCP when you name it, and 404 from the web API.

## Checklist for package builders

- [ ] `taxon(id, name, rank)` exists. `is_valid` is set (0 for junior synonyms).
- [ ] `name` holds only the name: no author, year, brackets, abbreviations or parser leftovers.
- [ ] Names use Latin letters only (no Cyrillic or Greek look-alikes).
- [ ] There is one row per name. A spelling variant is recorded as an assertion, not as a second valid taxon.
- [ ] `SYNONYM_OF` runs junior → senior.
- [ ] `taxon_detail(taxon_id)` is in `ui_queries`.

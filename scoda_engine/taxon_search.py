"""Taxon name search shared by the MCP server and the web API.

A package is *taxon-searchable* when its main DB follows the SCODA taxon
convention (see docs/TAXON_SEARCH.md):

- a ``taxon`` table with ``id``, ``name`` and ``rank`` columns; ``author``,
  ``year``, ``year_suffix``, ``is_valid``, ``is_placeholder``, ``family`` and
  ``temporal_code`` are returned when present;
- optionally an ``assertion`` table (``subject_taxon_id``, ``predicate``,
  ``object_taxon_id``) whose ``SYNONYM_OF`` rows read *junior SYNONYM_OF
  senior*; matches then carry ``synonym_of`` and ``synonyms``;
- optionally a ``taxon_detail`` named query taking ``taxon_id``, which each
  match names as its follow-up.

Names are compared after folding: case, accents and diacritics are ignored,
``ä/ö/ü`` match both ``ae/oe/ue`` and ``a/o/u``, ``ß`` matches ``ss``,
ligatures are split, Cyrillic and Greek letters that look like Latin ones
(a common OCR/typing slip in names) count as those letters, and punctuation
and spacing are ignored.
"""

import sqlite3
import threading
import unicodedata

TAXON_TABLE = 'taxon'
OPTIONAL_COLUMNS = ('author', 'year', 'year_suffix', 'is_valid', 'is_placeholder',
                    'family', 'temporal_code')
MATCH_MODES = ('auto', 'exact', 'prefix', 'contains')
MAX_LIMIT = 200

# Letters that look like Latin ones and turn up in names typed or OCR'd with
# the wrong keyboard (e.g. "Tetratоmia" with a Cyrillic о). и/н follow the
# transliteration, which is what "-ииае" for "-inae" needs.
_LOOKALIKES = str.maketrans({
    'а': 'a', 'в': 'b', 'е': 'e', 'ё': 'e', 'и': 'i', 'і': 'i', 'ј': 'j', 'к': 'k',
    'м': 'm', 'н': 'n', 'о': 'o', 'р': 'p', 'с': 'c', 'ѕ': 's', 'т': 't', 'у': 'y',
    'х': 'x', 'А': 'A', 'В': 'B', 'Е': 'E', 'І': 'I', 'Ј': 'J', 'К': 'K', 'М': 'M',
    'Н': 'H', 'О': 'O', 'Р': 'P', 'С': 'C', 'Ѕ': 'S', 'Т': 'T', 'Х': 'X',
    'ο': 'o', 'ι': 'i', 'κ': 'k', 'ν': 'v', 'ρ': 'p', 'Α': 'A', 'Β': 'B', 'Ε': 'E',
    'Ζ': 'Z', 'Η': 'H', 'Ι': 'I', 'Κ': 'K', 'Μ': 'M', 'Ν': 'N', 'Ο': 'O', 'Ρ': 'P',
    'Τ': 'T', 'Υ': 'Y', 'Χ': 'X',
})
# Letters NFKD does not decompose.
_SPLIT = {'ß': 'ss', 'æ': 'ae', 'Æ': 'ae', 'œ': 'oe', 'Œ': 'oe', 'ø': 'o', 'Ø': 'o',
          'đ': 'd', 'Đ': 'd', 'ł': 'l', 'Ł': 'l', 'ı': 'i', 'þ': 'th'}
_UMLAUT_E = {'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'ae', 'Ö': 'oe', 'Ü': 'ue'}


def _base(text):
    """Lower-case ASCII letters and digits, words joined by single spaces."""
    out = []
    for ch in unicodedata.normalize('NFKD', text):
        if unicodedata.combining(ch):
            continue
        ch = _SPLIT.get(ch, ch).lower()
        out.append(ch if ch.isascii() and ch.isalnum() else ' ')
    return ' '.join(''.join(out).split())


def fold_keys(name):
    """Return the folded forms of ``name`` (umlaut as ``ae`` and as ``a``)."""
    if not name:
        return frozenset()
    text = unicodedata.normalize('NFC', str(name)).translate(_LOOKALIKES)
    with_e = ''.join(_UMLAUT_E.get(ch, ch) for ch in text)
    return frozenset(k for k in (_base(with_e), _base(text)) if k)


# ---------------------------------------------------------------------------
# Folded name index, cached per DB file
# ---------------------------------------------------------------------------

_index_cache = {}
_index_lock = threading.Lock()


def _columns(conn, table):
    return [r[1] for r in conn.execute(f"PRAGMA main.table_info({table})")]


def _db_file(conn):
    for row in conn.execute("PRAGMA database_list"):
        if row[1] == 'main':
            return row[2] or None
    return None


def _file_key(path):
    import os
    try:
        st = os.stat(path)
    except OSError:
        return None
    return (path, st.st_mtime_ns, st.st_size)


def is_searchable(conn):
    cols = set(_columns(conn, TAXON_TABLE))
    return {'id', 'name', 'rank'} <= cols


def _name_index(conn):
    """[(id, keys)] for every taxon; cached while the DB file is unchanged."""
    path = _db_file(conn)
    key = _file_key(path) if path else None
    if key:
        with _index_lock:
            hit = _index_cache.get(path)
            if hit and hit[0] == key:
                return hit[1]
    index = [(row[0], fold_keys(row[1]))
             for row in conn.execute(f"SELECT id, name FROM main.{TAXON_TABLE}")]
    if key:
        with _index_lock:
            _index_cache[path] = (key, index)
    return index


def _matches(index, qkeys, mode):
    if mode == 'exact':
        return [tid for tid, keys in index if keys & qkeys]
    if mode == 'prefix':
        return [tid for tid, keys in index
                if any(k.startswith(q) for k in keys for q in qkeys)]
    return [tid for tid, keys in index if any(q in k for k in keys for q in qkeys)]


def _has_synonymy(conn):
    cols = set(_columns(conn, 'assertion'))
    return {'subject_taxon_id', 'predicate', 'object_taxon_id'} <= cols, cols


def _has_detail_query(conn):
    try:
        return conn.execute("SELECT 1 FROM main.ui_queries WHERE name = 'taxon_detail'").fetchone() is not None
    except sqlite3.OperationalError:
        return False


def _synonymy(conn, ids, cols):
    """{taxon_id: {'synonym_of': [...], 'synonyms': [...]}} from SYNONYM_OF assertions."""
    if not ids:
        return {}
    extra = ', a.synonym_type' if 'synonym_type' in cols else ', NULL'
    marks = ','.join('?' * len(ids))
    out = {i: {'synonym_of': [], 'synonyms': []} for i in ids}
    seen = set()
    for side, other, bucket in (('subject_taxon_id', 'object_taxon_id', 'synonym_of'),
                                ('object_taxon_id', 'subject_taxon_id', 'synonyms')):
        rows = conn.execute(
            f"SELECT a.{side}, t.id, t.name{extra} FROM main.assertion a "
            f"JOIN main.{TAXON_TABLE} t ON t.id = a.{other} "
            f"WHERE a.predicate = 'SYNONYM_OF' AND a.{side} IN ({marks}) "
            f"ORDER BY t.name", ids).fetchall()
        for me, tid, tname, stype in rows:
            if (bucket, me, tid) in seen:
                continue  # the same pair asserted by several references
            seen.add((bucket, me, tid))
            item = {'id': tid, 'name': tname}
            if stype:
                item['synonym_type'] = stype
            out[me][bucket].append(item)
    return out


def search(conn, name, *, rank=None, match='auto', valid_only=False, limit=20):
    """Search one package DB. Returns {'match': mode_used, 'results': [...], 'total': n}.

    ``match='auto'`` tries exact, then prefix. Raises ValueError for bad input
    and LookupError when the DB does not follow the taxon convention.
    """
    qkeys = fold_keys(name)
    if not qkeys:
        raise ValueError("'name' must contain at least one letter or digit")
    if match not in MATCH_MODES:
        raise ValueError(f"'match' must be one of {', '.join(MATCH_MODES)}")
    limit = max(1, min(int(limit or 20), MAX_LIMIT))
    if not is_searchable(conn):
        raise LookupError("this package has no 'taxon' table with id, name and rank")

    cols = set(_columns(conn, TAXON_TABLE))
    index = _name_index(conn)
    select = ['id', 'name', 'rank'] + [c for c in OPTIONAL_COLUMNS if c in cols]
    where, args = [], []
    if rank:
        where.append('lower(rank) = lower(?)')
        args.append(rank)
    if valid_only and 'is_valid' in cols:
        where.append('COALESCE(is_valid, 1) = 1')

    def fetch(ids):
        rows = []
        for start in range(0, len(ids), 500):  # stay under SQLite's variable limit
            chunk = ids[start:start + 500]
            sql = (f"SELECT {', '.join(select)} FROM main.{TAXON_TABLE} "
                   f"WHERE id IN ({','.join('?' * len(chunk))})"
                   + ''.join(f' AND {w}' for w in where))
            rows.extend(dict(zip(select, r)) for r in conn.execute(sql, chunk + args))
        return rows

    # auto: exact first, prefix only when exact finds nothing (after filters)
    modes = ('exact', 'prefix') if match == 'auto' else (match,)
    rows = []
    for mode in modes:
        ids = _matches(index, qkeys, mode)
        rows = fetch(ids) if ids else []
        if rows:
            break
    if not rows:
        return {'match': modes[-1], 'results': [], 'total': 0}

    exact = set(_matches([(r['id'], fold_keys(r['name'])) for r in rows], qkeys, 'exact'))
    rows.sort(key=lambda r: (r['id'] not in exact, len(r['name'] or ''), (r['name'] or '').lower(), r['id']))
    total = len(rows)
    rows = rows[:limit]

    syn_ok, acols = _has_synonymy(conn)
    if syn_ok:
        syn = _synonymy(conn, [r['id'] for r in rows], acols)
        for r in rows:
            r.update(syn.get(r['id'], {}))
    if _has_detail_query(conn):
        for r in rows:
            r['detail'] = {'query': 'taxon_detail', 'params': {'taxon_id': r['id']}}
    return {'match': mode, 'results': rows, 'total': total}

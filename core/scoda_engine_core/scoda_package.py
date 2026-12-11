"""
scoda_package.py — .scoda ZIP package support and centralized DB access

This module provides:
  A. ScodaPackage class: open/create .scoda ZIP archives
  B. PackageRegistry class: discover and manage multiple .scoda packages
  C. Centralized DB access functions (replaces duplicated logic in app.py, mcp_server.py, gui.py, serve.py)

.scoda format:
  example.scoda (ZIP archive)
  ├── manifest.json   # package metadata
  ├── data.db         # SQLite database
  └── assets/         # future images/documents (currently empty)
"""

import atexit
import glob as glob_mod
import hashlib
import json
import logging
import os
import shutil
import sqlite3
import sys
import tempfile
import zipfile
from datetime import datetime, timezone

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Custom exceptions
# ---------------------------------------------------------------------------

class ScodaPackageError(Exception):
    """Base exception for SCODA package errors."""


class ScodaChecksumError(ScodaPackageError):
    """Raised when data.db checksum does not match manifest."""


class ScodaDependencyError(ScodaPackageError):
    """Raised when a required dependency is missing or version-incompatible."""


# ---------------------------------------------------------------------------
# A. ScodaPackage class
# ---------------------------------------------------------------------------

def _read_manifest(scoda_path):
    """Read manifest.json from a .scoda file without extracting it (None if unreadable)."""
    try:
        with zipfile.ZipFile(scoda_path, 'r') as zf:
            return json.loads(zf.read('manifest.json'))
    except (OSError, KeyError, ValueError, zipfile.BadZipFile):
        return None


def _version_key(version):
    try:
        return _parse_semver(version)
    except ValueError:
        return (-1, -1, -1)


def _newest_per_name(scoda_paths):
    """Keep one .scoda file per package name: the one with the highest version.

    Versions are compared as numbers (0.1.10 > 0.1.9), not as text. Files
    whose manifest cannot be read are kept so that opening them reports why.
    Older files of the same package are logged and left unopened.
    """
    best = {}       # name -> (version key, path)
    unreadable = []
    for path in sorted(scoda_paths):
        manifest = _read_manifest(path)
        name = manifest.get('name') if isinstance(manifest, dict) else None
        if not name:
            unreadable.append(path)
            continue
        key = _version_key(manifest.get('version'))
        current = best.get(name)
        if current is None or key >= current[0]:
            if current is not None:
                logger.warning("Package %s: %s is older than %s; ignoring the older file",
                               name, os.path.basename(current[1]), os.path.basename(path))
            best[name] = (key, path)
        else:
            logger.warning("Package %s: %s is older than %s; ignoring the older file",
                           name, os.path.basename(path), os.path.basename(current[1]))
    return sorted([p for _, p in best.values()] + unreadable)


def _latest_versioned(directory, name):
    """Path of the newest ``<name>-*.scoda`` in ``directory`` (by version), or None."""
    candidates = [p for p in glob_mod.glob(os.path.join(directory, f'{name}-*.scoda'))
                  if (_read_manifest(p) or {}).get('name', name) == name]
    if not candidates:
        return None
    return max(candidates, key=lambda p: (_version_key((_read_manifest(p) or {}).get('version')), p))


class ScodaPackage:
    """Read/write .scoda ZIP-based data packages."""

    def __init__(self, scoda_path, verify_checksum=True):
        """Open an existing .scoda package.

        Extracts data.db to a temp file for SQLite access.
        Temp file is cleaned up on close() or at process exit.

        Args:
            scoda_path: Path to the .scoda file.
            verify_checksum: If True, verify data.db SHA-256 against manifest.
                Raises ScodaChecksumError on mismatch. Default True.
        """
        self.scoda_path = os.path.abspath(scoda_path)
        if not os.path.exists(self.scoda_path):
            raise FileNotFoundError(f".scoda file not found: {self.scoda_path}")

        logger.info("Opening .scoda package: %s", os.path.basename(self.scoda_path))
        self._tmp_dir = tempfile.mkdtemp(prefix="scoda_")
        try:
            self._zf = zipfile.ZipFile(self.scoda_path, 'r')
        except zipfile.BadZipFile:
            shutil.rmtree(self._tmp_dir, ignore_errors=True)
            raise ValueError(
                f"Invalid .scoda package (not a ZIP file): "
                f"{os.path.basename(self.scoda_path)}")

        # Read manifest
        try:
            self.manifest = json.loads(self._zf.read('manifest.json'))
        except KeyError:
            self.close()
            raise ValueError("Invalid .scoda package: missing manifest.json")
        except json.JSONDecodeError:
            self.close()
            raise ValueError("Invalid .scoda package: malformed manifest.json")

        logger.debug("Manifest: name=%s version=%s records=%s kind=%s",
                      self.manifest.get('name'), self.manifest.get('version'),
                      self.manifest.get('record_count'),
                      self.manifest.get('kind', 'package'))

        # Meta-packages have no data.db
        if self.is_meta_package:
            self.db_path = None
            logger.info("Meta-package loaded: %s (no data.db)", self.name)
        else:
            # Extract data.db to temp directory
            data_file = self.manifest.get('data_file', 'data.db')
            try:
                self._zf.extract(data_file, self._tmp_dir)
            except KeyError:
                self.close()
                raise ValueError(f"Invalid .scoda package: missing {data_file}")

            self.db_path = os.path.join(self._tmp_dir, data_file)

            # Verify checksum (Phase 3: spec step 6)
            if verify_checksum and not self.verify_checksum():
                self.close()
                raise ScodaChecksumError(
                    f"Checksum mismatch for {os.path.basename(scoda_path)}")

        # NOTE: no per-instance atexit.register(self.close) here — it would pin
        # every ScodaPackage in the atexit registry for the life of the process,
        # preventing GC and leaking the extracted temp dir of any package the
        # registry drops on re-scan. Cleanup is handled by close()/__del__ and by
        # PackageRegistry's single close_all() at process exit.

    @property
    def version(self):
        return self.manifest.get('version', 'unknown')

    @property
    def name(self):
        return self.manifest.get('name', 'unknown')

    @property
    def title(self):
        return self.manifest.get('title', self.name)

    @property
    def kind(self):
        return self.manifest.get('kind', 'package')

    @property
    def is_meta_package(self):
        return self.kind == 'meta-package'

    @property
    def record_count(self):
        if self.is_meta_package:
            return 0
        return self.manifest.get('record_count', 0)

    @property
    def data_checksum(self):
        return self.manifest.get('data_checksum_sha256', '')

    def verify_checksum(self):
        """Verify data.db SHA-256 matches manifest."""
        if self.is_meta_package:
            return True  # meta-packages have no data.db
        if not self.data_checksum:
            return True  # no checksum in manifest, skip
        actual = _sha256_file(self.db_path)
        return actual == self.data_checksum

    @property
    def meta_tree(self):
        """Load meta_tree.json from meta-package. Returns dict or None."""
        if not self.is_meta_package:
            return None
        tree_file = self.manifest.get('meta_tree_file', 'meta_tree.json')
        try:
            return json.loads(self._zf.read(tree_file))
        except KeyError:
            return None

    @property
    def package_bindings(self):
        """Load package_bindings.json from meta-package. Returns dict or None."""
        if not self.is_meta_package:
            return None
        bindings_file = self.manifest.get('package_bindings_file', 'package_bindings.json')
        try:
            return json.loads(self._zf.read(bindings_file))
        except KeyError:
            return None

    def get_asset(self, asset_path):
        """Read a file from the assets/ directory inside the package."""
        full_path = f"assets/{asset_path}"
        try:
            return self._zf.read(full_path)
        except KeyError:
            return None

    def list_assets(self):
        """List files in the assets/ directory."""
        return [n for n in self._zf.namelist()
                if n.startswith('assets/') and not n.endswith('/')]

    @property
    def changelog(self):
        """Read CHANGELOG.md from the package. Returns string or None."""
        try:
            return self._zf.read('CHANGELOG.md').decode('utf-8')
        except KeyError:
            return None

    @property
    def mcp_tools(self):
        """Read mcp_tools.json from the package. Returns parsed dict or None."""
        try:
            data = self._zf.read('mcp_tools.json')
            return json.loads(data)
        except KeyError:
            return None

    @property
    def has_reference_spa(self):
        """Check if this package contains a Reference SPA."""
        return self.manifest.get('has_reference_spa', False)

    def close(self):
        """Clean up temp files."""
        if hasattr(self, '_zf') and self._zf:
            try:
                self._zf.close()
            except Exception:
                pass
            self._zf = None

        if hasattr(self, '_tmp_dir') and self._tmp_dir and os.path.exists(self._tmp_dir):
            try:
                shutil.rmtree(self._tmp_dir)
            except Exception:
                pass
            self._tmp_dir = None

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    def __del__(self):
        # GC safety net: release the temp dir if this package was dropped without
        # an explicit close() (e.g. an orphan from a registry re-scan).
        try:
            self.close()
        except Exception:
            pass

    @staticmethod
    def create(db_path, output_path, metadata=None, extra_assets=None,
               mcp_tools_path=None, changelog_path=None):
        """Create a .scoda package from a SQLite database.

        Args:
            db_path: Path to the source SQLite database.
            output_path: Path for the output .scoda file.
            metadata: Optional dict to override/extend manifest fields.
            extra_assets: Optional dict of {archive_path: local_path} for additional files.
            mcp_tools_path: Optional path to mcp_tools.json to include in the package.
            changelog_path: Optional path to CHANGELOG.md to include in the package.

        Returns:
            Path to the created .scoda file.
        """
        db_path = os.path.abspath(db_path)
        output_path = os.path.abspath(output_path)

        if not os.path.exists(db_path):
            raise FileNotFoundError(f"Database not found: {db_path}")

        # Read metadata from DB
        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        cursor = conn.cursor()

        cursor.execute("SELECT key, value FROM artifact_metadata")
        db_meta = {row['key']: row['value'] for row in cursor.fetchall()}

        # Count records: sum all non-SCODA-metadata tables
        scoda_meta_tables = {'artifact_metadata', 'provenance', 'schema_descriptions',
                             'ui_display_intent', 'ui_queries', 'ui_manifest'}
        all_tables = cursor.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        ).fetchall()
        record_count = 0
        for (table_name,) in all_tables:
            if table_name not in scoda_meta_tables and not table_name.startswith('sqlite_'):
                cnt = cursor.execute(f"SELECT COUNT(*) FROM [{table_name}]").fetchone()[0]
                record_count += cnt

        conn.close()

        # Calculate checksum
        checksum = _sha256_file(db_path)

        # Build manifest
        manifest = {
            "format": "scoda",
            "format_version": "1.0",
            "name": db_meta.get('artifact_id', 'unknown'),
            "version": db_meta.get('version', '1.0.0'),
            "title": db_meta.get('name', 'Unknown') + ' - ' + db_meta.get('description', ''),
            "description": db_meta.get('description', ''),
            "created_at": datetime.now(timezone.utc).isoformat(),
            "license": db_meta.get('license', 'CC-BY-4.0'),
            "authors": [],
            "data_file": "data.db",
            "record_count": record_count,
            "data_checksum_sha256": checksum,
        }

        # Override with user-supplied metadata
        if metadata:
            manifest.update(metadata)

        # Create ZIP
        with zipfile.ZipFile(output_path, 'w', zipfile.ZIP_DEFLATED) as zf:
            zf.writestr('manifest.json', json.dumps(manifest, indent=2, ensure_ascii=False))
            zf.write(db_path, 'data.db')
            # Create empty assets/ directory entry
            zf.writestr('assets/', '')
            # Add MCP tools definition
            if mcp_tools_path and os.path.exists(mcp_tools_path):
                zf.write(mcp_tools_path, 'mcp_tools.json')
            # Add CHANGELOG.md
            if changelog_path and os.path.exists(changelog_path):
                zf.write(changelog_path, 'CHANGELOG.md')
            # Add extra assets (e.g., Reference SPA files)
            if extra_assets:
                for archive_path, local_path in extra_assets.items():
                    zf.write(local_path, archive_path)

        return output_path


# ---------------------------------------------------------------------------
# B. PackageRegistry — discover and manage multiple .scoda packages
# ---------------------------------------------------------------------------

class PackageRegistry:
    """Discover and manage multiple .scoda packages."""

    def __init__(self):
        self._packages = {}   # name → {pkg: ScodaPackage, db_path, overlay_path, deps: [...]}
        self._scan_dir = None
        # Single process-exit cleanup for all held packages (replaces the old
        # per-ScodaPackage atexit registration, which pinned every instance).
        atexit.register(self.close_all)

    def scan(self, directory):
        """Scan directory for *.scoda files and register each package.

        Rebuilds the registry from disk. Packages opened by a previous scan are
        closed afterwards so their extracted temp dirs (/tmp/scoda_*) are
        released — otherwise repeated scans (e.g. the periodic Hub sync) leak
        one temp dir per package per scan.
        """
        directory = os.path.abspath(directory)
        self._scan_dir = directory
        logger.info("Scanning for packages in: %s", directory)

        # Build the fresh registry into a local dict, then swap atomically so
        # concurrent get_db() calls never observe a half-built registry.
        new_packages = {}

        # Find .scoda files
        scoda_files = _newest_per_name(glob_mod.glob(os.path.join(directory, '*.scoda')))

        for scoda_path in scoda_files:
            try:
                pkg = ScodaPackage(scoda_path)
                name = pkg.name
                overlay_path = os.path.join(directory, f'{name}_overlay.db')
                deps = pkg.manifest.get('dependencies', [])
                new_packages[name] = {
                    'pkg': pkg,
                    'db_path': pkg.db_path,
                    'overlay_path': overlay_path,
                    'deps': deps,
                }
            except (ValueError, FileNotFoundError, ScodaChecksumError,
                    zipfile.BadZipFile) as e:
                logger.warning("Skipping invalid package %s: %s",
                               os.path.basename(scoda_path), e)
                continue  # skip invalid packages

        # Fallback: if no .scoda found, look for *.db files
        if not new_packages:
            for db_path in sorted(glob_mod.glob(os.path.join(directory, '*.db'))):
                db_name = os.path.basename(db_path)
                # Skip overlay DBs
                if db_name.endswith('_overlay.db'):
                    continue
                name = os.path.splitext(db_name)[0]
                overlay_path = os.path.join(directory, f'{name}_overlay.db')
                new_packages[name] = {
                    'pkg': None,
                    'db_path': db_path,
                    'overlay_path': overlay_path,
                    'deps': [],
                }

        # Swap in the freshly-scanned registry, then release the previous
        # packages' temp dirs. In-flight sqlite connections keep working: on
        # Linux the open fd survives the unlink until the connection closes.
        old_packages = self._packages
        self._packages = new_packages
        for entry in old_packages.values():
            pkg = entry.get('pkg')
            if pkg is not None:
                try:
                    pkg.close()
                except Exception:
                    logger.debug("scan(): error closing stale package",
                                 exc_info=True)

    def get_db(self, name):
        """Get DB connection for a specific package with dependencies ATTACHed.

        Args:
            name: Package name

        Returns:
            sqlite3.Connection with row_factory=sqlite3.Row

        Raises:
            KeyError: If package not found
        """
        if name not in self._packages:
            raise KeyError(f'Package not found: {name}')

        entry = self._packages[name]
        db_path = entry['db_path']
        overlay_path = entry['overlay_path']
        pkg = entry['pkg']

        # Meta-packages: no data.db, return lightweight in-memory connection
        # Individual member packages are accessed via get_db(member_name) as needed
        if pkg and pkg.is_meta_package:
            conn = sqlite3.connect(':memory:', check_same_thread=False)
            conn.row_factory = sqlite3.Row
            return conn

        # Ensure overlay DB exists
        _ensure_overlay_for_package(db_path, overlay_path)

        conn = sqlite3.connect(db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute(f"ATTACH DATABASE '{overlay_path}' AS overlay")
        logger.debug("get_db(%s): attached overlay", name)

        # Resolve and attach dependencies with validation
        validated_deps = self._resolve_and_validate_deps(name)
        for alias, dep_db_path in validated_deps:
            conn.execute(f"ATTACH DATABASE '{dep_db_path}' AS {alias}")
            logger.debug("get_db(%s): attached dependency as %s", name, alias)

        # Attach raw dependency DBs (from register_db / testing)
        for alias, dep_path in entry.get('_extra_dbs', {}).items():
            if os.path.exists(dep_path):
                conn.execute(f"ATTACH DATABASE '{dep_path}' AS {alias}")
                logger.debug("get_db(%s): attached extra_db as %s", name, alias)

        return conn

    def _resolve_and_validate_deps(self, name):
        """Resolve and validate dependencies for a package.

        Returns list of (alias, db_path) tuples for dependencies that should
        be ATTACHed. Raises ScodaDependencyError for missing/incompatible
        required dependencies. Optional deps that fail are skipped with warning.
        """
        entry = self._packages[name]
        result = []
        for dep in entry['deps']:
            dep_name = dep.get('name')
            alias = dep.get('alias', dep_name)
            required = dep.get('required', True)  # default True for backward compat
            version_constraint = dep.get('version', '')

            if dep_name not in self._packages:
                if required:
                    raise ScodaDependencyError(
                        f"Required dependency '{dep_name}' not found for package '{name}'")
                logger.warning("Optional dependency '%s' not found for package '%s', skipping",
                               dep_name, name)
                continue

            # Check version constraint
            dep_pkg = self._packages[dep_name].get('pkg')
            if dep_pkg and version_constraint:
                actual_version = dep_pkg.version
                if not _check_version_constraint(actual_version, version_constraint):
                    if required:
                        raise ScodaDependencyError(
                            f"Dependency '{dep_name}' version {actual_version} "
                            f"does not satisfy constraint '{version_constraint}' "
                            f"for package '{name}'")
                    logger.warning(
                        "Optional dependency '%s' version %s does not satisfy '%s', skipping",
                        dep_name, actual_version, version_constraint)
                    continue

            result.append((alias, self._packages[dep_name]['db_path']))
        return result

    def list_packages(self):
        """Return list of discovered package info dicts."""
        result = []
        for name, entry in self._packages.items():
            pkg = entry['pkg']
            info = {
                'name': name,
                'title': pkg.title if pkg else name,
                'version': pkg.version if pkg else 'unknown',
                'record_count': pkg.record_count if pkg else 0,
                'description': pkg.manifest.get('description', '') if pkg else '',
                'has_dependencies': len(entry['deps']) > 0,
                'source_type': 'scoda' if pkg else 'db',
                'deps': entry['deps'],
                'kind': pkg.kind if pkg else 'package',
            }
            if pkg and pkg.is_meta_package:
                info['member_packages'] = [
                    d['name'] for d in entry['deps']
                    if d.get('name') != 'paleocore'
                ]
            result.append(info)
        return result

    def get_package(self, name):
        """Return package entry or raise KeyError."""
        if name not in self._packages:
            raise KeyError(f'Package not found: {name}')
        entry = self._packages[name]
        pkg = entry['pkg']
        info = {
            'name': name,
            'title': pkg.title if pkg else name,
            'version': pkg.version if pkg else 'unknown',
            'record_count': pkg.record_count if pkg else 0,
            'description': pkg.manifest.get('description', '') if pkg else '',
            'has_dependencies': len(entry['deps']) > 0,
            'source_type': 'scoda' if pkg else 'db',
            'kind': pkg.kind if pkg else 'package',
            'db_path': entry['db_path'],
            'overlay_path': entry['overlay_path'],
            'deps': entry['deps'],
            'manifest': pkg.manifest if pkg else None,
        }
        if pkg and pkg.is_meta_package:
            info['meta_tree'] = pkg.meta_tree
            info['package_bindings'] = pkg.package_bindings
            info['member_packages'] = [
                d['name'] for d in entry['deps']
                if d.get('name') != 'paleocore'
            ]
        return info

    def get_mcp_tools(self, name):
        """Return mcp_tools.json content for a specific package, or None."""
        if name not in self._packages:
            return None
        pkg = self._packages[name].get('pkg')
        if pkg:
            return pkg.mcp_tools
        return None

    def register_path(self, scoda_path):
        """Register a .scoda file from an arbitrary filesystem path.

        Opens the .scoda package, registers it in the internal dict, and
        resolves dependencies from the same directory as the .scoda file.
        If a package with the same name already exists, it is replaced
        (the old one is closed first).

        Args:
            scoda_path: Absolute or relative path to a .scoda file.

        Returns:
            Package name (str) as declared in the manifest.

        Raises:
            FileNotFoundError: If scoda_path does not exist.
            ValueError: If the file is not a valid .scoda package.
        """
        scoda_path = os.path.abspath(scoda_path)
        if not os.path.exists(scoda_path):
            raise FileNotFoundError(f".scoda file not found: {scoda_path}")

        pkg = ScodaPackage(scoda_path)
        name = pkg.name
        scoda_dir = os.path.dirname(scoda_path)

        # Close existing package with same name
        if name in self._packages:
            old = self._packages[name]
            if old['pkg']:
                old['pkg'].close()

        overlay_path = os.path.join(scoda_dir, f'{name}_overlay.db')
        deps = pkg.manifest.get('dependencies', [])

        self._packages[name] = {
            'pkg': pkg,
            'db_path': pkg.db_path,
            'overlay_path': overlay_path,
            'deps': deps,
        }

        # Scan the same directory for dependency packages
        for dep in deps:
            dep_name = dep.get('name')
            if not dep_name or dep_name in self._packages:
                continue
            dep_scoda = os.path.join(scoda_dir, f'{dep_name}.scoda')
            if not os.path.exists(dep_scoda):
                dep_scoda = _latest_versioned(scoda_dir, dep_name) or dep_scoda
            if os.path.exists(dep_scoda):
                try:
                    dep_pkg = ScodaPackage(dep_scoda)
                    dep_overlay = os.path.join(scoda_dir, f'{dep_pkg.name}_overlay.db')
                    self._packages[dep_pkg.name] = {
                        'pkg': dep_pkg,
                        'db_path': dep_pkg.db_path,
                        'overlay_path': dep_overlay,
                        'deps': dep_pkg.manifest.get('dependencies', []),
                    }
                except (ValueError, ScodaChecksumError) as e:
                    logger.warning("Skipping dependency '%s': %s", dep_name, e)

        logger.info("Registered package '%s' from %s", name, scoda_path)
        return name

    def register_db(self, name, db_path, overlay_path, extra_dbs=None):
        """Register a raw DB path (for testing / direct DB mode).

        No ScodaPackage wrapping — just stores the paths so get_db() can
        open a connection with overlay and dependency attachments.

        Args:
            name: Package name.
            db_path: Path to the canonical database.
            overlay_path: Path to the overlay database.
            extra_dbs: Optional dict of {alias: path} for dependency databases.
        """
        self._packages[name] = {
            'pkg': None,
            'db_path': db_path,
            'overlay_path': overlay_path,
            'deps': [],
            '_extra_dbs': extra_dbs or {},
        }

    def close_all(self):
        """Close all ScodaPackage instances."""
        for entry in self._packages.values():
            if entry['pkg']:
                entry['pkg'].close()
        self._packages.clear()


def _ensure_overlay_for_package(canonical_db_path, overlay_path):
    """Create overlay DB for a package if it doesn't exist."""
    if os.path.exists(overlay_path):
        return
    logger.info("Creating overlay DB: %s", os.path.basename(overlay_path))

    # Get canonical version
    try:
        conn = sqlite3.connect(canonical_db_path)
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM artifact_metadata WHERE key = 'version'")
        row = cursor.fetchone()
        version = row[0] if row else '1.0.0'
        conn.close()
    except Exception:
        version = '1.0.0'

    conn = sqlite3.connect(overlay_path)
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS overlay_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    """)
    cursor.execute(
        "INSERT OR REPLACE INTO overlay_metadata (key, value) VALUES ('canonical_version', ?)",
        (version,)
    )
    cursor.execute(
        "INSERT OR REPLACE INTO overlay_metadata (key, value) VALUES ('created_at', datetime('now'))"
    )
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_annotations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_type TEXT NOT NULL,
            entity_id INTEGER NOT NULL,
            entity_name TEXT,
            annotation_type TEXT NOT NULL,
            content TEXT NOT NULL,
            author TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
    """)
    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_annotations_entity
            ON user_annotations(entity_type, entity_id)
    """)
    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_annotations_name
            ON user_annotations(entity_name)
    """)
    conn.commit()
    conn.close()


# Module-level default registry (lazy-initialized)
_registry = None


def get_registry():
    """Get the default PackageRegistry (lazy-initialized).

    If the SCODA_PACKAGE_PATH environment variable is set, it is treated as
    a path to a single .scoda file and registered instead of scanning the
    default directory.
    """
    global _registry
    if _registry is None:
        _registry = PackageRegistry()
        env_pkg = os.environ.get('SCODA_PACKAGE_PATH')
        if env_pkg:
            try:
                name = _registry.register_path(env_pkg)
                logger.info("SCODA_PACKAGE_PATH: registered '%s'", name)
            except (FileNotFoundError, ValueError) as e:
                logger.warning("SCODA_PACKAGE_PATH failed: %s", e)
                # Fall through to normal scan
                if getattr(sys, 'frozen', False):
                    scan_dir = os.path.dirname(sys.executable)
                else:
                    scan_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
                _registry.scan(scan_dir)
        else:
            if getattr(sys, 'frozen', False):
                scan_dir = os.path.dirname(sys.executable)
            else:
                scan_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
            _registry.scan(scan_dir)
    return _registry


def register_scoda_path(scoda_path):
    """Convenience function: register a .scoda file and set it as active.

    Creates the default PackageRegistry if needed (without scanning the
    default directory), registers the package, and sets it as the active
    package for get_db().

    Args:
        scoda_path: Path to a .scoda file.

    Returns:
        Package name (str).
    """
    global _registry
    if _registry is None:
        _registry = PackageRegistry()
    name = _registry.register_path(scoda_path)
    set_active_package(name)
    return name


def get_mcp_tools():
    """Get mcp_tools for the active package (or None)."""
    name = get_active_package_name()
    if name:
        return get_registry().get_mcp_tools(name)
    # Legacy mode: check if the module-level _scoda_pkg has mcp_tools
    _resolve_paths()
    if _scoda_pkg:
        return _scoda_pkg.mcp_tools
    return None


def _reset_registry():
    """Reset the default registry (for testing teardown)."""
    global _registry
    if _registry:
        _registry.close_all()
    _registry = None


# ---------------------------------------------------------------------------
# C. Centralized DB access (replaces duplicated logic in 4 files)
# ---------------------------------------------------------------------------

# Module-level paths — resolved once at import time, overridable for testing
_canonical_db = None
_overlay_db = None
_dep_dbs = {}  # {alias: path} — dependency databases to ATTACH
_scoda_pkg = None  # ScodaPackage instance (if using .scoda)
_dep_pkgs = []  # ScodaPackage instances for dependencies (to close on reset)
_active_package_name = None  # GUI/CLI selected package (routes get_db through registry)


def set_active_package(name):
    """Set the active package. GUI/CLI calls this so get_db() uses the registry."""
    global _active_package_name
    _active_package_name = name


def get_active_package_name():
    """Return the currently active package name (or None)."""
    return _active_package_name


def _resolve_dependencies(base_dir):
    """Resolve dependency databases from main package manifest.

    First checks the .scoda manifest for declared dependencies.
    Then, if no 'pc' dependency was found, tries to discover
    paleocore.scoda or paleocore.db alongside the main package
    (covers .db fallback mode and stale .scoda builds).
    """
    global _dep_dbs, _dep_pkgs

    if _scoda_pkg:
        deps = _scoda_pkg.manifest.get('dependencies', [])
        for dep in deps:
            dep_name = dep.get('name')
            alias = dep.get('alias', dep_name)
            required = dep.get('required', True)
            version_constraint = dep.get('version', '')
            if not dep_name:
                continue
            # Try .scoda first (exact name or versioned name-*.scoda), then .db
            dep_scoda = os.path.join(base_dir, f'{dep_name}.scoda')
            if not os.path.exists(dep_scoda):
                # Try versioned pattern: name-version.scoda
                dep_scoda = _latest_versioned(base_dir, dep_name) or dep_scoda
            dep_db = os.path.join(base_dir, f'{dep_name}.db')
            if os.path.exists(dep_scoda):
                try:
                    pkg = ScodaPackage(dep_scoda)
                except ScodaChecksumError as e:
                    if required:
                        raise
                    logger.warning("Optional dependency '%s' checksum failed: %s", dep_name, e)
                    continue
                # Version check
                if version_constraint and not _check_version_constraint(pkg.version, version_constraint):
                    if required:
                        raise ScodaDependencyError(
                            f"Dependency '{dep_name}' version {pkg.version} "
                            f"does not satisfy '{version_constraint}'")
                    logger.warning("Optional dependency '%s' version %s does not satisfy '%s', skipping",
                                   dep_name, pkg.version, version_constraint)
                    pkg.close()
                    continue
                _dep_pkgs.append(pkg)
                _dep_dbs[alias] = pkg.db_path
            elif os.path.exists(dep_db):
                _dep_dbs[alias] = dep_db
            elif required:
                raise ScodaDependencyError(
                    f"Required dependency '{dep_name}' not found")
            else:
                logger.warning("Optional dependency '%s' not found, skipping", dep_name)

    # Fallback: auto-discover paleocore if 'pc' alias not yet resolved
    if 'pc' not in _dep_dbs:
        # Try exact name first, then versioned pattern, then .db
        pc_scoda = os.path.join(base_dir, 'paleocore.scoda')
        if not os.path.exists(pc_scoda):
            pc_scoda = _latest_versioned(base_dir, 'paleocore') or pc_scoda
        pc_db = os.path.join(base_dir, 'paleocore.db')

        if os.path.exists(pc_scoda):
            pkg = ScodaPackage(pc_scoda)
            _dep_pkgs.append(pkg)
            _dep_dbs['pc'] = pkg.db_path
            logger.info("Auto-discovered dependency: pc=%s",
                        os.path.basename(pc_scoda))
        elif os.path.exists(pc_db):
            _dep_dbs['pc'] = pc_db
            logger.info("Auto-discovered dependency: pc=%s",
                        os.path.basename(pc_db))


def _resolve_paths():
    """Resolve canonical DB, overlay DB, and dependency DB paths.

    Priority:
      1. If _set_paths_for_testing() was called, use those paths.
      2. SCODA_DB_PATH environment variable (for testing/CI).
      3. Frozen mode (PyInstaller): look for .scoda next to executable, fallback to bundled .db.
      4. Dev mode: look for .scoda in project root, fallback to .db.
    """
    global _canonical_db, _overlay_db, _scoda_pkg

    if _canonical_db is not None:
        return  # already resolved (or set by testing)

    # Check environment variable override (for testing/CI)
    env_db = os.environ.get('SCODA_DB_PATH')
    if env_db:
        _canonical_db = os.path.abspath(env_db)
        name = os.path.splitext(os.path.basename(_canonical_db))[0]
        _overlay_db = os.path.join(os.path.dirname(_canonical_db), f'{name}_overlay.db')
        _resolve_dependencies(os.path.dirname(_canonical_db))
        return

    if getattr(sys, 'frozen', False):
        base_dir = os.path.dirname(sys.executable)
        logger.debug("Frozen mode, base_dir=%s", base_dir)
    else:
        # Development mode — project root is two levels up from core/scoda_engine_core/
        base_dir = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
        logger.debug("Dev mode, base_dir=%s", base_dir)

    # Find first .scoda file
    scoda_files = sorted(glob_mod.glob(os.path.join(base_dir, '*.scoda')))
    if scoda_files:
        scoda_path = scoda_files[0]
        _scoda_pkg = ScodaPackage(scoda_path)
        _canonical_db = _scoda_pkg.db_path
        name = _scoda_pkg.name  # use manifest name, not filename (supports versioned filenames)
        _overlay_db = os.path.join(base_dir, f'{name}_overlay.db')
    else:
        # Fallback: find first .db file
        db_files = sorted(glob_mod.glob(os.path.join(base_dir, '*.db')))
        db_files = [f for f in db_files if not f.endswith('_overlay.db')]
        if db_files:
            _canonical_db = db_files[0]
            name = os.path.splitext(os.path.basename(db_files[0]))[0]
            _overlay_db = os.path.join(base_dir, f'{name}_overlay.db')
            logger.debug("Fallback to .db file: %s", os.path.basename(_canonical_db))
        elif getattr(sys, 'frozen', False):
            # Last resort: bundled DB inside PyInstaller bundle
            _canonical_db = os.path.join(sys._MEIPASS, 'data.db')
            _overlay_db = os.path.join(base_dir, 'data_overlay.db')
        else:
            _canonical_db = os.path.join(base_dir, 'data.db')
            _overlay_db = os.path.join(base_dir, 'data_overlay.db')

    logger.info("Resolved DB: canonical=%s, overlay=%s",
                os.path.basename(_canonical_db), os.path.basename(_overlay_db))
    _resolve_dependencies(base_dir)


def _set_paths_for_testing(canonical_path, overlay_path, extra_dbs=None):
    """Override DB paths for testing. Call before any get_db().

    Also registers the DB in the default PackageRegistry under the name
    ``"test"`` so that the multi-package router (``/api/{package}/...``)
    can resolve it.

    Args:
        canonical_path: Path to the main database.
        overlay_path: Path to the overlay database.
        extra_dbs: Optional dict of {alias: path} for dependency databases.
    """
    global _canonical_db, _overlay_db, _dep_dbs, _scoda_pkg, _dep_pkgs, _active_package_name, _registry
    _active_package_name = None  # tests use direct paths, not registry
    _canonical_db = canonical_path
    _overlay_db = overlay_path
    _dep_dbs = extra_dbs or {}
    _scoda_pkg = None
    _dep_pkgs = []
    # Register in registry for multi-package router
    if _registry is None:
        _registry = PackageRegistry()
    _registry.register_db('test', canonical_path, overlay_path, extra_dbs or {})


def _reset_paths():
    """Reset resolved paths (for testing teardown)."""
    global _canonical_db, _overlay_db, _dep_dbs, _scoda_pkg, _dep_pkgs, _active_package_name
    if _scoda_pkg:
        _scoda_pkg.close()
    for pkg in _dep_pkgs:
        pkg.close()
    _canonical_db = None
    _overlay_db = None
    _dep_dbs = {}
    _scoda_pkg = None
    _dep_pkgs = []
    _active_package_name = None
    _reset_registry()


def get_canonical_db_path():
    """Return the resolved canonical DB path."""
    _resolve_paths()
    return _canonical_db


def get_overlay_db_path():
    """Return the resolved overlay DB path."""
    _resolve_paths()
    return _overlay_db


def ensure_overlay_db():
    """Create overlay DB if it doesn't exist."""
    _resolve_paths()

    if os.path.exists(_overlay_db):
        return
    logger.info("Creating overlay DB: %s", os.path.basename(_overlay_db))

    # Get canonical version
    try:
        conn = sqlite3.connect(_canonical_db)
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM artifact_metadata WHERE key = 'version'")
        row = cursor.fetchone()
        version = row[0] if row else '1.0.0'
        conn.close()
    except Exception:
        version = '1.0.0'

    # Create overlay DB
    conn = sqlite3.connect(_overlay_db)
    cursor = conn.cursor()

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS overlay_metadata (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
    """)

    cursor.execute(
        "INSERT OR REPLACE INTO overlay_metadata (key, value) VALUES ('canonical_version', ?)",
        (version,)
    )
    cursor.execute(
        "INSERT OR REPLACE INTO overlay_metadata (key, value) VALUES ('created_at', datetime('now'))"
    )

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_annotations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            entity_type TEXT NOT NULL,
            entity_id INTEGER NOT NULL,
            entity_name TEXT,
            annotation_type TEXT NOT NULL,
            content TEXT NOT NULL,
            author TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now'))
        )
    """)

    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_annotations_entity
            ON user_annotations(entity_type, entity_id)
    """)

    cursor.execute("""
        CREATE INDEX IF NOT EXISTS idx_annotations_name
            ON user_annotations(entity_name)
    """)

    conn.commit()
    conn.close()


def get_db():
    """Get database connection with overlay and dependencies attached.

    Returns a sqlite3.Connection with row_factory=sqlite3.Row.

    When _active_package_name is set (by GUI/CLI), the connection is obtained
    from the PackageRegistry instead of the legacy path resolution.

    Attached databases:
      - overlay: user annotations (read/write)
      - Dependencies defined in manifest (read-only, optional)
    """
    # Active package mode (GUI/CLI selected a package)
    if _active_package_name is not None:
        return get_registry().get_db(_active_package_name)

    # Legacy mode (direct path resolution)
    _resolve_paths()
    ensure_overlay_db()

    conn = sqlite3.connect(_canonical_db)
    conn.row_factory = sqlite3.Row
    conn.execute(f"ATTACH DATABASE '{_overlay_db}' AS overlay")

    # Attach dependency databases
    for alias, dep_path in _dep_dbs.items():
        if os.path.exists(dep_path):
            conn.execute(f"ATTACH DATABASE '{dep_path}' AS {alias}")

    return conn


def get_scoda_info():
    """Return package info dict for GUI display.

    Returns:
        dict with keys: source_type ('scoda' or 'db'), canonical_path, overlay_path,
              dep_dbs, and optionally: version, name, record_count, checksum.
    """
    _resolve_paths()

    info = {
        'canonical_path': _canonical_db,
        'overlay_path': _overlay_db,
        'dep_dbs': dict(_dep_dbs),
        'canonical_exists': os.path.exists(_canonical_db),
        'overlay_exists': os.path.exists(_overlay_db),
    }

    if _scoda_pkg:
        info['source_type'] = 'scoda'
        info['scoda_path'] = _scoda_pkg.scoda_path
        info['version'] = _scoda_pkg.version
        info['name'] = _scoda_pkg.name
        info['title'] = _scoda_pkg.title
        info['record_count'] = _scoda_pkg.record_count
    else:
        info['source_type'] = 'db'
        info['scoda_path'] = None

    return info


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

import re as _re


def _parse_semver(version_str):
    """Parse a SemVer string into (major, minor, patch) tuple.

    Supports: "1.2.3", "1.2", "1", and strips pre-release suffixes like "-alpha".
    Raises ValueError on invalid input.
    """
    if not version_str or not isinstance(version_str, str):
        raise ValueError(f"Invalid version string: {version_str!r}")
    # Strip pre-release suffix (e.g. "-alpha", "-rc.1")
    base = version_str.split('-')[0].strip()
    parts = base.split('.')
    if not parts or not all(p.isdigit() for p in parts):
        raise ValueError(f"Invalid version string: {version_str!r}")
    major = int(parts[0])
    minor = int(parts[1]) if len(parts) > 1 else 0
    patch = int(parts[2]) if len(parts) > 2 else 0
    return (major, minor, patch)


def _check_version_constraint(actual_version, constraint_str):
    """Check if actual_version satisfies a version constraint string.

    Supported operators: >=, >, <=, <, ==, !=
    Comma-separated AND: ">=0.1.1,<0.2.0"
    Empty/None → True (no constraint).
    Plain version "0.1.1" → treated as "==0.1.1" (backward compat).
    """
    if not constraint_str:
        return True

    actual = _parse_semver(actual_version)

    _OP_RE = _re.compile(r'^(>=|>|<=|<|==|!=)(.+)$')
    _OPS = {
        '>=': lambda a, b: a >= b,
        '>':  lambda a, b: a > b,
        '<=': lambda a, b: a <= b,
        '<':  lambda a, b: a < b,
        '==': lambda a, b: a == b,
        '!=': lambda a, b: a != b,
    }

    for part in constraint_str.split(','):
        part = part.strip()
        if not part:
            continue
        m = _OP_RE.match(part)
        if m:
            op_str, ver_str = m.group(1), m.group(2)
        else:
            # Plain version string → treat as ==
            op_str, ver_str = '==', part
        target = _parse_semver(ver_str)
        if not _OPS[op_str](actual, target):
            return False
    return True


def _sha256_file(file_path):
    """Calculate SHA-256 of a file."""
    sha256 = hashlib.sha256()
    with open(file_path, 'rb') as f:
        while True:
            chunk = f.read(8192)
            if not chunk:
                break
            sha256.update(chunk)
    return sha256.hexdigest()

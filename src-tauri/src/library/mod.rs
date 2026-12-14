//! The Library core: lifecycle (fresh creation, intact-library validation)
//! here, and the pack and sticker operations in the submodules.
//!
//! A Library is an app-managed folder containing the SQLite database
//! (`library.db`) and one folder per pack, named after the pack's Short Name
//! (SPEC §3).
//!
//! - `schema`: domain row types and loaders.
//! - `packs`: pack lifecycle, Title / Short Name rules, folder renames.
//! - `stickers`: sticker operations, warnings, and Send to pack.
//! - `files`: order-encoded names and the crash-safe rename engine.
//! - `desync`: opening a pack and detecting Missing stickers.
//!
//! v1 rules (SPEC §3): re-pointing expects an INTACT Library (database
//! included); a fresh Library can be created in a new or empty folder; an
//! older Library's database is upgraded to the current schema when opened;
//! there is NO reconstruction of metadata from orphaned image files and NO
//! automatic moving of a Library. This module is free of Tauri types so it
//! can be unit-tested.

pub mod desync;
pub mod files;
pub mod packs;
pub mod schema;
pub mod stickers;
#[cfg(test)]
mod fixture_tests;
#[cfg(test)]
pub(crate) mod test_images;
#[cfg(all(test, any(windows, target_os = "macos")))]
mod platform_tests;

use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{Connection, OpenFlags};

use crate::db;

/// Database file name inside the Library folder.
pub const DB_FILE_NAME: &str = "library.db";

pub fn db_path(library_dir: &Path) -> PathBuf {
    library_dir.join(DB_FILE_NAME)
}

/// Validate that `dir` is an intact Library: an existing folder containing
/// the database file with our bootstrap schema, identified by the
/// `meta.schema_kind` marker (table names alone are generic and could belong
/// to any app's database). Used before re-pointing and when reporting status.
/// First lets SQLite recover a hot journal left by a crash (SPM-129), so this
/// is not strictly read-only: it can roll the database back to its last
/// committed state.
pub fn validate_intact(dir: &Path) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!("{} is not an existing folder", dir.display()));
    }
    let db_file = db_path(dir);
    if !db_file.is_file() {
        return Err(format!(
            "{} does not contain {DB_FILE_NAME}. Re-pointing expects an intact Library \
             (database included); reconstructing a Library from orphaned files is not supported.",
            dir.display()
        ));
    }
    // A crash mid-commit can leave a hot journal that only a read-write
    // connection can roll back (SPM-129); do that before the read-only open.
    db::recover_hot_journal(&db_file);
    let conn = db::open_readonly(&db_file)?;
    let bootstrap_present = db::table_exists(&conn, "schema_migrations")?
        && db::table_exists(&conn, "meta")?
        && db::meta_value(&conn, "schema_kind")?.as_deref() == Some(db::SCHEMA_KIND);
    if !bootstrap_present {
        return Err(format!(
            "{} contains a database, but it is not a Stickerpack Maker Library \
             (missing or unrecognized bootstrap schema)",
            db_file.display()
        ));
    }
    Ok(())
}

/// Create a fresh Library: folder + database + all migrations.
/// `dir` must not exist yet, or be an existing EMPTY folder.
pub fn create_fresh(dir: &Path) -> Result<(), String> {
    if dir.exists() {
        if !dir.is_dir() {
            return Err(format!("{} is not a folder", dir.display()));
        }
        let mut entries =
            fs::read_dir(dir).map_err(|e| format!("cannot read {}: {e}", dir.display()))?;
        if entries.next().is_some() {
            return Err(format!(
                "{} is not empty. A fresh Library requires an empty folder; moving or \
                 reconstructing an existing Library is not supported in v1.",
                dir.display()
            ));
        }
    } else {
        fs::create_dir_all(dir).map_err(|e| format!("cannot create {}: {e}", dir.display()))?;
    }
    db::create_and_migrate(&db_path(dir))
}

/// Open an existing Library for read-write use. Validates intactness first,
/// enables foreign keys (cascade deletes), and upgrades a database made by
/// an older build by applying the migrations it lacks, in one transaction
/// (owner decision 2026-11-21, SPEC §3). A current database is not touched.
pub fn open(library_dir: &Path) -> Result<Connection, String> {
    validate_intact(library_dir)?;
    let mut conn = Connection::open_with_flags(db_path(library_dir), OpenFlags::SQLITE_OPEN_READ_WRITE)
        .map_err(|e| format!("cannot open database {}: {e}", db_path(library_dir).display()))?;
    conn.execute_batch("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;")
        .map_err(|e| format!("cannot configure database connection: {e}"))?;
    if !db::is_current(&conn)? {
        db::migrate(&mut conn)?;
    }
    Ok(conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_returns_writable_connection_with_foreign_keys_on() {
        let root = tempfile::tempdir().unwrap();
        create_fresh(root.path()).unwrap();
        let conn = open(root.path()).unwrap();
        conn.execute_batch(
            "INSERT INTO packs (id, title, short_name) VALUES (1, 'T', 't');
             INSERT INTO stickers (pack_id, position, file_name, format)
                 VALUES (1, 1, '001.png', 'png');",
        )
        .unwrap();
        // Deleting a pack cascades to its stickers only with foreign_keys ON.
        conn.execute("DELETE FROM packs WHERE id = 1", []).unwrap();
        let n: i64 = conn
            .query_row("SELECT COUNT(*) FROM stickers", [], |r| r.get(0))
            .unwrap();
        assert_eq!(n, 0);
    }

    /// A Library as the SPM-1 build made it: the bootstrap migration only.
    fn bootstrap_only_library(dir: &Path) {
        let mut conn = Connection::open(db_path(dir)).unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_migrations (
                 version    INTEGER PRIMARY KEY,
                 name       TEXT NOT NULL,
                 applied_at TEXT NOT NULL DEFAULT (datetime('now'))
             );",
        )
        .unwrap();
        let tx = conn.transaction().unwrap();
        tx.execute_batch(include_str!("../../migrations/0001_init.sql")).unwrap();
        tx.execute("INSERT INTO schema_migrations (version, name) VALUES (1, '0001_init')", []).unwrap();
        tx.commit().unwrap();
    }

    #[test]
    fn open_upgrades_an_older_library_to_the_current_schema() {
        let root = tempfile::tempdir().unwrap();
        bootstrap_only_library(root.path());
        // Before the fix this listed with "no such table: stickers".
        let mut conn = open(root.path()).unwrap();
        assert!(db::is_current(&conn).unwrap());
        assert!(packs::pack_summaries(&conn).unwrap().is_empty());
        let pack = packs::create_pack(&mut conn, root.path(), "Cats", None).unwrap();
        assert_eq!(packs::pack_summaries(&conn).unwrap()[0].pack.id, pack.id);
        // Opening again finds it current and changes nothing.
        drop(conn);
        let conn = open(root.path()).unwrap();
        assert_eq!(packs::pack_summaries(&conn).unwrap().len(), 1);
    }

    #[test]
    fn upgrading_a_library_from_before_pack_order_backfills_it_newest_first() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        // A Library as the build before SPM-25 left it: migrations 1 and 2 only.
        fs::create_dir_all(dir).unwrap();
        let mut conn = rusqlite::Connection::open(db_path(dir)).unwrap();
        conn.execute_batch(
            "CREATE TABLE schema_migrations (
                 version INTEGER PRIMARY KEY, name TEXT NOT NULL,
                 applied_at TEXT NOT NULL DEFAULT (datetime('now')));",
        )
        .unwrap();
        let tx = conn.transaction().unwrap();
        for (version, name, sql) in [
            (1, "0001_init", include_str!("../../migrations/0001_init.sql")),
            (2, "0002_domain", include_str!("../../migrations/0002_domain.sql")),
        ] {
            tx.execute_batch(sql).unwrap();
            tx.execute("INSERT INTO schema_migrations (version, name) VALUES (?1, ?2)", [&version.to_string(), name]).unwrap();
        }
        tx.execute_batch(
            "INSERT INTO packs (id, title, short_name) VALUES (1, 'One', 'one'), (2, 'Two', 'two'), (5, 'Five', 'five');
             INSERT INTO stickers (pack_id, position, file_name, format, emoji_string)
                 VALUES (2, 1, '001.png', 'png', 'x');",
        )
        .unwrap();
        tx.commit().unwrap();
        drop(conn);
        for name in ["one", "two", "five"] {
            fs::create_dir(dir.join(name)).unwrap();
        }

        let mut conn = open(dir).unwrap();
        assert!(db::is_current(&conn).unwrap());
        // Existing packs keep their rows and stickers; the list reads newest first.
        let list = packs::pack_summaries(&conn).unwrap();
        assert_eq!(
            list.iter().map(|p| (p.pack.short_name.as_str(), p.sticker_count)).collect::<Vec<_>>(),
            [("five", 0), ("two", 1), ("one", 0)]
        );
        // A new pack still goes on top of the backfilled order.
        packs::create_pack(&mut conn, dir, "Six", None).unwrap();
        assert_eq!(packs::pack_summaries(&conn).unwrap()[0].pack.title, "Six");
    }

    #[test]
    fn a_fresh_library_has_the_pack_order_column() {
        let root = tempfile::tempdir().unwrap();
        create_fresh(root.path()).unwrap();
        let conn = open(root.path()).unwrap();
        assert!(conn.prepare("SELECT sort_order FROM packs").is_ok());
    }

    #[test]
    fn open_rejects_folder_without_library() {
        let root = tempfile::tempdir().unwrap();
        assert!(open(root.path()).is_err());
    }

    #[test]
    fn fresh_library_in_new_folder() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("Stickerpack Library");
        create_fresh(&dir).unwrap();
        assert!(db_path(&dir).is_file());
        validate_intact(&dir).unwrap();
    }

    #[test]
    fn fresh_library_in_existing_empty_folder() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("empty");
        fs::create_dir(&dir).unwrap();
        create_fresh(&dir).unwrap();
        validate_intact(&dir).unwrap();
    }

    #[test]
    fn fresh_library_refuses_non_empty_folder() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("orphan.png"), b"not a real image").unwrap();
        let err = create_fresh(root.path()).unwrap_err();
        assert!(err.contains("not empty"));
        assert!(!db_path(root.path()).exists());
    }

    #[test]
    fn fresh_library_refuses_existing_library() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("lib");
        create_fresh(&dir).unwrap();
        assert!(create_fresh(&dir).is_err());
    }

    #[test]
    fn validate_rejects_folder_without_database() {
        let root = tempfile::tempdir().unwrap();
        let err = validate_intact(root.path()).unwrap_err();
        assert!(err.contains(DB_FILE_NAME));
    }

    #[test]
    fn validate_rejects_missing_folder() {
        let root = tempfile::tempdir().unwrap();
        assert!(validate_intact(&root.path().join("nope")).is_err());
    }

    #[test]
    fn validate_rejects_foreign_database() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("foreign");
        fs::create_dir(&dir).unwrap();
        // A valid SQLite database that is not one of our Libraries.
        let conn = rusqlite::Connection::open(db_path(&dir)).unwrap();
        conn.execute_batch("CREATE TABLE something_else (id INTEGER);")
            .unwrap();
        drop(conn);
        let err = validate_intact(&dir).unwrap_err();
        assert!(err.contains("not a Stickerpack Maker Library"));
    }

    #[test]
    fn validate_rejects_foreign_database_with_generic_tables() {
        // A foreign SQLite DB that happens to use our table names but lacks
        // the schema_kind marker (or carries a different one) is NOT a Library.
        for marker_sql in [
            "",
            "INSERT INTO meta (key, value) VALUES ('schema_kind', 'some-other-app');",
        ] {
            let root = tempfile::tempdir().unwrap();
            let dir = root.path().join("foreign-generic");
            fs::create_dir(&dir).unwrap();
            let conn = rusqlite::Connection::open(db_path(&dir)).unwrap();
            conn.execute_batch(&format!(
                "CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT);
                 CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY);
                 {marker_sql}"
            ))
            .unwrap();
            drop(conn);
            let err = validate_intact(&dir).unwrap_err();
            assert!(err.contains("not a Stickerpack Maker Library"));
        }
    }

    const HOT_JOURNAL_CHILD_DIR: &str = "SPM_HOT_JOURNAL_CHILD_DIR";
    const HOT_JOURNAL_CHILD_EXIT: i32 = 3;

    /// Child half of the hot-journal tests: runs only when the parent test
    /// re-executes this binary with `HOT_JOURNAL_CHILD_DIR` set. Starts a
    /// transaction big enough to spill the page cache (so SQLite writes the
    /// rollback journal and the database file), then exits before commit
    /// (`exit` skips Drop, so the connection is never closed and the journal
    /// stays hot; unlike `abort` it writes no macOS crash report).
    #[test]
    fn hot_journal_child_dies_mid_transaction() {
        let Some(dir) = std::env::var_os(HOT_JOURNAL_CHILD_DIR) else {
            return;
        };
        let conn = Connection::open(db_path(Path::new(&dir))).unwrap();
        conn.execute_batch("PRAGMA cache_size = 10; BEGIN;").unwrap();
        for _ in 0..200 {
            conn.execute("INSERT INTO scratch (b) VALUES (zeroblob(4000))", [])
                .unwrap();
        }
        std::process::exit(HOT_JOURNAL_CHILD_EXIT);
    }

    /// A Library with one committed scratch row, then a child process killed
    /// mid-transaction, leaving a hot `library.db-journal`.
    fn library_with_hot_journal() -> tempfile::TempDir {
        let root = tempfile::tempdir().unwrap();
        create_fresh(root.path()).unwrap();
        let conn = Connection::open(db_path(root.path())).unwrap();
        conn.execute_batch(
            "CREATE TABLE scratch (b BLOB);
             INSERT INTO scratch (b) VALUES (zeroblob(10));",
        )
        .unwrap();
        drop(conn);
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "library::tests::hot_journal_child_dies_mid_transaction",
                "--nocapture",
            ])
            .env(HOT_JOURNAL_CHILD_DIR, root.path())
            .output()
            .unwrap();
        assert_eq!(
            out.status.code(),
            Some(HOT_JOURNAL_CHILD_EXIT),
            "the child must exit mid-transaction (not panic, not run zero tests)\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let journal = root.path().join("library.db-journal");
        assert!(
            journal.metadata().map(|m| m.len() > 0).unwrap_or(false),
            "the killed child must leave a non-empty journal\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        // The premise of SPM-129: a read-only connection cannot use it.
        assert!(db::open_readonly(&db_path(root.path()))
            .and_then(|c| db::meta_value(&c, "schema_kind"))
            .is_err());
        root
    }

    fn scratch_rows(conn: &Connection) -> i64 {
        conn.query_row("SELECT COUNT(*) FROM scratch", [], |r| r.get(0)).unwrap()
    }

    #[test]
    fn validate_and_open_recover_a_hot_journal_left_by_a_crash() {
        let root = library_with_hot_journal();
        validate_intact(root.path()).unwrap();
        assert!(!root.path().join("library.db-journal").exists());
        let conn = open(root.path()).unwrap();
        // Back at the last commit: the killed transaction is gone.
        assert_eq!(scratch_rows(&conn), 1);

        // And through open() alone, from a fresh crash.
        drop(conn);
        let root = library_with_hot_journal();
        let conn = open(root.path()).unwrap();
        assert!(!root.path().join("library.db-journal").exists());
        assert_eq!(scratch_rows(&conn), 1);
    }

    #[test]
    fn a_journal_that_is_not_hot_is_left_to_sqlite() {
        // A zeroed journal header is not hot: the database stays valid.
        let root = tempfile::tempdir().unwrap();
        create_fresh(root.path()).unwrap();
        fs::write(root.path().join("library.db-journal"), [0u8; 512]).unwrap();
        validate_intact(root.path()).unwrap();
        drop(open(root.path()).unwrap());
    }

    #[test]
    fn a_missing_database_is_still_reported_and_never_created() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join("library.db-journal"), [1u8; 512]).unwrap();
        let err = validate_intact(root.path()).unwrap_err();
        assert!(err.contains(DB_FILE_NAME));
        assert!(!db_path(root.path()).exists());
    }

    #[cfg(unix)]
    #[test]
    fn a_hot_journal_on_a_read_only_library_keeps_the_old_error() {
        use std::os::unix::fs::PermissionsExt;
        let root = library_with_hot_journal();
        struct Restore(std::path::PathBuf);
        impl Drop for Restore {
            fn drop(&mut self) {
                let _ = fs::set_permissions(&self.0, fs::Permissions::from_mode(0o755));
                for name in ["library.db", "library.db-journal"] {
                    let _ = fs::set_permissions(self.0.join(name), fs::Permissions::from_mode(0o644));
                }
            }
        }
        let _restore = Restore(root.path().to_path_buf());
        for name in ["library.db", "library.db-journal"] {
            fs::set_permissions(root.path().join(name), fs::Permissions::from_mode(0o444)).unwrap();
        }
        fs::set_permissions(root.path(), fs::Permissions::from_mode(0o555)).unwrap();
        // Root (and some CI sandboxes) ignores the permission bits.
        let writable = fs::OpenOptions::new().append(true).open(db_path(root.path())).is_ok();
        let result = validate_intact(root.path());
        let journal_kept = root.path().join("library.db-journal").exists();
        if writable {
            return;
        }
        let err = result.unwrap_err();
        assert_eq!(
            err,
            "cannot inspect database schema: attempt to write a readonly database"
        );
        assert!(journal_kept, "the journal must never be deleted by hand");
    }

    #[test]
    fn validate_rejects_garbage_database_file() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("garbage");
        fs::create_dir(&dir).unwrap();
        fs::write(db_path(&dir), b"this is not sqlite").unwrap();
        assert!(validate_intact(&dir).is_err());
    }
}
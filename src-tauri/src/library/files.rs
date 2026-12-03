//! Order-encoded filenames (ADR-0003) and the crash-safe rename engine
//! (ADR-0004).
//!
//! The DB commit is the single decision point: one transaction writes the
//! journal row (the plan) plus the final row state, THEN files move —
//! phase 1 vacates originals into deterministic temps, phase 2 places
//! finals (or unlinks deletes). Recovery on pack open/refresh replays the
//! journal idempotently (roll-forward); with no journal, stray temps are
//! pre-commit leftovers and are swept. See ADR-0004 for the crash windows.

use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};

use super::schema::Format;

/// Reserved prefix for every temporary file the core creates inside a pack
/// folder. Dot-prefixed temps never sort into the `001.png…` sequence the
/// owner drags into @Stickers, and the app never treats them as stickers.
pub const TEMP_PREFIX: &str = ".spm-tmp-";

/// Order-encoded sticker file name: three-digit zero-padded position plus
/// the actual format extension (`001.png`, `002.webp`, … ADR-0003).
pub fn sticker_file_name(position: i64, format: Format) -> String {
    format!("{position:03}.{}", format.as_str())
}

/// Unnumbered thumbnail file name; never sorts into the sticker sequence.
pub fn thumbnail_file_name(format: Format) -> String {
    format!("thumbnail.{}", format.as_str())
}

/// True for reserved temp names (staged copies and engine temps).
pub fn is_temp(name: &str) -> bool {
    name.starts_with(TEMP_PREFIX)
}

/// One step of a rename plan: the file currently named `from` becomes `to`,
/// or is deleted when `to` is None. `from` may be a staged temp name (a
/// pre-commit copy being adopted into the pack).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Step {
    pub from: String,
    pub to: Option<String>,
}

impl Step {
    pub fn rename(from: impl Into<String>, to: impl Into<String>) -> Self {
        Step { from: from.into(), to: Some(to.into()) }
    }

    pub fn delete(name: impl Into<String>) -> Self {
        Step { from: name.into(), to: None }
    }
}

/// Deterministic engine temp for plan step `index`. Deterministic names make
/// recovery trivial: the journal says exactly which temp belongs to which
/// step, and a replay never collides with itself.
fn temp_name(index: usize) -> String {
    format!("{TEMP_PREFIX}{index}")
}

static STAGE_SEQ: AtomicU64 = AtomicU64::new(0);

/// Stage a pre-commit copy of `source` into the pack folder under a unique
/// reserved temp name, byte-verified (SPEC §5 Send-to-pack phase 1). Nothing
/// in the DB references it until the plan commits; on failure or rollback
/// the caller removes it via `remove_names`.
pub fn stage_copy(pack_dir: &Path, source: &Path) -> Result<String, String> {
    let seq = STAGE_SEQ.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let name = format!("{TEMP_PREFIX}add-{nanos}-{seq}");
    copy_verified(source, &pack_dir.join(&name))?;
    Ok(name)
}

/// Copy a file and verify the copy byte-for-byte (sticker files are at
/// most `limits::STICKER_MAX_KB`, so a full comparison is cheap). Removes the failed copy.
pub fn copy_verified(source: &Path, dest: &Path) -> Result<(), String> {
    #[cfg(test)]
    fault::before_copy(source, dest)?;
    fs::copy(source, dest)
        .map_err(|e| format!("cannot copy {} to {}: {e}", source.display(), dest.display()))?;
    #[cfg(test)]
    fault::after_copy(dest);
    let original = fs::read(source)
        .map_err(|e| format!("cannot read {}: {e}", source.display()))?;
    let copied = fs::read(dest)
        .map_err(|e| format!("cannot read back copy {}: {e}", dest.display()))?;
    if original != copied {
        let _ = fs::remove_file(dest);
        return Err(format!("copy verification failed for {}", dest.display()));
    }
    Ok(())
}

/// Best-effort removal of several names (staged-copy rollback): attempts
/// every name, ignores already-absent ones, reports the first real error.
pub fn remove_names(pack_dir: &Path, names: &[String]) -> Result<(), String> {
    let mut first_error = None;
    for name in names {
        match fs::remove_file(pack_dir.join(name)) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => {
                if first_error.is_none() {
                    first_error = Some(format!("cannot remove {}: {e}", pack_dir.join(name).display()));
                }
            }
        }
    }
    match first_error {
        Some(e) => Err(e),
        None => Ok(()),
    }
}

/// A pending journal: its plan, and whether phase 1 (vacate) is confirmed
/// complete (the `phase` column is 1).
fn load_journal(conn: &Connection, pack_id: i64) -> Result<Option<(Vec<Step>, bool)>, String> {
    let row: Option<(String, i64)> = conn
        .query_row(
            "SELECT plan, phase FROM rename_journal WHERE pack_id = ?1",
            params![pack_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| format!("cannot read rename journal of pack {pack_id}: {e}"))?;
    match row {
        None => Ok(None),
        Some((json, phase)) => serde_json::from_str(&json)
            .map(|steps| Some((steps, phase != 0)))
            .map_err(|e| format!("rename journal of pack {pack_id} is corrupt: {e}")),
    }
}

/// True when a committed rename plan for the pack is still pending (its
/// file moves will be rolled forward by `recover`). Callers use it to tell
/// a pre-commit failure (nothing changed; staged copies may be discarded)
/// from a post-commit one (the operation stands and will complete).
pub fn has_pending_plan(conn: &Connection, pack_id: i64) -> Result<bool, String> {
    Ok(load_journal(conn, pack_id)?.is_some())
}

fn clear_journal(conn: &Connection, pack_id: i64) -> Result<(), String> {
    conn.execute(
        "DELETE FROM rename_journal WHERE pack_id = ?1",
        params![pack_id],
    )
    .map_err(|e| format!("cannot clear rename journal of pack {pack_id}: {e}"))?;
    Ok(())
}

/// Delete leftover temp files when no journal exists: they can only be
/// remnants of a crash during pre-commit staging, which no committed state
/// references (ADR-0004).
fn sweep_stray_temps(pack_dir: &Path) -> Result<(), String> {
    let entries = fs::read_dir(pack_dir)
        .map_err(|e| format!("cannot read pack folder {}: {e}", pack_dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("cannot read pack folder entry: {e}"))?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if is_temp(&name) {
            fs::remove_file(entry.path())
                .map_err(|e| format!("cannot remove leftover temp {}: {e}", entry.path().display()))?;
        }
    }
    Ok(())
}

fn tampered(path: &Path) -> String {
    format!(
        "rename recovery found conflicting files at {}; the pack folder was modified outside the app",
        path.display()
    )
}

/// Phase boundaries where a crash can be simulated in tests.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum FaultPoint {
    AfterCommit,
    AfterPhase1,
    AfterPhase1Marked,
    Phase2Step(usize),
    BeforeJournalCleanup,
}

/// The fault callback production code passes: a no-op unless the `e2e-seams`
/// feature is on, when the e2e suite can instead kill the process at a given
/// fault point (tests/real-app, SPM-110) — exactly what a crash between the
/// phases would do, leaving the committed journal for `recover` (ADR-0004).
/// The fault point is passed TYPED; the seam owns the directive file's
/// Debug-name format.
pub(crate) fn production_fault(point: FaultPoint) -> Result<(), String> {
    #[cfg(feature = "e2e-seams")]
    crate::e2e_seams::maybe_crash_at(point);
    #[cfg(not(feature = "e2e-seams"))]
    let _ = point;
    Ok(())
}

/// Apply a rename plan to one pack: commit the journal + row mutations, then
/// move files in two phases. `mutate` runs inside the commit transaction and
/// must bring the rows to the plan's final state (renumber via vacate-then-
/// assign; SQLite cannot defer composite UNIQUE). A pending journal from an
/// interrupted operation is rolled forward first; stray temps are NOT swept
/// here, so copies the caller staged for this plan survive.
pub fn apply_plan(
    conn: &mut Connection,
    pack_dir: &Path,
    pack_id: i64,
    steps: &[Step],
    mutate: impl FnOnce(&Transaction) -> Result<(), String>,
) -> Result<(), String> {
    apply_plan_with_fault(conn, pack_dir, pack_id, steps, mutate, &production_fault)
}

/// Crash-simulation seam (tests only in spirit): `fault` is invoked at each
/// phase boundary and may abort the engine, leaving the committed journal
/// for `recover` to roll forward — exactly what a process death would do.
pub(crate) fn apply_plan_with_fault(
    conn: &mut Connection,
    pack_dir: &Path,
    pack_id: i64,
    steps: &[Step],
    mutate: impl FnOnce(&Transaction) -> Result<(), String>,
    fault: &dyn Fn(FaultPoint) -> Result<(), String>,
) -> Result<(), String> {
    roll_forward(conn, pack_dir, pack_id)?;

    if steps.is_empty() {
        let tx = conn
            .transaction()
            .map_err(|e| format!("cannot start transaction: {e}"))?;
        mutate(&tx)?;
        tx.commit().map_err(|e| format!("cannot commit: {e}"))?;
        return Ok(());
    }

    // Pre-commit guard: a target name the plan does not vacate must be free.
    // A file the owner put there would make phase 2 fail as `tampered` after
    // the commit, on every later recovery too, wedging the pack.
    for step in steps {
        let Some(to) = &step.to else { continue };
        let vacated = steps.iter().any(|other| other.from == *to);
        let target = pack_dir.join(to);
        if !vacated && target.exists() {
            return Err(format!(
                "{} is in the way: a file was put or renamed there outside the app (it may \
                 be one of this pack's Missing stickers). Rename it back or move it out of \
                 the pack folder, then try again.",
                target.display()
            ));
        }
    }

    // The decision point: journal + final row state commit together.
    let plan_json = serde_json::to_string(steps)
        .map_err(|e| format!("cannot serialize rename plan: {e}"))?;
    {
        let tx = conn
            .transaction()
            .map_err(|e| format!("cannot start transaction: {e}"))?;
        tx.execute(
            "INSERT INTO rename_journal (pack_id, plan) VALUES (?1, ?2)",
            params![pack_id, plan_json],
        )
        .map_err(|e| format!("cannot write rename journal: {e}"))?;
        mutate(&tx)?;
        tx.commit()
            .map_err(|e| format!("cannot commit rename decision: {e}"))?;
    }
    fault(FaultPoint::AfterCommit)?;

    // Phase 1 — vacate: every source moves to its deterministic temp, so no
    // final name is occupied when phase 2 places files (collision-free even
    // for swaps). Absent sources (Missing slots) are skipped.
    vacate(pack_dir, steps)?;
    fault(FaultPoint::AfterPhase1)?;

    // Mark phase 1 complete BEFORE any placement: from here on, an original
    // name may be legitimately re-occupied by a phase-2 placement, so
    // recovery must not re-vacate sources (it only places remaining temps).
    conn.execute(
        "UPDATE rename_journal SET phase = 1 WHERE pack_id = ?1",
        params![pack_id],
    )
    .map_err(|e| format!("cannot mark rename phase: {e}"))?;
    fault(FaultPoint::AfterPhase1Marked)?;

    // Phase 2 — place: temps become finals (or are unlinked), in plan order
    // so delete steps vacate names before placements that reuse them.
    place(pack_dir, steps, |i| fault(FaultPoint::Phase2Step(i)))?;

    fault(FaultPoint::BeforeJournalCleanup)?;
    clear_journal(conn, pack_id)?;
    Ok(())
}

/// File and folder moves and deletes (here and in `packs`) go through these
/// wrappers so tests can make them fail on every OS (see `fault`); outside
/// tests they are plain `fs`.
pub(crate) fn engine_rename(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    fault::check_blocked(from)?;
    fs::rename(from, to)
}

fn engine_remove_file(path: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    fault::check_blocked(path)?;
    fs::remove_file(path)
}

pub(crate) fn engine_remove_dir_all(dir: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    fault::check_blocked(dir)?;
    fs::remove_dir_all(dir)
}

/// Phase 1: move every step's source (if present) to its deterministic
/// temp. Absent sources are skipped; an existing temp is tampering.
fn vacate(pack_dir: &Path, steps: &[Step]) -> Result<(), String> {
    for (i, step) in steps.iter().enumerate() {
        let from = pack_dir.join(&step.from);
        let temp = pack_dir.join(temp_name(i));
        if from.exists() {
            if temp.exists() {
                return Err(tampered(&temp));
            }
            engine_rename(&from, &temp)
                .map_err(|e| format!("cannot rename {} to temp: {e}", from.display()))?;
        }
    }
    Ok(())
}

/// Phase 2: turn each remaining temp into its final name, or unlink it for
/// a delete, in plan order. An absent temp means the step already finished
/// (or its source was Missing). `after_each(i)` runs after step `i`.
fn place(
    pack_dir: &Path,
    steps: &[Step],
    mut after_each: impl FnMut(usize) -> Result<(), String>,
) -> Result<(), String> {
    for (i, step) in steps.iter().enumerate() {
        let temp = pack_dir.join(temp_name(i));
        if temp.exists() {
            match &step.to {
                Some(to) => {
                    let dest = pack_dir.join(to);
                    if dest.exists() {
                        return Err(tampered(&dest));
                    }
                    engine_rename(&temp, &dest)
                        .map_err(|e| format!("cannot rename temp to {}: {e}", dest.display()))?;
                }
                None => {
                    engine_remove_file(&temp)
                        .map_err(|e| format!("cannot delete {}: {e}", temp.display()))?;
                }
            }
        }
        after_each(i)?;
    }
    Ok(())
}

/// Roll an interrupted operation forward to its committed state, then sweep
/// stray pre-commit temps. Idempotent; runs on pack open, manual refresh and each
/// show of the Pack list, BEFORE desync detection, never on app start (SPEC §4, ADR-0004).
/// Operations call it before staging anything, never between staging and
/// `apply_plan` — the sweep would delete their staged copies.
pub fn recover(conn: &Connection, pack_dir: &Path, pack_id: i64) -> Result<(), String> {
    roll_forward(conn, pack_dir, pack_id)?;
    sweep_stray_temps(pack_dir)
}

/// Complete a pending journal, if any. Unlike `recover` it never sweeps:
/// `apply_plan` runs it after the caller has staged copies for this very
/// plan, and those staged temps must survive until the plan adopts them.
fn roll_forward(conn: &Connection, pack_dir: &Path, pack_id: i64) -> Result<(), String> {
    roll_forward_with_fault(conn, pack_dir, pack_id, &production_fault)
}

/// `roll_forward` with the crash-simulation seam, for tests of an
/// interrupted recovery: `fault` sees `AfterPhase1` (once the vacate pass
/// is done) and `Phase2Step(i)` after each placement.
pub(crate) fn roll_forward_with_fault(
    conn: &Connection,
    pack_dir: &Path,
    pack_id: i64,
    fault: &dyn Fn(FaultPoint) -> Result<(), String>,
) -> Result<(), String> {
    if let Some((steps, phase1_done)) = load_journal(conn, pack_id)? {
        // Complete phase 1 for any source still under its old name — only
        // while phase 1 is unconfirmed. Once phase 2 has placed files, an
        // original name can be legitimately occupied again, and every
        // original was already vacated (phase 1 runs to completion first).
        if !phase1_done {
            vacate(pack_dir, &steps)?;
            conn.execute("UPDATE rename_journal SET phase = 1 WHERE pack_id = ?1", params![pack_id])
                .map_err(|e| format!("cannot mark rename phase: {e}"))?;
        }
        fault(FaultPoint::AfterPhase1)?;
        // Complete phase 2 for any remaining temp (absent = already done, or
        // a Missing source whose slot stays file-less).
        place(pack_dir, &steps, |i| fault(FaultPoint::Phase2Step(i)))?;
        clear_journal(conn, pack_id)?;
    }
    Ok(())
}

/// Test-only failure injection that works the same on every OS, so the
/// failure paths do not depend on Unix permission tricks. All state is
/// thread-local: each test runs on its own thread, so tests never see each
/// other's faults. Hold a `Reset` (or call `reset()`) to clear them.
#[cfg(test)]
pub(crate) mod fault {
    use std::cell::{Cell, RefCell};
    use std::path::{Path, PathBuf};

    thread_local! {
        /// 1-based number of the `copy_verified` call that fails, counted from when it was set.
        static FAIL_COPY_NUMBER: Cell<Option<usize>> = const { Cell::new(None) };
        static COPY_CALLS: Cell<usize> = const { Cell::new(0) };
        static CORRUPT_NEXT_COPY: Cell<bool> = const { Cell::new(false) };
        /// Engine renames/removes, folder renames and folder deletes at or
        /// under this path fail, like a folder held open by another process.
        static BLOCKED: RefCell<Option<PathBuf>> = const { RefCell::new(None) };
    }

    /// Make the `n`th `copy_verified` call from now on (1-based) fail.
    pub(crate) fn fail_nth_copy(n: usize) {
        COPY_CALLS.set(0);
        FAIL_COPY_NUMBER.set(Some(n));
    }

    /// Change one byte of the next nonempty copy on disk before verification.
    pub(super) fn corrupt_next_copy() {
        CORRUPT_NEXT_COPY.set(true);
    }

    /// Make every engine file move, pack-folder rename and pack-folder
    /// delete at or under `path` fail until `reset()`.
    pub(crate) fn block(path: &Path) {
        BLOCKED.with(|b| *b.borrow_mut() = Some(path.to_path_buf()));
    }

    pub(crate) fn reset() {
        FAIL_COPY_NUMBER.set(None);
        COPY_CALLS.set(0);
        CORRUPT_NEXT_COPY.set(false);
        BLOCKED.with(|b| *b.borrow_mut() = None);
    }

    /// Clears the faults when dropped, so a failing assert cannot leave one set.
    pub(crate) struct Reset;

    impl Drop for Reset {
        fn drop(&mut self) {
            reset();
        }
    }

    pub(crate) fn before_copy(source: &Path, dest: &Path) -> Result<(), String> {
        let n = COPY_CALLS.get() + 1;
        COPY_CALLS.set(n);
        if FAIL_COPY_NUMBER.get() == Some(n) {
            return Err(format!(
                "cannot copy {} to {}: simulated copy failure",
                source.display(),
                dest.display()
            ));
        }
        Ok(())
    }

    pub(super) fn after_copy(dest: &Path) {
        if CORRUPT_NEXT_COPY.get() {
            let mut bytes = std::fs::read(dest).unwrap();
            if let Some(first) = bytes.first_mut() {
                *first ^= 0xff;
                std::fs::write(dest, bytes).unwrap();
                CORRUPT_NEXT_COPY.set(false);
            }
        }
    }

    pub(crate) fn check_blocked(path: &Path) -> std::io::Result<()> {
        let blocked = BLOCKED.with(|b| b.borrow().as_ref().is_some_and(|dir| path.starts_with(dir)));
        if blocked {
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "simulated: held open by another process",
            ))
        } else {
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db;
    use rusqlite::Connection;
    use std::fs;
    use std::path::Path;

    /// A pack folder with known files plus a migrated in-memory DB holding
    /// pack 1 and one sticker row per seeded file (id = index + 1).
    struct Harness {
        dir: tempfile::TempDir,
        conn: Connection,
    }

    impl Harness {
        fn new(files: &[(&str, &str)]) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let mut conn = Connection::open_in_memory().unwrap();
            db::migrate(&mut conn).unwrap();
            conn.execute(
                "INSERT INTO packs (id, title, short_name) VALUES (1, 'T', 't')",
                [],
            )
            .unwrap();
            for (i, (name, content)) in files.iter().enumerate() {
                fs::write(dir.path().join(name), content).unwrap();
                conn.execute(
                    "INSERT INTO stickers (id, pack_id, position, file_name, format)
                         VALUES (?1, 1, ?2, ?3, 'png')",
                    params![i as i64 + 1, i as i64 + 1, name],
                )
                .unwrap();
            }
            Harness { dir, conn }
        }

        fn path(&self) -> &Path {
            self.dir.path()
        }

        fn read(&self, name: &str) -> Option<String> {
            fs::read_to_string(self.path().join(name)).ok()
        }

        fn names(&self) -> Vec<String> {
            let mut names: Vec<String> = fs::read_dir(self.path())
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            names.sort();
            names
        }

        fn rows(&self) -> Vec<(i64, i64, String)> {
            let mut stmt = self
                .conn
                .prepare("SELECT id, position, file_name FROM stickers ORDER BY position")
                .unwrap();
            let rows = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
                .unwrap()
                .map(|r| r.unwrap())
                .collect();
            rows
        }

        fn journal_count(&self) -> i64 {
            self.conn
                .query_row("SELECT COUNT(*) FROM rename_journal WHERE pack_id = 1", [], |r| {
                    r.get(0)
                })
                .unwrap()
        }
    }

    fn exec(tx: &rusqlite::Transaction, sql: &str) -> Result<(), String> {
        tx.execute_batch(sql).map_err(|e| e.to_string())
    }

    /// Rotation of three files plus a delete: 001->002, 002->003, 003->001,
    /// delete 004. Final rows: id3@1, id1@2, id2@3.
    fn rotation_plan() -> Vec<Step> {
        vec![
            Step::delete("004.png"),
            Step::rename("001.png", "002.png"),
            Step::rename("002.png", "003.png"),
            Step::rename("003.png", "001.png"),
        ]
    }

    fn rotation_mutate(tx: &rusqlite::Transaction) -> Result<(), String> {
        exec(tx, "DELETE FROM stickers WHERE id = 4")?;
        exec(
            tx,
            "UPDATE stickers SET position = position + 1000000, file_name = '.dbtmp-' || id
                 WHERE pack_id = 1;
             UPDATE stickers SET position = 2, file_name = '002.png' WHERE id = 1;
             UPDATE stickers SET position = 3, file_name = '003.png' WHERE id = 2;
             UPDATE stickers SET position = 1, file_name = '001.png' WHERE id = 3;",
        )
    }

    fn assert_rotation_final(h: &Harness) {
        assert_eq!(h.read("001.png").as_deref(), Some("C"));
        assert_eq!(h.read("002.png").as_deref(), Some("A"));
        assert_eq!(h.read("003.png").as_deref(), Some("B"));
        assert_eq!(h.read("004.png"), None);
        assert_eq!(
            h.rows(),
            vec![
                (3, 1, "001.png".to_string()),
                (1, 2, "002.png".to_string()),
                (2, 3, "003.png".to_string()),
            ]
        );
        assert_eq!(h.journal_count(), 0);
        assert!(h.names().iter().all(|n| !is_temp(n)));
    }

    fn four_files() -> Harness {
        Harness::new(&[
            ("001.png", "A"),
            ("002.png", "B"),
            ("003.png", "C"),
            ("004.png", "D"),
        ])
    }

    #[test]
    fn file_names_are_order_encoded() {
        assert_eq!(sticker_file_name(1, Format::Png), "001.png");
        assert_eq!(sticker_file_name(12, Format::Webp), "012.webp");
        assert_eq!(sticker_file_name(120, Format::Png), "120.png");
        assert_eq!(thumbnail_file_name(Format::Png), "thumbnail.png");
        assert_eq!(thumbnail_file_name(Format::Webp), "thumbnail.webp");
    }

    #[test]
    fn swap_moves_contents_without_collision() {
        let mut h = Harness::new(&[("001.png", "A"), ("002.png", "B")]);
        let steps = vec![
            Step::rename("001.png", "002.png"),
            Step::rename("002.png", "001.png"),
        ];
        let Harness { dir, conn } = &mut h;
        apply_plan(
            conn,
            dir.path(),
            1,
            &steps,
            |tx| {
                exec(
                    tx,
                    "UPDATE stickers SET position = position + 1000000, file_name = '.dbtmp-' || id
                         WHERE pack_id = 1;
                     UPDATE stickers SET position = 2, file_name = '002.png' WHERE id = 1;
                     UPDATE stickers SET position = 1, file_name = '001.png' WHERE id = 2;",
                )
            },
        )
        .unwrap();
        assert_eq!(h.read("001.png").as_deref(), Some("B"));
        assert_eq!(h.read("002.png").as_deref(), Some("A"));
        assert_eq!(h.names(), vec!["001.png", "002.png"]);
        assert_eq!(h.journal_count(), 0);
    }

    #[test]
    fn absent_source_is_skipped_not_an_error() {
        // Reordering a pack with a Missing sticker: its slot moves in the DB
        // but there is no file to rename (SPEC §3, ADR-0003).
        let mut h = Harness::new(&[("001.png", "A")]);
        h.conn
            .execute(
                "INSERT INTO stickers (id, pack_id, position, file_name, format)
                     VALUES (2, 1, 2, '002.png', 'png')",
                [],
            )
            .unwrap();
        let steps = vec![
            Step::rename("002.png", "001.png"),
            Step::rename("001.png", "002.png"),
        ];
        let Harness { dir, conn } = &mut h;
        apply_plan(conn, dir.path(), 1, &steps, |tx| {
            exec(
                tx,
                "UPDATE stickers SET position = position + 1000000, file_name = '.dbtmp-' || id
                     WHERE pack_id = 1;
                 UPDATE stickers SET position = 1, file_name = '001.png' WHERE id = 2;
                 UPDATE stickers SET position = 2, file_name = '002.png' WHERE id = 1;",
            )
        })
        .unwrap();
        assert_eq!(h.read("001.png"), None);
        assert_eq!(h.read("002.png").as_deref(), Some("A"));
    }

    #[test]
    fn crash_at_any_phase_boundary_recovers_to_the_committed_state() {
        let points = [
            FaultPoint::AfterCommit,
            FaultPoint::AfterPhase1,
            FaultPoint::AfterPhase1Marked,
            FaultPoint::Phase2Step(0),
            FaultPoint::Phase2Step(1),
            FaultPoint::Phase2Step(2),
            FaultPoint::Phase2Step(3),
            FaultPoint::BeforeJournalCleanup,
        ];
        for point in points {
            let mut h = four_files();
            let steps = rotation_plan();
            let Harness { dir, conn } = &mut h;
            let err = apply_plan_with_fault(
                conn,
                dir.path(),
                1,
                &steps,
                rotation_mutate,
                &|p| {
                    if p == point {
                        Err("simulated crash".to_string())
                    } else {
                        Ok(())
                    }
                },
            )
            .unwrap_err();
            assert_eq!(err, "simulated crash");
            // The decision committed: the journal must be present.
            assert_eq!(h.journal_count(), 1, "no journal after crash at {point:?}");

            recover(&h.conn, h.path(), 1).unwrap();
            assert_rotation_final(&h);
            // Recovery is idempotent.
            recover(&h.conn, h.path(), 1).unwrap();
            assert_rotation_final(&h);
        }
    }

    /// A recovery interrupted before placing any files must be replayable
    /// to the committed state (ADR-0004).
    #[test]
    fn an_interrupted_recovery_that_has_not_placed_anything_replays_cleanly() {
        for point in [FaultPoint::AfterPhase1, FaultPoint::Phase2Step(0)] {
            let mut h = four_files();
            let steps = rotation_plan();
            let Harness { dir, conn } = &mut h;
            apply_plan_with_fault(conn, dir.path(), 1, &steps, rotation_mutate, &|p| {
                if p == FaultPoint::AfterCommit {
                    Err("simulated crash".to_string())
                } else {
                    Ok(())
                }
            })
            .unwrap_err();
            // Recovery itself dies at `point`; step 0 is only the delete of 004.
            let err = roll_forward_with_fault(&h.conn, h.path(), 1, &|p| {
                if p == point {
                    Err("recovery crash".to_string())
                } else {
                    Ok(())
                }
            })
            .unwrap_err();
            assert_eq!(err, "recovery crash");
            recover(&h.conn, h.path(), 1).unwrap();
            assert_rotation_final(&h);
        }
    }

    /// SPM-100: after a partial placement, replay must skip vacating the
    /// originals again. Otherwise it sees the placed file and a remaining
    /// temp as a conflict.
    #[test]
    fn an_interrupted_recovery_replays_to_the_committed_state() {
        let mut h = four_files();
        let steps = rotation_plan();
        let Harness { dir, conn } = &mut h;
        apply_plan_with_fault(conn, dir.path(), 1, &steps, rotation_mutate, &|p| {
            if p == FaultPoint::AfterCommit {
                Err("simulated crash".to_string())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        // Recovery dies after placing step 1 (001.png's content now sits at 002.png).
        let err = roll_forward_with_fault(&h.conn, h.path(), 1, &|p| {
            if p == FaultPoint::Phase2Step(1) {
                Err("recovery crash".to_string())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        assert_eq!(err, "recovery crash");
        let replay = recover(&h.conn, h.path(), 1);
        assert!(replay.is_ok(), "the replay of an interrupted recovery failed: {replay:?}");
        assert_rotation_final(&h);
    }

    /// SPM-100: after the last placement, replay must leave the final
    /// files in place. Otherwise it silently permutes them a second time.
    #[test]
    fn a_recovery_interrupted_after_every_placement_replays_to_the_committed_state() {
        let mut h = four_files();
        let steps = rotation_plan();
        let Harness { dir, conn } = &mut h;
        apply_plan_with_fault(conn, dir.path(), 1, &steps, rotation_mutate, &|p| {
            if p == FaultPoint::AfterCommit {
                Err("simulated crash".to_string())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        // Recovery dies right after its last placement (step 3), before the journal is cleared.
        let last = steps.len() - 1;
        let err = roll_forward_with_fault(&h.conn, h.path(), 1, &|p| {
            if p == FaultPoint::Phase2Step(last) {
                Err("recovery crash".to_string())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        assert_eq!(err, "recovery crash");
        let replay = recover(&h.conn, h.path(), 1);
        assert!(replay.is_ok(), "the replay of an interrupted recovery failed: {replay:?}");
        assert_rotation_final(&h);
    }

    #[test]
    fn failed_mutation_aborts_before_commit_with_no_trace() {
        let mut h = four_files();
        let before = h.names();
        let Harness { dir, conn } = &mut h;
        let err = apply_plan(conn, dir.path(), 1, &rotation_plan(), |_| {
            Err("mutation failed".to_string())
        })
        .unwrap_err();
        assert_eq!(err, "mutation failed");
        assert_eq!(h.journal_count(), 0);
        assert_eq!(h.names(), before);
        assert_eq!(h.rows().len(), 4);
        // Stray temps from an interrupted pre-commit stage are swept on open.
        fs::write(h.path().join(".spm-tmp-add-123"), "leftover").unwrap();
        recover(&h.conn, h.path(), 1).unwrap();
        assert_eq!(h.names(), before);
    }

    #[test]
    fn recovery_refuses_when_folder_was_tampered_with() {
        let mut h = four_files();
        let Harness { dir, conn } = &mut h;
        apply_plan_with_fault(
            conn,
            dir.path(),
            1,
            &rotation_plan(),
            rotation_mutate,
            &|p| {
                if p == FaultPoint::AfterCommit {
                    Err("simulated crash".to_string())
                } else {
                    Ok(())
                }
            },
        )
        .unwrap_err();
        // External tampering: both the original and its temp exist.
        fs::write(h.path().join(temp_name(1)), "forged").unwrap();
        let err = recover(&h.conn, h.path(), 1).unwrap_err();
        assert!(err.contains("outside the app"), "unexpected error: {err}");
    }

    #[test]
    fn recovery_preserves_a_file_put_at_a_final_name() {
        let mut h = four_files();
        let Harness { dir, conn } = &mut h;
        let err = apply_plan_with_fault(conn, dir.path(), 1, &rotation_plan(), rotation_mutate, &|p| {
            if p == FaultPoint::AfterPhase1Marked {
                Err("simulated crash".to_string())
            } else {
                Ok(())
            }
        })
        .unwrap_err();
        assert_eq!(err, "simulated crash");
        let final_path = h.path().join("002.png");
        fs::write(&final_path, "outside file").unwrap();

        let replay = recover(&h.conn, h.path(), 1);
        assert_eq!(
            fs::read(&final_path).unwrap(),
            b"outside file",
            "recovery overwrote the outside file at 002.png"
        );
        let err = replay.unwrap_err();
        assert!(err.contains("002.png") && err.contains("outside the app"), "unexpected error: {err}");
        assert_eq!(h.read(&temp_name(1)).as_deref(), Some("A"));
        assert_eq!(h.journal_count(), 1);

        fs::remove_file(final_path).unwrap();
        recover(&h.conn, h.path(), 1).unwrap();
        assert_rotation_final(&h);
    }

    #[test]
    fn new_operation_recovers_a_pending_one_first() {
        let mut h = four_files();
        let Harness { dir, conn } = &mut h;
        apply_plan_with_fault(
            conn,
            dir.path(),
            1,
            &rotation_plan(),
            rotation_mutate,
            &|p| {
                if p == FaultPoint::AfterPhase1 {
                    Err("simulated crash".to_string())
                } else {
                    Ok(())
                }
            },
        )
        .unwrap_err();
        // A second operation on the same pack rolls the first forward, then
        // applies itself: delete the sticker now at 001.png (id 3).
        apply_plan(
            conn,
            dir.path(),
            1,
            &[Step::delete("001.png")],
            |tx| exec(tx, "DELETE FROM stickers WHERE id = 3"),
        )
        .unwrap();
        assert_eq!(h.read("001.png"), None);
        assert_eq!(h.read("002.png").as_deref(), Some("A"));
        assert_eq!(h.read("003.png").as_deref(), Some("B"));
        assert_eq!(h.journal_count(), 0);
        assert!(h.names().iter().all(|n| !is_temp(n)));
    }

    #[test]
    fn plan_refuses_a_target_name_occupied_by_a_foreign_file() {
        // Pack has 001-002; a file the plan does not vacate sits on 003.png.
        let mut h = Harness::new(&[("001.png", "A"), ("002.png", "B")]);
        fs::write(h.path().join("003.png"), "foreign").unwrap();
        let src = h.dir.path().join("source.png");
        fs::write(&src, "N").unwrap();
        let staged = stage_copy(h.path(), &src).unwrap();
        let Harness { dir, conn } = &mut h;
        let err = apply_plan(conn, dir.path(), 1, &[Step::rename(staged.clone(), "003.png")], |tx| {
            exec(
                tx,
                "INSERT INTO stickers (id, pack_id, position, file_name, format)
                     VALUES (3, 1, 3, '003.png', 'png')",
            )
        })
        .unwrap_err();
        assert!(err.contains("003.png") && err.contains("outside the app"), "unexpected error: {err}");
        assert_eq!(h.journal_count(), 0);
        assert_eq!(h.rows().len(), 2);
        assert_eq!(h.read("003.png").as_deref(), Some("foreign"));
        assert_eq!(h.read(&staged).as_deref(), Some("N"), "staged copy is the caller's to discard");
    }

    #[test]
    fn plan_may_target_a_name_it_vacates() {
        // The rotation targets only names that are also sources: allowed.
        let mut h = four_files();
        let Harness { dir, conn } = &mut h;
        apply_plan(conn, dir.path(), 1, &rotation_plan(), rotation_mutate).unwrap();
        assert_rotation_final(&h);
    }

    #[test]
    fn empty_plan_just_runs_the_mutation() {
        let mut h = four_files();
        let Harness { dir, conn } = &mut h;
        apply_plan(conn, dir.path(), 1, &[], |tx| {
            exec(tx, "UPDATE packs SET title = 'Renamed' WHERE id = 1")
        })
        .unwrap();
        assert_eq!(h.journal_count(), 0);
        let title: String = h
            .conn
            .query_row("SELECT title FROM packs WHERE id = 1", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Renamed");
    }

    #[test]
    fn stage_copy_produces_verified_temp_and_rollback_removes_it() {
        let h = four_files();
        let src = h.dir.path().join("source.png");
        fs::write(&src, "image bytes").unwrap();
        let staged = stage_copy(h.path(), &src).unwrap();
        assert!(is_temp(&staged));
        assert_eq!(h.read(&staged).as_deref(), Some("image bytes"));
        remove_names(h.path(), std::slice::from_ref(&staged)).unwrap();
        assert_eq!(h.read(&staged), None);
        // Removing an already-absent name is not an error (rollback retry).
        remove_names(h.path(), &[staged]).unwrap();
    }

    #[test]
    fn copy_verification_rejects_and_removes_same_length_corruption() {
        let dir = tempfile::tempdir().unwrap();
        let source = dir.path().join("source.png");
        let dest = dir.path().join(".spm-tmp-copy.png");
        let _reset = fault::Reset;
        fault::corrupt_next_copy();

        fs::write(&source, b"").unwrap();
        copy_verified(&source, &dir.path().join(".spm-tmp-empty.png"))
            .expect("an empty copy should leave the corruption armed for the next nonempty copy");

        let original = b"sticker bytes";
        fs::write(&source, original).unwrap();
        let err = copy_verified(&source, &dest)
            .expect_err("copy verification accepted bytes different from the source");
        assert_eq!(err, format!("copy verification failed for {}", dest.display()));
        assert_eq!(fs::read(&source).unwrap(), original);
        assert!(!dest.exists(), "the corrupted copy was left on disk");
    }

    #[test]
    fn remove_names_reports_the_first_error_and_continues() {
        let dir = tempfile::tempdir().unwrap();
        let first = dir.path().join("blocked-first");
        let second = dir.path().join("blocked-second");
        for path in [&first, &second] {
            fs::create_dir(path).unwrap();
            fs::write(path.join("keep"), b"keep these bytes").unwrap();
        }
        let staged = dir.path().join("staged.tmp");
        fs::write(&staged, b"staged bytes").unwrap();

        let names = ["missing.tmp", "blocked-first", "blocked-second", "staged.tmp"].map(str::to_string);
        let err = remove_names(dir.path(), &names).expect_err("removal should report the first blocked name");
        assert!(err.starts_with(&format!("cannot remove {}:", first.display())), "unexpected error: {err}");
        assert!(!staged.exists(), "an earlier failure prevented later removal");
        for path in [first, second] {
            assert_eq!(fs::read(path.join("keep")).unwrap(), b"keep these bytes");
        }
    }

    #[test]
    fn plan_adopts_a_copy_staged_just_before_it() {
        // Regression: apply_plan must not sweep the caller's staged temps.
        let mut h = Harness::new(&[("001.png", "A")]);
        let src = h.dir.path().join("source.png");
        fs::write(&src, "B").unwrap();
        let staged = stage_copy(h.path(), &src).unwrap();
        fs::remove_file(&src).unwrap();
        let Harness { dir, conn } = &mut h;
        apply_plan(conn, dir.path(), 1, &[Step::rename(staged, "002.png")], |tx| {
            exec(
                tx,
                "INSERT INTO stickers (id, pack_id, position, file_name, format)
                     VALUES (2, 1, 2, '002.png', 'png')",
            )
        })
        .unwrap();
        assert_eq!(h.read("002.png").as_deref(), Some("B"));
        assert_eq!(h.names(), vec!["001.png", "002.png"]);
    }

    #[test]
    fn stage_copy_of_missing_source_leaves_no_temp() {
        let h = four_files();
        let before = h.names();
        assert!(stage_copy(h.path(), &h.path().join("nope.png")).is_err());
        assert_eq!(h.names(), before);
    }
}

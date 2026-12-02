//! OS-specific Library tests. They need real Windows or macOS file-system
//! behaviour (exclusive file locks, drive letters, case-insensitive names), so
//! they run only in CI on those runners (.github/workflows/rust-tests.yml) and
//! compile to nothing elsewhere. Where a result could not be confirmed
//! beforehand, the assertion states what must hold either way, and the test
//! prints an `SPM-103 observed:` line saying which outcome the OS gave; the
//! workflow runs those tests with --nocapture so the CI log shows it.

use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use super::desync::{open_pack, PresenceMemo};
use super::packs::{create_pack, pack_dir, set_short_name};
use super::schema::{load_stickers, Pack};
use super::stickers::{add_stickers, reorder_sticker, NewSticker};
use super::test_images::png;
use super::{create_fresh, open};

// Used only by the Windows-only modules below.
#[cfg(windows)]
use super::packs::delete_pack;
#[cfg(windows)]
use super::schema::load_pack;
#[cfg(windows)]
use super::stickers::delete_stickers;
#[cfg(windows)]
use super::files;

/// A Library at `dir` plus a folder of source images.
struct Lib {
    dir: PathBuf,
    sources: tempfile::TempDir,
    conn: Connection,
}

impl Lib {
    fn at(dir: &Path) -> Self {
        create_fresh(dir).unwrap();
        let conn = open(dir).unwrap();
        Lib { dir: dir.to_path_buf(), sources: tempfile::tempdir().unwrap(), conn }
    }

    fn pack_with(&mut self, short_name: &str, tags: &[&str]) -> Pack {
        let pack = create_pack(&mut self.conn, &self.dir, short_name, Some(short_name)).unwrap();
        let items: Vec<NewSticker> = tags
            .iter()
            .map(|tag| {
                let path = self.sources.path().join(format!("{tag}.png"));
                fs::write(&path, png(tag)).unwrap();
                NewSticker { path, emoji_string: "😀".to_string() }
            })
            .collect();
        add_stickers(&mut self.conn, &self.dir, pack.id, &items, None).unwrap();
        pack
    }

    fn open_view(&self, pack_id: i64) -> super::desync::PackView {
        open_pack(&self.conn, &self.dir, pack_id, &PresenceMemo::default()).unwrap()
    }
}

// ---- Case-only renames (NTFS and the default macOS volume are case-insensitive) ----

/// A sticker file renamed `001.png` -> `001.PNG` outside the app is the same
/// file on a case-insensitive volume: it must not read as Missing, and the
/// engine must still move it.
#[test]
fn a_file_renamed_only_in_case_is_still_found_and_still_movable() {
    let root = tempfile::tempdir().unwrap();
    let mut lib = Lib::at(&root.path().join("Lib"));
    let pack = lib.pack_with("cats", &["A", "B"]);
    let dir = pack_dir(&lib.dir, &pack);
    fs::rename(dir.join("001.png"), dir.join("001.PNG")).unwrap();

    let view = lib.open_view(pack.id);
    assert!(view.stickers.iter().all(|s| !s.missing), "a case-only rename must not read as Missing");
    assert!(view.stickers[0].file.is_some());

    // The engine still moves it: swap the two stickers, then read them back.
    let second = load_stickers(&lib.conn, pack.id).unwrap()[1].id;
    reorder_sticker(&mut lib.conn, &lib.dir, second, 1).unwrap();
    let after = lib.open_view(pack.id);
    assert!(after.stickers.iter().all(|s| !s.missing));
    assert_eq!(fs::read(dir.join("001.png")).unwrap(), png("B"));
    assert_eq!(fs::read(dir.join("002.png")).unwrap(), png("A"));
}

/// A case-only Short Name change ("cats" -> "Cats") renames the pack folder
/// itself: the folder listing must show the new case and nothing is pending.
#[test]
fn a_case_only_short_name_change_renames_the_folder() {
    let root = tempfile::tempdir().unwrap();
    let mut lib = Lib::at(&root.path().join("Lib"));
    let pack = lib.pack_with("cats", &["A"]);
    let renamed = set_short_name(&lib.conn, &lib.dir, pack.id, "Cats").unwrap();
    assert_eq!(renamed.short_name, "Cats");
    assert_eq!(renamed.folder_rename_from, None);
    let folders: Vec<String> = fs::read_dir(&lib.dir)
        .unwrap()
        .map(|e| e.unwrap())
        .filter(|e| e.path().is_dir())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(folders, ["Cats"]);
    assert!(lib.dir.join("Cats").join("001.png").is_file());
}

// ---- Windows: a file held open by another process ----

#[cfg(windows)]
mod locked_file {
    use super::*;
    use std::fs::{File, OpenOptions};
    use std::os::windows::fs::OpenOptionsExt;

    /// Open `path` with no sharing at all, like another program holding it:
    /// nobody else can read, write, rename or delete it until the handle drops.
    fn lock(path: &Path) -> File {
        OpenOptions::new().read(true).share_mode(0).open(path).unwrap()
    }

    #[test]
    fn delete_pack_reports_the_leftover_folder_when_a_file_inside_is_held_open() {
        let root = tempfile::tempdir().unwrap();
        let mut lib = Lib::at(&root.path().join("Lib"));
        let pack = lib.pack_with("stuck", &["A", "B"]);
        let dir = pack_dir(&lib.dir, &pack);
        let held = lock(&dir.join("002.png"));

        let leftover = delete_pack(&mut lib.conn, &lib.dir, pack.id).unwrap().expect("a held file must leave the folder");
        assert_eq!(leftover.path, dir);
        assert!(!leftover.reason.is_empty());
        // The deletion committed regardless: never a row pointing at nothing.
        assert!(load_pack(&lib.conn, pack.id).is_err());
        assert!(dir.join("002.png").exists(), "the held file is still there");

        drop(held);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_short_name_change_with_a_file_held_open_either_renames_or_stays_pending() {
        let root = tempfile::tempdir().unwrap();
        let mut lib = Lib::at(&root.path().join("Lib"));
        let pack = lib.pack_with("before", &["A"]);
        let old_dir = lib.dir.join("before");
        let held = lock(&old_dir.join("001.png"));

        // The edit never fails once committed. Windows normally refuses to
        // rename a folder that has an open file inside; then the marker stays.
        let edited = set_short_name(&lib.conn, &lib.dir, pack.id, "after").unwrap();
        assert_eq!(edited.short_name, "after");
        let renamed_now = lib.dir.join("after").is_dir();
        // Print the branch taken; the workflow runs this test with
        // --nocapture so the OS's behaviour shows in the CI log.
        eprintln!(
            "SPM-103 observed: renaming a folder with an open file inside {}",
            if renamed_now { "SUCCEEDED (rename went through)" } else { "was REFUSED (marker stays pending)" }
        );
        if renamed_now {
            assert_eq!(edited.folder_rename_from, None);
            assert!(!old_dir.exists());
        } else {
            assert_eq!(edited.folder_rename_from.as_deref(), Some("before"));
            assert!(old_dir.is_dir());
        }

        // Once the program lets go, the next open settles it.
        drop(held);
        let view = lib.open_view(pack.id);
        assert_eq!(view.pack.folder_rename_from, None);
        assert!(lib.dir.join("after").join("001.png").is_file());
        assert!(!view.stickers[0].missing);
    }

    #[test]
    fn opening_a_pack_with_a_file_held_open_does_not_call_it_missing() {
        let root = tempfile::tempdir().unwrap();
        let mut lib = Lib::at(&root.path().join("Lib"));
        let pack = lib.pack_with("busy", &["A", "B"]);
        let held = lock(&pack_dir(&lib.dir, &pack).join("001.png"));

        let view = lib.open_view(pack.id);
        // Presence is a metadata check, which a held file still answers.
        assert!(view.stickers.iter().all(|s| !s.missing), "a held file is present, not Missing");
        drop(held);
    }

    #[test]
    fn a_delete_while_a_file_is_held_open_commits_and_finishes_after_release() {
        let root = tempfile::tempdir().unwrap();
        let mut lib = Lib::at(&root.path().join("Lib"));
        let pack = lib.pack_with("busy", &["A", "B", "C"]);
        let stickers = load_stickers(&lib.conn, pack.id).unwrap();
        let held = lock(&pack_dir(&lib.dir, &pack).join("001.png"));

        // The engine commits the plan, then cannot move the held file: the
        // call reports it, and the journal stays for roll-forward (ADR-0004).
        let result = delete_stickers(&mut lib.conn, &lib.dir, pack.id, &[stickers[0].id]);
        assert!(result.is_err(), "moving a held file must fail: {result:?}");
        assert!(files::has_pending_plan(&lib.conn, pack.id).unwrap());

        drop(held);
        let view = lib.open_view(pack.id);
        let names: Vec<_> = view.stickers.iter().map(|s| s.sticker.file_name.clone()).collect();
        assert_eq!(names, ["001.png", "002.png"]);
        assert!(view.stickers.iter().all(|s| !s.missing));
        assert!(!files::has_pending_plan(&lib.conn, pack.id).unwrap());
    }
}

// ---- Windows: a Library on a drive letter ----

#[cfg(windows)]
mod drive_letter {
    use super::*;
    use std::process::Command;

    /// A `subst` mapping that is always removed again, test failure included.
    struct Subst(char);

    impl Subst {
        fn map(dir: &Path) -> Subst {
            let letter = ('D'..='Z')
                .rev()
                .find(|c| !Path::new(&format!("{c}:\\")).exists())
                .expect("a free drive letter");
            let status = Command::new("subst").arg(format!("{letter}:")).arg(dir).status().expect("subst runs");
            assert!(status.success(), "subst {letter}: {} failed", dir.display());
            Subst(letter)
        }

        fn root(&self) -> PathBuf {
            PathBuf::from(format!("{}:\\", self.0))
        }
    }

    impl Drop for Subst {
        fn drop(&mut self) {
            let _ = Command::new("subst").arg(format!("{}:", self.0)).arg("/d").status();
        }
    }

    #[test]
    fn a_library_on_a_drive_letter_creates_opens_and_edits() {
        let backing = tempfile::tempdir().unwrap();
        let drive = Subst::map(backing.path());
        let library = drive.root().join("Lib");

        let mut lib = Lib::at(&library);
        let pack = lib.pack_with("drive_pack", &["A", "B"]);
        let first = load_stickers(&lib.conn, pack.id).unwrap()[0].id;
        reorder_sticker(&mut lib.conn, &lib.dir, first, 2).unwrap();
        let view = lib.open_view(pack.id);
        assert_eq!(view.stickers.len(), 2);
        assert!(view.stickers.iter().all(|s| !s.missing));
        // The work landed in the backing folder the letter points at.
        assert!(backing.path().join("Lib").join("library.db").is_file());
        assert!(backing.path().join("Lib").join("drive_pack").join("002.png").is_file());

        let renamed = set_short_name(&lib.conn, &lib.dir, pack.id, "drive_two").unwrap();
        assert_eq!(renamed.folder_rename_from, None);
        assert!(library.join("drive_two").is_dir());
        assert_eq!(delete_pack(&mut lib.conn, &lib.dir, pack.id).unwrap().map(|l| l.path), None);
        // Reopening the Library from its drive-letter path still validates it.
        drop(lib);
        super::super::validate_intact(&library).unwrap();
    }
}

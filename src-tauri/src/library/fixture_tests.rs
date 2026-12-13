//! The sample Libraries in `tests/fixtures/library-format/` (SPM-128), opened
//! with the real code (SPM-133). Each test copies one fixture to a temp
//! folder first, so the committed fixtures are never touched, and asserts
//! what `docs/library-format.md` and the fixtures' README say about it. The
//! quoted section numbers are the document's.
//!
//! A fixture that disagrees with the document or the code is NOT bent to fit:
//! the test asserts the documented behaviour and is `#[ignore]`d with the
//! reason. (None at present: all seven fixtures agree.)

use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::Connection;

use super::desync::{list_pack_facts, open_pack, PresenceMemo};
use super::schema::{load_packs, load_stickers, Format, Pack, PackStatus, Sticker};
use super::{open, validate_intact};
use crate::db;

const RED: [u8; 4] = [0xE0, 0x30, 0x30, 0xFF];
const GREEN: [u8; 4] = [0x30, 0xC0, 0x40, 0xFF];
const BLUE: [u8; 4] = [0x30, 0x60, 0xE0, 0xFF];
const YELLOW: [u8; 4] = [0xF0, 0xD0, 0x20, 0xFF];
const GREY_HALF_ALPHA: [u8; 4] = [0x80, 0x80, 0x80, 0x80];

/// A writable copy of fixture `name`, in a temp folder that goes away with the value.
struct TempLibrary {
    _tmp: tempfile::TempDir,
    root: PathBuf,
}

fn fixture(name: &str) -> TempLibrary {
    let source = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures/library-format").join(name);
    assert!(source.is_dir(), "fixture {} is missing", source.display());
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().join(name);
    copy_tree(&source, &root);
    TempLibrary { _tmp: tmp, root }
}

fn copy_tree(from: &Path, to: &Path) {
    fs::create_dir_all(to).unwrap();
    for entry in fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_tree(&entry.path(), &target);
        } else {
            fs::copy(entry.path(), target).unwrap();
        }
    }
}

/// Every entry's name in `dir` (dot files too), sorted.
fn names(dir: &Path) -> Vec<String> {
    let mut all: Vec<String> =
        fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
    all.sort();
    all
}

/// The Library folder's relative file list (recursive), to compare before and after.
fn tree(dir: &Path) -> BTreeSet<String> {
    fn walk(base: &Path, dir: &Path, out: &mut BTreeSet<String>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            let rel = path.strip_prefix(base).unwrap().to_string_lossy().into_owned();
            if path.is_dir() {
                out.insert(format!("{rel}/"));
                walk(base, &path, out);
            } else {
                out.insert(rel);
            }
        }
    }
    let mut out = BTreeSet::new();
    walk(dir, dir, &mut out);
    out
}

/// The first pixel of an image file, which for every fixture image is its one colour.
fn colour(path: &Path) -> [u8; 4] {
    image::open(path).unwrap_or_else(|e| panic!("cannot decode {}: {e}", path.display())).to_rgba8().get_pixel(0, 0).0
}

fn schema_version(conn: &Connection) -> i64 {
    conn.query_row("SELECT COALESCE(MAX(version), 0) FROM schema_migrations", [], |r| r.get(0)).unwrap()
}

fn journal_rows(conn: &Connection) -> i64 {
    conn.query_row("SELECT COUNT(*) FROM rename_journal", [], |r| r.get(0)).unwrap()
}

fn column_exists(conn: &Connection, table: &str, column: &str) -> bool {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})")).unwrap();
    let found = stmt.query_map([], |r| r.get::<_, String>(1)).unwrap().any(|c| c.unwrap() == column);
    found
}

/// Run `sql` and collect every row through `map`.
fn query_all<T>(conn: &Connection, sql: &str, map: impl FnMut(&rusqlite::Row) -> rusqlite::Result<T>) -> Vec<T> {
    conn.prepare(sql).unwrap().query_map([], map).unwrap().collect::<Result<_, _>>().unwrap()
}

fn pack_by_short_name(conn: &Connection, short_name: &str) -> Pack {
    load_packs(conn).unwrap().into_iter().find(|p| p.short_name == short_name).unwrap()
}

/// (position, file_name, format, emoji_string) of one sticker row.
type StickerRow = (i64, String, Format, String);

/// Every sticker's row, in position order.
fn rows(stickers: &[Sticker]) -> Vec<StickerRow> {
    stickers.iter().map(|s| (s.position, s.file_name.clone(), s.format, s.emoji_string.clone())).collect()
}

fn row(position: i64, file_name: &str, format: Format, emoji: &str) -> StickerRow {
    (position, file_name.to_string(), format, emoji.to_string())
}

// ---- empty -------------------------------------------------------------------

#[test]
fn empty_is_an_intact_current_library_with_no_packs() {
    let lib = fixture("empty");
    // §1.1 Re-point: "the folder must already be an intact Library".
    validate_intact(&lib.root).unwrap();
    // §4.5 step 4: "A database at or above the build's version is left alone".
    let conn = open(&lib.root).unwrap();
    // §4.4: version 3 is "0003_pack_order.sql", "SPM-25; current".
    assert_eq!(schema_version(&conn), 3);
    // §4.2 `meta`: "schema_kind = 'stickerpack-library'".
    assert_eq!(db::meta_value(&conn, "schema_kind").unwrap().as_deref(), Some("stickerpack-library"));
    assert!(load_packs(&conn).unwrap().is_empty());
    assert_eq!(journal_rows(&conn), 0);
    // §2: "The app writes nothing else into the Library folder."
    assert_eq!(names(&lib.root), ["library.db"]);
}

// ---- two-packs ---------------------------------------------------------------

#[test]
fn two_packs_open_with_the_documented_packs_stickers_and_files() {
    let lib = fixture("two-packs");
    validate_intact(&lib.root).unwrap();
    let conn = open(&lib.root).unwrap();
    assert_eq!(schema_version(&conn), 3);
    let before = tree(&lib.root);

    // §5.4 Pack list order: "New packs go on top"; `sort_order` 1 = top. `reactions` was created
    // second, so it is first; `cats` is second.
    let packs = load_packs(&conn).unwrap();
    assert_eq!(packs.iter().map(|p| p.short_name.as_str()).collect::<Vec<_>>(), ["reactions", "cats"]);
    let (reactions, cats) = (&packs[0], &packs[1]);

    // README: pack `cats` ("Cats & Dogs", Draft), a PNG thumbnail; pack `reactions` Live.
    assert_eq!((cats.title.as_str(), cats.status), ("Cats & Dogs", PackStatus::Draft));
    assert_eq!(cats.thumbnail.as_deref(), Some("thumbnail.png"));
    assert_eq!(cats.folder_rename_from, None);
    assert_eq!((reactions.title.as_str(), reactions.status), ("Reactions", PackStatus::Live));
    assert_eq!(reactions.thumbnail, None);

    // §4.3 invariants 1 and 2: positions are exactly 1..N and
    // `file_name = printf('%03d.%s', position, format)`. README: the blue sticker (id 3) was moved
    // from 3rd to 1st, so every file was renamed; ZWJ family, flag and multi-emoji strings.
    let cat_rows = load_stickers(&conn, cats.id).unwrap();
    assert_eq!(
        rows(&cat_rows),
        [
            row(1, "001.png", Format::Png, "👨‍👩‍👧🇫🇷"),
            row(2, "002.png", Format::Png, "😺"),
            row(3, "003.webp", Format::Webp, "🐶🐕"),
        ]
    );
    assert_eq!(cat_rows.iter().map(|s| s.id).collect::<Vec<_>>(), [3, 1, 2], "ids are kept across the reorder (§4.2)");
    // README: a skin-tone emoji and an empty Emoji String; §7.3 "Empty is allowed".
    let reaction_rows = load_stickers(&conn, reactions.id).unwrap();
    assert_eq!(rows(&reaction_rows), [row(1, "001.webp", Format::Webp, "👍🏽"), row(2, "002.png", Format::Png, "")]);

    // §6.3: opening a pack with no journal changes no names, and nothing is Missing.
    let memo = PresenceMemo::default();
    let cats_view = open_pack(&conn, &lib.root, cats.id, &memo).unwrap();
    assert!(cats_view.stickers.iter().all(|s| !s.missing && s.file.is_some()));
    assert!(!cats_view.thumbnail_missing);
    let reactions_view = open_pack(&conn, &lib.root, reactions.id, &memo).unwrap();
    assert!(reactions_view.stickers.iter().all(|s| !s.missing));
    assert_eq!(tree(&lib.root), before);

    // §2 / §3: the files carry the order-encoded names; README colours tell them apart after the
    // renames: blue is 001, red 002, green 003; the thumbnail is yellow; the pack view reads the
    // size from the header (§7.1: sticker longest side 512, thumbnail 100x100).
    let cats_dir = lib.root.join("cats");
    assert_eq!(names(&cats_dir), ["001.png", "002.png", "003.webp", "thumbnail.png"]);
    assert_eq!(colour(&cats_dir.join("001.png")), BLUE);
    assert_eq!(colour(&cats_dir.join("002.png")), RED);
    assert_eq!(colour(&cats_dir.join("003.webp")), GREEN);
    assert_eq!(colour(&cats_dir.join("thumbnail.png")), YELLOW);
    for s in &cats_view.stickers {
        let file = s.file.as_ref().unwrap();
        assert_eq!((file.width, file.height), (Some(512), Some(4)));
    }
    let thumbnail = cats_view.thumbnail_file.unwrap();
    assert_eq!((thumbnail.width, thumbnail.height), (Some(100), Some(100)));
    let reactions_dir = lib.root.join("reactions");
    assert_eq!(names(&reactions_dir), ["001.webp", "002.png"]);
    assert_eq!(colour(&reactions_dir.join("001.webp")), YELLOW);
    assert_eq!(colour(&reactions_dir.join("002.png")), GREY_HALF_ALPHA);
    // §2 (layout): only the two pack folders and the database are in the Library.
    assert_eq!(names(&lib.root), ["cats", "library.db", "reactions"]);

    // §4.3 invariant 6: "`rename_journal` is empty for a pack once its operation finished."
    assert_eq!(journal_rows(&conn), 0);

    // The Pack list's facts agree, in the stored order.
    let list = list_pack_facts(&conn, &lib.root, &memo).unwrap();
    assert_eq!(list.iter().map(|e| (e.pack.short_name.as_str(), e.sticker_count, e.missing_count)).collect::<Vec<_>>(), [("reactions", 2, 0), ("cats", 3, 0)]);
    assert!(list.iter().all(|e| e.check_error.is_none() && !e.thumbnail_missing));
}

// ---- desync ------------------------------------------------------------------

#[test]
fn desync_reports_the_documented_missing_and_ignores_the_extra_files() {
    let lib = fixture("desync");
    validate_intact(&lib.root).unwrap();
    let conn = open(&lib.root).unwrap();
    let pack = pack_by_short_name(&conn, "desync");
    let pack_dir = lib.root.join("desync");
    // README: before opening, the stray staged copy is there.
    assert!(names(&pack_dir).contains(&".spm-tmp-add-1765584000000000000-99".to_string()));

    let memo = PresenceMemo::default();
    let view = open_pack(&conn, &lib.root, pack.id, &memo).unwrap();

    // §8 Missing sticker: "the row's file is absent. Shown as Missing". `002.png` was deleted
    // outside the app; the other two are present.
    let missing: Vec<(&str, bool)> = view.stickers.iter().map(|s| (s.sticker.file_name.as_str(), s.missing)).collect();
    assert_eq!(missing, [("001.png", false), ("002.png", true), ("003.webp", false)]);
    assert!(view.stickers[1].file.is_none(), "§4.3 invariant 4: Missing is derived, so no file facts");
    // §8 Missing thumbnail: "shown as missing", and "the row keeps its name".
    assert!(view.thumbnail_missing);
    assert!(view.thumbnail_file.is_none());
    assert_eq!(view.pack.thumbnail.as_deref(), Some("thumbnail.webp"));
    // §4.3 invariant 4: "Missing is never stored": the rows are unchanged.
    let stored = load_stickers(&conn, pack.id).unwrap();
    assert_eq!(
        rows(&stored),
        [
            row(1, "001.png", Format::Png, "🍎"),
            row(2, "002.png", Format::Png, "🍏"),
            row(3, "003.webp", Format::Webp, "🫐"),
        ]
    );
    // The Pack list's facts report the same.
    let list = list_pack_facts(&conn, &lib.root, &memo).unwrap();
    assert_eq!((list[0].sticker_count, list[0].missing_count, list[0].thumbnail_missing), (3, 1, true));

    // §6.3 Recovery, row "no journal row": "delete every `.spm-tmp-*` file in the pack folder"; §8
    // "Stray temps" with no journal "are deleted on the next open". §8 "Extra files" in a pack
    // folder are "ignored": `notes.txt` stays, and the present stickers are untouched.
    assert_eq!(names(&pack_dir), ["001.png", "003.webp", "notes.txt"]);
    assert_eq!(colour(&pack_dir.join("001.png")), RED);
    assert_eq!(colour(&pack_dir.join("003.webp")), BLUE);
    // §8 "**Extra folders** in the Library that no pack names are ignored": left as it was.
    assert_eq!(names(&lib.root), ["desync", "library.db", "orphan_folder"]);
    assert_eq!(names(&lib.root.join("orphan_folder")), ["001.png"]);
    assert_eq!(journal_rows(&conn), 0);
}

// ---- interrupted-reorder -----------------------------------------------------

#[test]
fn interrupted_reorder_rolls_forward_to_the_documented_final_state() {
    let lib = fixture("interrupted-reorder");
    validate_intact(&lib.root).unwrap();
    let conn = open(&lib.root).unwrap();
    let pack = pack_by_short_name(&conn, "interrupted");
    let pack_dir = lib.root.join("interrupted");

    // README: journal at phase 1 holding the plan; `001.png` placed, `.spm-tmp-1` and
    // `.spm-tmp-2` remain. §6.1: the plan is a JSON array of {from, to}.
    let (plan, phase): (String, i64) =
        conn.query_row("SELECT plan, phase FROM rename_journal WHERE pack_id = ?1", [pack.id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
    assert_eq!(phase, 1);
    assert_eq!(
        plan,
        r#"[{"from":"003.png","to":"001.png"},{"from":"001.png","to":"002.png"},{"from":"002.webp","to":"003.webp"}]"#
    );
    assert_eq!(names(&pack_dir), [".spm-tmp-1", ".spm-tmp-2", "001.png"]);

    // §6.3 Recovery, row "journal, `phase = 1`": place pass only, delete the journal row, sweep.
    // `open_pack` runs it (§6.3: `recover` runs "on pack open").
    let memo = PresenceMemo::default();
    let view = open_pack(&conn, &lib.root, pack.id, &memo).unwrap();

    // §6.3 crash table, row "the mark / part of phase 2" ("some finals, some temps", journal
    // phase 1): "place the remaining temps". The rows already describe the result, and the files
    // now match them.
    assert!(view.stickers.iter().all(|s| !s.missing), "every row's file is in place after recovery");
    assert_eq!(
        rows(&load_stickers(&conn, pack.id).unwrap()),
        [
            row(1, "001.png", Format::Png, "🔵"),
            row(2, "002.png", Format::Png, "🔴"),
            row(3, "003.webp", Format::Webp, "🟢"),
        ]
    );
    // README colours: blue is 001.png, red (was 001, vacated to .spm-tmp-1) is 002.png, green
    // (was 002.webp, vacated to .spm-tmp-2) is 003.webp. No temps remain.
    assert_eq!(names(&pack_dir), ["001.png", "002.png", "003.webp"]);
    assert_eq!(colour(&pack_dir.join("001.png")), BLUE);
    assert_eq!(colour(&pack_dir.join("002.png")), RED);
    assert_eq!(colour(&pack_dir.join("003.webp")), GREEN);
    // §4.3 invariant 6: the journal is cleared.
    assert_eq!(journal_rows(&conn), 0);

    // Recovery is idempotent (the `recover` docs say so): a second open changes nothing.
    let again = open_pack(&conn, &lib.root, pack.id, &memo).unwrap();
    assert!(again.stickers.iter().all(|s| !s.missing));
    assert_eq!(names(&pack_dir), ["001.png", "002.png", "003.webp"]);
}

// ---- pending-folder-rename ---------------------------------------------------

#[test]
fn pending_folder_rename_is_settled_on_pack_open() {
    let lib = fixture("pending-folder-rename");
    validate_intact(&lib.root).unwrap();
    let conn = open(&lib.root).unwrap();
    let pack = pack_by_short_name(&conn, "new_name");
    // §4.2 `folder_rename_from`: "the old folder name while a Short Name edit's folder rename is
    // pending"; §2: while it is pending the folder is still `<Library>/<packs.folder_rename_from>`.
    assert_eq!(pack.folder_rename_from.as_deref(), Some("old_name"));
    assert_eq!(names(&lib.root), ["library.db", "old_name"]);

    // §6.4 Settle, old folder present and new folder absent: "rename old → new, clear the marker".
    let view = open_pack(&conn, &lib.root, pack.id, &PresenceMemo::default()).unwrap();
    assert_eq!(view.pack.folder_rename_from, None);
    assert_eq!(view.pack.short_name, "new_name");
    assert_eq!(view.pack.title, "Renamed");
    let stored: Option<String> =
        conn.query_row("SELECT folder_rename_from FROM packs WHERE id = ?1", [pack.id], |r| r.get(0)).unwrap();
    assert_eq!(stored, None, "the marker is cleared in the database, not only in the view");
    assert_eq!(names(&lib.root), ["library.db", "new_name"]);
    assert_eq!(names(&lib.root.join("new_name")), ["001.png"]);
    assert_eq!(colour(&lib.root.join("new_name/001.png")), RED);
    // The sticker is present under the new folder, and its row is untouched.
    assert!(!view.stickers[0].missing);
    assert_eq!(rows(&load_stickers(&conn, pack.id).unwrap()), [row(1, "001.png", Format::Png, "✏️")]);
}

// ---- schema-v1 ---------------------------------------------------------------

#[test]
fn schema_v1_upgrades_to_the_current_schema_and_keeps_its_data() {
    let lib = fixture("schema-v1");
    // §1.1: re-pointing only checks the bootstrap tables and the marker, which v1 has.
    validate_intact(&lib.root).unwrap();
    let raw = Connection::open(lib.root.join("library.db")).unwrap();
    assert_eq!(schema_version(&raw), 1);
    let created_at: String = raw.query_row("SELECT value FROM meta WHERE key = 'created_at'", [], |r| r.get(0)).unwrap();
    drop(raw);

    // §4.5, the 1 → 3 step: create `packs`, `stickers`, `rename_journal` (0002), add `sort_order`
    // (0003); no packs exist, so the backfill changes nothing.
    let conn = open(&lib.root).unwrap();
    assert_eq!(schema_version(&conn), 3);
    let migrations: Vec<(i64, String)> =
        query_all(&conn, "SELECT version, name FROM schema_migrations ORDER BY version", |r| Ok((r.get(0)?, r.get(1)?)));
    assert_eq!(
        migrations,
        [(1, "0001_init".to_string()), (2, "0002_domain".to_string()), (3, "0003_pack_order".to_string())]
    );
    for table in ["packs", "stickers", "rename_journal"] {
        assert!(db::table_exists(&conn, table).unwrap(), "{table} was not created");
    }
    assert!(column_exists(&conn, "packs", "sort_order"));
    assert!(load_packs(&conn).unwrap().is_empty());
    // Its data is kept: the marker and the first migration's row.
    assert_eq!(db::meta_value(&conn, "schema_kind").unwrap().as_deref(), Some("stickerpack-library"));
    let kept: String = conn.query_row("SELECT value FROM meta WHERE key = 'created_at'", [], |r| r.get(0)).unwrap();
    assert_eq!(kept, created_at);
    // Opening again finds it current (§4.5 step 4: "left alone").
    drop(conn);
    assert_eq!(schema_version(&open(&lib.root).unwrap()), 3);
    // §2: the upgrade writes no files.
    assert_eq!(names(&lib.root), ["library.db"]);
}

// ---- schema-v2 ---------------------------------------------------------------

#[test]
fn schema_v2_upgrades_backfills_pack_order_newest_first_and_keeps_its_data() {
    let lib = fixture("schema-v2");
    validate_intact(&lib.root).unwrap();
    let raw = Connection::open(lib.root.join("library.db")).unwrap();
    assert_eq!(schema_version(&raw), 2);
    assert!(!column_exists(&raw, "packs", "sort_order"), "README: no packs.sort_order before the upgrade");
    drop(raw);
    let before = tree(&lib.root);

    let conn = open(&lib.root).unwrap();
    assert_eq!(schema_version(&conn), 3);
    assert!(column_exists(&conn, "packs", "sort_order"));

    // §4.5, the 2 → 3 step: add `sort_order`, then set it to the count of packs with id >= this
    // one, so the "newest pack (highest id) on top". `second` (id 2) is 1, `first` is 2.
    let order: Vec<(i64, i64)> =
        query_all(&conn, "SELECT id, sort_order FROM packs ORDER BY id", |r| Ok((r.get(0)?, r.get(1)?)));
    assert_eq!(order, [(1, 2), (2, 1)]);
    let packs = load_packs(&conn).unwrap();
    assert_eq!(packs.iter().map(|p| (p.id, p.short_name.as_str(), p.title.as_str())).collect::<Vec<_>>(), [(2, "second", "Second"), (1, "first", "First")]);
    assert!(packs.iter().all(|p| p.status == PackStatus::Draft && p.thumbnail.is_none() && p.folder_rename_from.is_none()));

    // Its data is kept: one sticker each, with their Emoji Strings and formats.
    assert_eq!(rows(&load_stickers(&conn, 1).unwrap()), [row(1, "001.png", Format::Png, "1️⃣")]);
    assert_eq!(rows(&load_stickers(&conn, 2).unwrap()), [row(1, "001.webp", Format::Webp, "2️⃣")]);

    // §4.5: "No file or folder changes." and the packs still open with their files present.
    assert_eq!(tree(&lib.root), before);
    let memo = PresenceMemo::default();
    for (short_name, file, colour_expected) in [("first", "001.png", RED), ("second", "001.webp", BLUE)] {
        let pack = pack_by_short_name(&conn, short_name);
        let view = open_pack(&conn, &lib.root, pack.id, &memo).unwrap();
        assert!(!view.stickers[0].missing, "{short_name}");
        assert_eq!(colour(&lib.root.join(short_name).join(file)), colour_expected);
    }
}

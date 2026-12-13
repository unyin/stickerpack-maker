# Library on-disk format

The contract a reader or writer of a Stickerpack Maker **Library** must honour to stay
byte-compatible with the app on `main` as of 2026-12-13 (version string still 1.1.0; schema
version 3). The on-disk format (schema 3) is unchanged since the v1.1.0 tag; the config key
`scrollMode` (SPM-114) and recovery's phase mark (section 6.3, SPM-100) came later. Written
for the v3 rebuild (SPEC §9 v3 parking lot, owner decision 2026-12-13): v3 must open the
owner's existing Libraries without reading the old Rust.

Every statement comes from the code (`src-tauri/src/…`, `src-tauri/migrations/…`) or the
ADRs, with a reference. Three markers flag what no doc states or where sources disagree:

- **[code only]**: behaviour the code has that no SPEC section or ADR describes.
- **[conflict]**: code and a doc disagree; listed again under [Open questions](#open-questions)
  (none at present).
- **[stale comment]**: a code comment and the code it describes disagree (the docs agree with
  the code).

Sample Libraries for each case live in `tests/fixtures/library-format/` (see its README).

## 1. Where a Library lives

### 1.1 The Library folder

- Any folder the user picks. The first-run flow suggests `<Documents>/Stickerpack Library`
  (`commands.rs:113` `default_library_path`; on a Mac `~/Documents/Stickerpack Library`).
- **Create**: the folder must not exist, or be an empty folder; the app creates it (with
  parents), then `library.db` and every migration (`library/mod.rs:83` `create_fresh`). On the
  Mac a folder Finder has opened often holds `.DS_Store` (Finder writes it when it saves the
  folder's view settings), so it is not empty and is refused.
  **[code only]**
- **Re-point**: the folder must already be an intact Library (`library/mod.rs:52`
  `validate_intact`), checked in this order:
  1. the path is an existing folder;
  2. it holds a regular file named `library.db` (`is_file()`, so on the Mac's case-insensitive
     APFS `Library.DB` passes too; only the Settings picker compares the name exactly,
     `src/api.ts:147`);
  3. `library.db` opens read-only as SQLite (after a read-write open lets SQLite roll back a
     hot journal, section 4.1) and has the tables `schema_migrations` and `meta`;
  4. `meta` has the row `schema_kind = 'stickerpack-library'` (`db.rs:15` `SCHEMA_KIND`).

  Nothing else is checked: pack folders and image files are not looked at. The Settings
  picker asks for the `library.db` file and passes its parent folder (`src/api.ts:161-162`,
  `parentFolder` `:166-174`).
- No reconstruction from loose image files, no moving of a Library (SPEC §3, §9 Rejected
  ideas).
- The Library is portable: **the database stores no absolute paths**. Pack folders are derived
  from the Short Name, sticker and thumbnail files from file names relative to the pack
  folder (`library/packs.rs:26` `pack_dir`). Only the machine-local config holds the
  Library's absolute path (`config.rs:78-80`).

### 1.2 Machine-local files (not in the Library)

| File | Location on macOS | Written by | Format |
|---|---|---|---|
| App config | `~/Library/Application Support/com.stickerpackmaker.desktop/config.json` (Tauri `app_config_dir()` + `config.json`, `lib.rs:56`; identifier from `tauri.conf.json`) | `config.rs:111` `AppConfig::save` | JSON, below |
| Background removal model | `<app data>/models/isnet-general-use.onnx` (`lib.rs:66`, `ml/model.rs:27`); app data is the same folder as app config on macOS | `ml/download.rs` | ONNX; arrives as `<file>.part`, renamed into place only after its size and SHA-256 match (`ml/download.rs:82-101`) |
| Theme override | the webview's `localStorage`, key `stickerpack.theme` (`src/theme.ts:12`) | `src/theme.ts:62-63` | string; absent or unknown means "system" (`src/theme.ts:23`) |
| Save temp | the OS temp folder, `stickerpack-save-<pid>-<n>.<ext>` (`save_commands.rs:211`) | Editor save | the encoded image, deleted when the save returns (`save_commands.rs:219`) |

`config.json` (`config.rs:75-94`): pretty-printed JSON (`serde_json::to_string_pretty`),
camelCase keys, every key optional on read:

| Key | Type | Absent means | Values |
|---|---|---|---|
| `libraryPath` | string or `null` | no Library configured (first run) | absolute path of the Library folder |
| `emojiStyle` | string | `"android"` | `"android"`, `"twemoji"`, `"windows"` (the platform's system emoji font, Apple Color Emoji on a Mac; the name is kept so older configs load, `config.rs:22-25`), `"custom"` |
| `customEmojiFontPath` | string or `null` | none | absolute path of the user's font file, read in place, never copied (`config.rs:85-88`) |
| `scrollMode` | string | `"pan"` on macOS, `"zoom"` elsewhere (`config.rs:55-64`) | `"adaptive"`, `"pan"`, `"zoom"` |

- A missing file is a first run (default config). Unknown keys are ignored (no
  `deny_unknown_fields`), and a save writes only the keys above, so a v1 save drops any key
  another app added. **[code only]** An unparsable file or an unknown enum value is an error,
  never a silent reset (`config.rs:96-108`). **[code only]** That error comes from the app's
  setup hook (`lib.rs:131-132`), so a corrupt `config.json` stops the app from starting.
- Writes replace the whole file in place (`fs::write`), not through a temp file and rename.
- Writing serializes every key, `null` included (no `skip_serializing_if`).

## 2. Library folder layout

```
<Library>/
├── library.db            SQLite database (section 4)
├── library.db-journal    only during a write, or after a crash mid-write (section 4.1)
├── <short_name>/         one folder per pack, named exactly after its Short Name
│   ├── 001.png           stickers, named by position (section 3)
│   ├── 002.webp
│   ├── thumbnail.png     optional; or thumbnail.webp
│   └── .spm-tmp-…        only while an operation runs, or after a crash (section 6)
└── …                     anything else is ignored (section 8)
```

- A pack's folder is `<Library>/<packs.short_name>` (`library/packs.rs:26`). While a Short
  Name edit's folder rename is pending, the folder is still
  `<Library>/<packs.folder_rename_from>` (section 6.4).
- The app writes nothing else into the Library folder.

## 3. File names inside a pack folder

| Name | What | Rule |
|---|---|---|
| `NNN.png`, `NNN.webp` | a sticker | `format!("{position:03}.{ext}")` (`library/files.rs:28`): the position zero-padded to at least three digits (the cap in section 7.4 stops new adds from passing position 999; a legacy pack past it keeps four-digit names), a dot, the format in lower case. Must equal the row's `stickers.file_name`. |
| `thumbnail.png`, `thumbnail.webp` | the pack's Thumbnail | `library/files.rs:33`; must equal `packs.thumbnail` |
| `.spm-tmp-<i>` | engine temp for step `i` of a pending rename plan | `library/files.rs:64`; `i` is the 0-based index into the journal's plan |
| `.spm-tmp-add-<nanos>-<seq>` | a staged copy (import, Editor save, replace, Send to pack, thumbnail), not yet adopted | `library/files.rs:80`; `<nanos>` = Unix time in ns, `<seq>` = a per-process counter |

- The prefix `.spm-tmp-` is reserved (`library/files.rs:24`). Any name starting with it is a
  temp; the app never treats one as a sticker, and sweeps them when no journal is pending
  (section 6.3). The leading dot keeps temps out of the `001.png…` sequence the owner drags
  into @Stickers (ADR-0004).
- Positions are 1-based and contiguous, so the names of a pack with N stickers are exactly
  `001…N` with each sticker's own extension: PNG and WEBP may mix in one pack (SPEC §3).
- A pack holds at most 999 stickers (`PACK_HARD_MAX_STICKERS`, section 7.4), so a name never
  grows past three digits: `1000.png` would sort before `101.png`. 120 stays a warning
  (ADR-0003). A pack already past 999 (files edited outside the app) is not repaired by the
  cap, which only refuses additions; its extra names are four digits.
- No escaping exists or is needed: Short Names are ASCII letters, digits and single
  underscores (section 5.2), and sticker names are generated.
- **Case.** The app writes lower-case extensions and compares names exactly. On the Mac's
  case-insensitive APFS, a file renamed outside the app to `001.PNG` is still a file at
  `001.png`, so it does not read as Missing. **[code only]** Missing is derived from
  `fs::metadata(..).is_file()` (`library/desync.rs:29` `file_info`); the rename engine checks
  names with `exists()` (`library/files.rs:255`, `:342`, `:363`); both resolve case the same
  way on APFS. Because of `is_file()`, a directory named `001.png` reads as Missing.
- Collisions: an operation never overwrites a file. Before committing, a plan whose target
  name is held by a file the plan does not itself move away is refused with "… is in the
  way" (`library/files.rs:251-263`).

## 4. The database: `library.db`

### 4.1 Connection rules

- A standard SQLite 3 file (the app links rusqlite 0.32 with bundled SQLite,
  `src-tauri/Cargo.toml:29`). Text is UTF-8.
- No pragmas are persisted: default page size, rollback journal (`journal_mode=DELETE`, not
  WAL). A crash mid-transaction can leave a hot `library.db-journal`; never delete it by hand,
  or the database is left half-written. Only a read-write connection can roll it back: a
  read-only one fails on it ("attempt to write a readonly database"; reproduced with SQLite
  3.54).
  **[code only]** v1 recovers it before validating (SPM-129): `validate_intact` calls
  `db::recover_hot_journal` (`library/mod.rs:66`, `db.rs:55-66`) right before its read-only
  open (`library/mod.rs:67`, `db.rs:39-41`). When `library.db-journal` exists, that opens
  `library.db` read-write once, without `SQLITE_OPEN_CREATE`, and reads `sqlite_master`; that
  first read makes SQLite roll the hot journal back and delete it (SQLite decides whether the
  journal is hot; a zeroed header is not). Errors are ignored, so a Library on a read-only
  medium still fails the read-only validation, with the same error as before. Every
  validation path gets the recovery: `library::open` (`library/mod.rs:108`), the status check
  (`commands.rs:52` in `build_state_dto`) and re-pointing (`commands.rs:146`). Validation is
  therefore not strictly read-only: it can roll the database back to its last commit. A v3
  reader must do the same: open read-write (or otherwise let SQLite roll back) before any
  read-only validation. See Open questions, item 7.
- The read-write connection `library::open` returns sets `PRAGMA foreign_keys = ON` (pack
  deletion relies on the cascades) and `PRAGMA busy_timeout = 5000` (`library/mod.rs:111`).
  Neither pragma is set on the read-only validation connections (section 1.1;
  `library/mod.rs:67` `db::open_readonly`, from `library::open` at `library/mod.rs:108` and
  from the status check at `commands.rs:52`), on the hot-journal recovery connection, or on
  creation's connection (`create_fresh` → `db::create_and_migrate`, `db.rs:33-35`).
- Each command opens its own connection (`pack_commands.rs:57` `with_library`); nothing keeps
  one open between commands.

### 4.2 Tables

Created by the migrations in `src-tauri/migrations/` (sections 4.4-4.5). `schema_migrations`
is created by the runner itself, before the migrations (`db.rs:70-77`).

**`schema_migrations`**: which migrations ran.

| Column | Type | Meaning |
|---|---|---|
| `version` | INTEGER PRIMARY KEY | migration number, 1-based = index in the runner's list + 1 |
| `name` | TEXT NOT NULL | `0001_init`, `0002_domain`, `0003_pack_order` |
| `applied_at` | TEXT NOT NULL DEFAULT `datetime('now')` | UTC, `YYYY-MM-DD HH:MM:SS`; never read |

**`meta`** (0001): key/value pairs.

| Column | Type | Meaning |
|---|---|---|
| `key` | TEXT PRIMARY KEY NOT NULL | |
| `value` | TEXT NOT NULL | |

Rows: `schema_kind = 'stickerpack-library'` (the Library marker, required),
`created_at = <UTC datetime>` (written once, never read). No other keys.

**`packs`** (0002, plus `sort_order` from 0003): one row per Pack.

| Column | Type and constraint | Meaning |
|---|---|---|
| `id` | INTEGER PRIMARY KEY | rowid; stable for the pack's life. No AUTOINCREMENT, so SQLite can reuse the id of a deleted highest pack: a v3 cache keyed by id must not outlive a delete |
| `title` | TEXT NOT NULL | the Title, stored trimmed (section 5.1), 1-64 characters (Unicode scalar values, `library/packs.rs:507-516`) |
| `short_name` | TEXT NOT NULL COLLATE NOCASE UNIQUE | the Short Name; also the pack folder's name |
| `status` | TEXT NOT NULL DEFAULT `'draft'` CHECK IN (`'draft'`, `'live'`) | Draft or Live |
| `thumbnail` | TEXT, nullable | `thumbnail.png` / `thumbnail.webp`, or NULL for none |
| `folder_rename_from` | TEXT, nullable | the old folder name while a Short Name edit's folder rename is pending; NULL otherwise |
| `created_at` | TEXT NOT NULL DEFAULT `datetime('now')` | UTC; never read **[code only]** |
| `sort_order` | INTEGER NOT NULL DEFAULT 0 | the Pack list's display order, 1 = top; display only, names nothing on disk |

**`stickers`** (0002): one row per Sticker.

| Column | Type and constraint | Meaning |
|---|---|---|
| `id` | INTEGER PRIMARY KEY | rowid; kept across reorder and replace. No AUTOINCREMENT, so the id of a deleted highest sticker can be reused (as `packs.id`) |
| `pack_id` | INTEGER NOT NULL REFERENCES packs(id) ON DELETE CASCADE | the one pack it belongs to (ADR-0002) |
| `position` | INTEGER NOT NULL CHECK (position >= 1) | 1-based place in the pack |
| `file_name` | TEXT NOT NULL | `NNN.<format>`, section 3 |
| `format` | TEXT NOT NULL CHECK IN (`'png'`, `'webp'`) | the image format, = the file's extension |
| `emoji_string` | TEXT NOT NULL DEFAULT `''` | the Emoji String, section 7.3 |
| | UNIQUE (pack_id, position), UNIQUE (pack_id, file_name) | immediate, not deferrable |

**`rename_journal`** (0002): at most one pending rename plan per pack (section 6).

| Column | Type and constraint | Meaning |
|---|---|---|
| `pack_id` | INTEGER PRIMARY KEY REFERENCES packs(id) ON DELETE CASCADE | |
| `plan` | TEXT NOT NULL | JSON array of steps, section 6.1 |
| `phase` | INTEGER NOT NULL DEFAULT 0 CHECK IN (0, 1) | 0 = phase 1 (vacate) not confirmed complete; 1 = confirmed |

No indexes beyond the ones the PRIMARY KEY and UNIQUE constraints create; no views or
triggers.

### 4.3 Invariants a writer must keep

After every completed operation (enforced by code, not by constraints, unless noted):

1. A pack's positions are exactly 1..N (ADR-0003; `library/stickers.rs:311-356` `write_rows`
   checks that no row is left out).
2. `file_name = printf('%03d.%s', position, format)` for every sticker
   (`library/stickers.rs:324`).
3. Every pack has its folder once committed (ADR-0004), at `short_name`, or at
   `folder_rename_from` while that is set.
4. Every sticker's file exists, unless the sticker is Missing (section 8). Missing is never
   stored: it is derived from file presence each time (`library/schema.rs:3`).
5. `thumbnail` is NULL or names the file `thumbnail.<ext>` in the pack folder.
6. `rename_journal` is empty for a pack once its operation finished.
7. Short Names are unique case-insensitively (constraint), and also never equal, case
   insensitively, another pack's pending `folder_rename_from` (`library/packs.rs:36-46`).
8. `sort_order` is 1..N in a healthy Library. A gap can survive a deletion (only a reorder
   rewrites the whole order, `library/packs.rs:476-490`), so readers sort by
   `(sort_order, id)` (`library/schema.rs:131`).

What lives where:

| Data | Where |
|---|---|
| Title, Status, Emoji Strings, Pack list order | database only |
| Short Name | database, and the pack folder's name |
| Sticker order | database (`position`), and the file names |
| Sticker format | database (`format`), the file extension, and the file's content |
| Image pixels | files only |
| Thumbnail presence | database (`thumbnail`) and the file |
| Missing state | nowhere; derived from file presence |
| An operation in flight | `rename_journal` plus `.spm-tmp-*` files; `folder_rename_from` |

### 4.4 Schema versions

| Version | Migration | Added | Era |
|---|---|---|---|
| 1 | `0001_init.sql` | `meta` (+ the runner's `schema_migrations`) | SPM-1, before any pack existed |
| 2 | `0002_domain.sql` | `packs`, `stickers`, `rename_journal` | SPM-2 |
| 3 | `0003_pack_order.sql` | `packs.sort_order`, backfilled | SPM-25; current |

The schema version is `COALESCE(MAX(schema_migrations.version), 0)` (`db.rs:117-122`).

### 4.5 Upgrade on open (ADR-0007)

Every command that touches the Library calls `library::open` (`library/mod.rs:107-117`):

1. `validate_intact` (section 1.1), which first lets SQLite roll back a hot journal
   (section 4.1).
2. Open read-write, set the pragmas (section 4.1).
3. If the version is below the number of migrations the build knows, run `db::migrate`
   (`db.rs:70-106`): `CREATE TABLE IF NOT EXISTS schema_migrations`, then ONE transaction that,
   for each known version not yet in `schema_migrations`, runs its SQL and inserts
   `(version, name)`. Any failure rolls the whole upgrade back; the open fails.
4. A database at or above the build's version is left alone: a newer Library opens, and
   unknown tables or columns are ignored (`SELECT *` with columns read by name,
   `library/schema.rs:90-117`).

The steps from each older version:

- **1 → 3**: create `packs`, `stickers`, `rename_journal` (0002); add `sort_order` (0003). No
  packs exist, so the backfill changes nothing.
- **2 → 3**: `ALTER TABLE packs ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`, then
  `UPDATE packs SET sort_order = (SELECT COUNT(*) FROM packs AS later WHERE later.id >= packs.id)`:
  newest pack (highest id) on top. No file or folder changes.

Migrations are forward-only; a shipped one is never edited (`db.rs:17-19`). Downgrades are
unsupported (ADR-0007).

**Compatibility direction** (owner decision 2026-12-13): v3 and later must read any pre-v3
Library (schema 1-3) and may upgrade it to their own schema. A Library v3 has upgraded or
created need not stay openable by a pre-v3 app; both carry the marker of Open question 10.

What v1 does when it meets a newer Library: it does not refuse it. Any
`MAX(schema_migrations.version)` at or above 3 counts as current (`db.rs:117-122`), so v1 opens
the Library without migrating or writing anything (`db.rs:121` `is_current`) and then reads
and writes it as schema 3:

- **Reads** select whole rows and take each column by name, with strict `status` and
  `format` parsing (`library/schema.rs:90-160`, `:96-98`, `:111-114`). A renamed or dropped
  column, or a new `status` or `format` value, fails the read, all or nothing for that pack
  or list.
- **Pack reads change files first.** Every read of a pack's stickers starts with
  `open_pack_files` (`library/packs.rs:344-351`; for the Pack view `library/desync.rs:204-206`):
  it settles a pending folder rename, recreates a missing pack folder, rolls a pending rename
  plan forward and sweeps temps. So v1 can change the files of a newer Library even when the
  read that follows then fails.
- **Writes** name their columns explicitly (`library/packs.rs:191`, `library/stickers.rs:336`),
  so an insert fails on a new NOT NULL column without a default; other writes can succeed and
  leave rows v3 does not expect (ADR-0007 Consequences).

v1 refuses cleanly, read-only and before any write, only when `validate_intact` fails
(section 1.1), for example when `meta.schema_kind` is not `'stickerpack-library'`. See Open
questions.

## 5. Pack rules

### 5.1 Title

Trimmed of leading and trailing Unicode White_Space (Rust `str::trim`, `library/packs.rs:508`;
JavaScript's `trim()` differs: it also trims U+FEFF and keeps U+0085), then 1-64 characters
(`TITLE_MAX_CHARS`), counted as Unicode scalar values (`chars().count()`,
`library/packs.rs:507-516`). Free text otherwise. Always editable.

### 5.2 Short Name

Validated in the core (`library/packs.rs:521-546`), not only in the UI:

- 1-64 characters (`SHORT_NAME_MAX_CHARS`); ASCII letters, digits and `_` only;
- first character an ASCII letter; no `__`;
- not a Windows reserved device name, case-insensitively: `con`, `prn`, `aux`, `nul`,
  `com0`-`com9`, `lpt0`-`lpt9` (`library/packs.rs:551-561`);
- unique in the Library, case-insensitively, counting other packs' pending
  `folder_rename_from` values too (`library/packs.rs:36-46`);
- editable only while Draft (`library/packs.rs:262-267`).

Auto-derivation from a Title (`library/packs.rs:569-597` `auto_short_name`): keep ASCII
letters and digits, lower-cased; each run of anything else becomes one `_` between kept
characters (never leading or trailing); no kept characters gives `pack`; a leading digit
gets a `pack_` prefix; cut to 64 characters, trailing `_` trimmed; a reserved result gets a
`_pack` suffix. Uniqueness (`library/packs.rs:82-90`): try `base`, then `base_2`, `base_3`,
…, up to 10 000, skipping a name a pack uses and a name whose folder exists and is not empty;
the suffixed form keeps the result within 64 characters without a trailing or doubled `_`
(`library/packs.rs:74-78`). A typed Short Name that is taken is refused, never suffixed.

### 5.3 Status

`draft` or `live`, toggled both ways; Live only locks the Short Name (SPEC §3). It does not
change files.

### 5.4 Pack list order

New packs go on top: `UPDATE packs SET sort_order = sort_order + 1`, then insert with
`sort_order = 1`, in the creating transaction (`library/packs.rs:188-194`). Reorder rewrites
every pack's `sort_order` as 1..N in one transaction (`library/packs.rs:128-157`). Delete
decrements every `sort_order` above the deleted one (`library/packs.rs:486-489`).

## 6. Writing files: the crash-safe protocol (ADR-0004)

Every change to a pack's files goes through one engine (`library/files.rs:229-302`
`apply_plan_with_fault`). Sticker operations build their plan in one place
(`library/stickers.rs:285-309` `apply_new_order_with_fault`).

### 6.1 The plan

A JSON array (`serde_json::to_string` of `Vec<Step>`, compact, keys in this order):

```json
[{"from":"003.png","to":"001.png"},{"from":"001.png","to":"002.png"},{"from":"002.webp","to":"003.webp"}]
```

- `from`: a current file name in the pack folder, or a staged `.spm-tmp-add-…` name.
- `to`: the final name, or `null` to delete the file.
- Order: delete steps first (deleted stickers, then extra files such as a replaced sticker's
  old file), then one rename step per slot of the new order whose file name changes, in
  position order (`library/stickers.rs:294-307`). A file that keeps its name has no step.

### 6.2 Running an operation, step by step

1. **Settle the pack folder** (`library/packs.rs:344-352` `open_pack_files`): finish a pending
   folder rename (6.4); recreate the pack folder if it was deleted outside the app; recover
   (6.3, roll forward and sweep).
2. **Stage** new files: copy each source to `.spm-tmp-add-<nanos>-<seq>` in the pack folder and
   compare the copy byte for byte with the source (`library/files.rs:74-103`). A file that
   fails validation (section 7) is rejected before staging.
3. **Roll forward** any pending journal for this pack again, without sweeping, so this
   operation's staged copies survive (`library/files.rs:237`, `:397-399`).
4. **Pre-commit guard**: every `to` name must be free, unless some step's `from` is that
   name (`library/files.rs:251-263`). Otherwise fail; nothing is committed.
5. **Commit the decision**, one transaction (`library/files.rs:265-280`):
   `INSERT INTO rename_journal (pack_id, plan)` (phase 0), plus the final row state:
   1. delete the removed stickers' rows;
   2. vacate: `UPDATE stickers SET position = position + 1000000, file_name = '.dbtmp-' || id
      WHERE pack_id = ?` (SQLite cannot defer the UNIQUE pairs; `library/stickers.rs:317-321`);
   3. for each slot in order: `UPDATE` the kept row's `position`, `file_name`, `format`, or
      `INSERT` a new row with its Emoji String;
   4. any row still above 1 000 000 is an internal error and aborts the transaction.

   A plan with no steps (nothing to rename) commits only the row changes, with no journal.
6. **Phase 1, vacate**: for each step `i` in order, if `from` exists, rename it to
   `.spm-tmp-<i>` (`library/files.rs:338-351`). An absent `from` (a Missing sticker) is
   skipped. An existing `.spm-tmp-<i>` at this point is tampering: error.
7. **Mark phase 1**: `UPDATE rename_journal SET phase = 1` (`library/files.rs:306-313`).
8. **Phase 2, place**: for each step `i` in order, if `.spm-tmp-<i>` exists, rename it to `to`
   (error if `to` exists: tampering) or delete it when `to` is null
   (`library/files.rs:356-382`).
9. **Clear the journal**: `DELETE FROM rename_journal WHERE pack_id = ?`.

After step 5 the operation must complete: everything later is roll-forward. On a failure
before the commit, the caller deletes its staged copies only when it can confirm no journal
is pending (`library/stickers.rs:361-367`); otherwise recovery handles them.

### 6.3 Recovery

`recover` runs, per pack, on pack open, manual refresh, each show of the Pack list, and
before any operation on the pack's files; never at app start (ADR-0004 and its SPM-25
amendment; SPEC §4; `library/desync.rs:204-205`, `library/packs.rs:344-352`). **Merely showing
the Pack list writes to disk**: `list_pack_facts` (`library/desync.rs:125-133`) runs
`open_pack_files` for every pack, which settles folder renames, recreates missing pack folders
and sweeps temps. So do the sticker previews, Open in explorer, Edit and drag-out, through
`sticker_file_path` (`library/desync.rs:245-249`); the thumbnail's preview, Open in explorer
and drag-out, through `thumbnail_file_path` (`library/desync.rs:258-260`;
`pack_commands.rs:371`, `:397`; `drag_commands.rs:103`); and the pack view, refreshed after
every operation, through `load_pack_view` (`library/desync.rs:200-205`).

| State found | Recovery (`library/files.rs:389-426`) |
|---|---|
| no journal row | delete every `.spm-tmp-*` file in the pack folder: they can only be staged copies from before a commit |
| journal, `phase = 0` | vacate pass for every step whose `from` still exists (error if its temp exists too: tampering), set `phase = 1`, then the place pass, then delete the journal row, then sweep |
| journal, `phase = 1` | place pass only (a `from` name may already hold a placed file), delete the journal row, sweep |
| a final name occupied while its temp remains | error ("modified outside the app"); recovery stops at that step, the steps before it stay done (a phase-0 recovery has already vacated and marked, `library/files.rs:415-418`; `place`, `:356-382`), and the journal stays |

Each crash point therefore replays to the committed state:

| Crash after | On disk | Journal | Recovery result |
|---|---|---|---|
| staging, before the commit | staged `.spm-tmp-add-*` | none | temps swept; rows unchanged |
| the commit | original names | phase 0 | full vacate + place |
| part of phase 1 | some originals, some `.spm-tmp-<i>` | phase 0 | vacate the rest + place |
| phase 1, before the mark | all `.spm-tmp-<i>` | phase 0 | vacate finds nothing; place |
| the mark / part of phase 2 | some finals, some temps | phase 1 | place the remaining temps |
| phase 2, before clearing | all finals | phase 1 | nothing to place; row deleted |
| a recovery interrupted mid-way | as above | phase 0 if it died in its own vacate pass, else phase 1 (recovery marks it too) | replays cleanly (ADR-0004 SPM-100 amendment) |

Sample: `tests/fixtures/library-format/interrupted-reorder/`.

### 6.4 Pack folders

All four follow "commit first" (ADR-0004; `library/packs.rs`):

- **Create** (`:166-215`): one transaction: make room in `sort_order`, insert the row, create
  the folder (an existing EMPTY folder is adopted; a non-empty one fails the create), commit.
  If the commit fails, a folder it created is removed again (best effort).
- **Delete** (`:458-503`): refuse unless `short_name` and any `folder_rename_from` pass Short
  Name validation (no separators or dots, so no recursive delete outside the Library); one
  transaction deletes the row (cascading `stickers` and `rename_journal`) and closes the
  `sort_order` gap; commit; then delete both folders recursively. A folder that cannot be
  deleted is reported, never a row pointing at nothing.
- **Short Name edit** (Draft, `:254-297`): settle any earlier pending rename; if the new name
  differs other than by case and its folder exists, it must be empty and is removed first;
  one statement sets `short_name = new, folder_rename_from = old`; then settle:
- **Settle** (`:304-337` `settle_pack_folder`), when `folder_rename_from` is set, comparing
  folder names exactly (case-sensitive, even on APFS):

  | old folder | new folder | Action |
  |---|---|---|
  | present | absent | rename old → new, clear the marker |
  | absent | either | clear the marker (already renamed, or gone: stickers read Missing) |
  | present | present | error, nothing touched: modified outside the app |

  A rename that fails (a folder held open) keeps the edit and the marker; the next open
  retries. Sample: `tests/fixtures/library-format/pending-folder-rename/`.

### 6.5 What each operation writes

| Operation | Rows | Plan |
|---|---|---|
| Import / Editor save as new sticker (`library/stickers.rs:375`; refused whole past 999 stickers, section 7.4) | rows appended at the end with the given Emoji String (empty for an import); the core supports insertion at a position, but no command uses it (`pack_commands.rs:99`, `save_commands.rs:182`) | staged → `NNN.ext` |
| Reorder sticker (`:439`) | positions and names | renames for every changed slot |
| Delete stickers, Missing ones too (`:480`) | delete rows, renumber | delete steps, then renames |
| Replace a sticker's file (`:525`) | same id, position, Emoji String; `format` may change | delete the old name (if present), staged → `NNN.<new ext>` |
| Set Emoji String (`:498`) | `UPDATE stickers SET emoji_string` (stripped, 7.3) | none (no files) |
| Send to pack (`:593`; refused whole when the target cannot hold every copy, section 7.4) | target: new rows at the end with copied Emoji Strings; source (Move only): delete + renumber | target plan, committed and completed first; then the source plan |
| Set thumbnail (`library/packs.rs:376`) | `packs.thumbnail` | delete the old thumbnail (if any), staged → `thumbnail.<ext>` |
| Delete thumbnail (`:417`) | `packs.thumbnail = NULL` | delete `thumbnail.<ext>` |
| Title, Status | one UPDATE each | none |
| Pack list order | one UPDATE per pack, in one transaction (`library/packs.rs:128-137`) | none |

Send to pack (ADR-0004, SPEC §5): every selected sticker must be present (a Missing one blocks
the send); all copies are staged and verified before anything commits; any copy failure
deletes the staged copies and changes nothing. The two packs are not jointly atomic: a
failure in the source's delete phase leaves the copies committed and is reported.

## 7. Image and Emoji String rules

Limits come from `src/shared/limits.json`, compiled into Rust by `build.rs` (`limits.rs`);
1 KB = 1024 bytes (`limits.rs:7`).

### 7.1 Files entering a pack

Every file is validated when it enters a pack, by import, drop-in replacement, or Editor
save (`library/stickers.rs:138-176`, thumbnails `:182-220`). Send to pack, the fourth way in,
validates nothing: it only stages byte-verified copies (`library/stickers.rs:630-636`,
`stage_copy`), so a file changed outside the app enters the target pack unchecked.
**[code only]**

| Check | Sticker | Thumbnail |
|---|---|---|
| Extension (case-insensitive) | `.png` or `.webp` | same |
| Content signature | PNG: `89 50 4E 47 0D 0A 1A 0A`; WEBP: `RIFF` at 0 and `WEBP` at 8 | same |
| File size | ≤ 512 KB (524 288 bytes) | ≤ 128 KB (131 072 bytes) |
| Pixel size, from the header only (no full decode) | longest side exactly 512, the other ≤ 512 | exactly 100×100 |

**[code only]** The checks are the signature and the header dimensions only, so an animated
WEBP (VP8X) or an APNG of the right size and bytes is accepted as a static sticker. See Open
questions.

Files are stored byte for byte as validated: the Library never re-encodes. Files already in
the Library are not re-validated on open; the pack view reads only their size and header
dimensions (`library/desync.rs:28-35`), shown as unknown for a damaged file.

### 7.2 What the Editor writes (SPEC §6 Save)

The Editor flattens the canvas and encodes it (`editor/encode.rs`):

- **PNG**: RGBA8, compression "Best", adaptive row filters (`editor/encode.rs:109-115`),
  encoded once; too large means not saved (the dialog offers WEBP).
- **WEBP**: lossless first (libwebp effort 75, `editor/encode.rs:36`); if over the cap, lossy
  with a binary search for the highest quality 0-100 that fits (`editor/encode.rs:71-93`),
  alpha compressed losslessly; none fits means not saved.

The result goes through the same validation as an import before it enters the pack
(`save_commands.rs:163-202`). Readers should accept any valid PNG or WEBP within the rules
of 7.1; imported files were never re-encoded.

### 7.3 Emoji String

- Stored as UTF-8 text, at most what the user typed. Since SPM-39 (owner decision
  2026-11-27) each save keeps only the grapheme clusters (extended, UAX #29) that contain at
  least one character with the Unicode Emoji property, Emoji 16.0
  (`library/stickers.rs:106-108`, `emoji_property.rs`). Note that the Emoji property includes
  `#`, `*`, `0`-`9`, `©` and `®`, so `123` survives. Strings stored before SPM-39 are never
  rewritten: **readers must accept any text**.
- Count = grapheme clusters that are not all whitespace (Unicode White_Space or U+FEFF)
  (`library/stickers.rs:87-92`). Outside 1-20 is a warning, never a block. Empty is allowed.
- An import starts with an empty string; an Editor save as a new sticker uses the Emoji tab's
  value, stripped (`save_commands.rs:180`); a replace keeps the sticker's string; Send to pack
  copies the string as stored.

### 7.4 Pack and Telegram rules

- More than 120 stickers in a pack: a warning only (`library/stickers.rs:111-113`, SPEC §3).
- More than **999** stickers in a pack: refused. `pack.hardMaxStickers` in
  `src/shared/limits.json` becomes `PACK_HARD_MAX_STICKERS` in `limits.rs` (`build.rs` requires
  it to lie between `pack.maxStickers` and 999). `pack_full_error`
  (`library/stickers.rs:121`) builds the refusal, and the two operations that add stickers call
  it before copying or changing anything: `add_stickers` (import and Editor save as new
  sticker, one sticker or many) and `send_to_pack` (checked against the target). The
  whole operation is refused, never a part of it, and the message names the limit and
  how far over the 120 limit it would go, never naming 999: "Adding 5 would put you 882
  stickers over the 120-sticker limit; this pack can't take that many more." ("the target pack"
  for Send to pack; "You are 879 stickers over the 120-sticker limit; this pack can't take any
  more." when the pack is already full). Only files that pass the
  sticker rules count toward an import. Replace, reorder, delete and Emoji String edits add
  nothing and are never refused by it.
- Telegram's rules the code enforces are the ones above (sticker size and bytes, thumbnail
  size and bytes, Short Name slug, Title length) plus the warnings. No WhatsApp rule exists
  in the code.

## 8. Concurrency and tolerance

- **One writer, in-process only.** All Library commands of one app process run one at a time
  under `LibraryLock` (`pack_commands.rs:23-75`); the rename engine assumes per-pack
  serialized calls (ADR-0004). **[code only]** Nothing guards against a second process: no
  lock file, no single-instance plugin, and SQLite's busy timeout covers only the database,
  not the file renames. Two running copies of the app on one Library could corrupt it. On
  macOS, Launch Services normally will not start a second copy of the same bundle; the
  realistic risk is two different apps on one Library (a dev build next to the installed one,
  or v1 next to v3). Any v1 read sweeps `.spm-tmp-*` files when no journal is pending (section
  6.3), so one app can delete the other's staged copies. Owner decision 2026-12-13: not
  guarded, accepted (Open question 3).
- **Missing sticker**: the row's file is absent. Shown as Missing; the slot can be reordered,
  deleted, or have its Emoji String edited; Replace fixes it; Edit and Send are refused
  (ADR-0003, SPEC §5). Its rename steps are skipped (6.2 step 6).
- **Missing thumbnail**: shown as missing (`library/desync.rs:235`); the row keeps its name.
- **Missing pack folder**: recreated empty on the next open; its stickers read as Missing
  (ADR-0004).
- **Extra files** in a pack folder (unknown names, `Thumbs.db`, `.DS_Store`) are ignored,
  unless one occupies a name a plan wants: then the operation is refused before its commit.
- **Stray temps** with no journal are deleted on the next open or operation (6.3).
- **Extra folders** in the Library that no pack names are ignored; auto-derivation never
  adopts a non-empty one, and a typed Short Name whose folder is non-empty is refused
  (`library/packs.rs:198-200`, `:279-285`). Empty ones are adopted. **[code only]** A folder
  Finder has opened often holds `.DS_Store`, so it is not empty and is not adopted; a regular
  file with the pack's name also counts as taken (`library/packs.rs:53-62` `folder_is_free`).
- **Files whose content changed** outside the app are not detected.
- **Unknown tables or columns** (a newer Library) are ignored; an unknown `status` or
  `format` value, which the CHECK constraints otherwise prevent, fails the read
  (`library/schema.rs:90-117`). Rows are collected all or nothing (`library/schema.rs:136`,
  `:160`): one bad pack row fails every pack listing; one bad sticker row fails that pack's
  view, and the Pack list then shows that pack with a check error.

## Open questions

Behaviour the code implies but no doc settles, and places where code and docs (or code
comments) disagree.
Not resolved here, except where marked **Decided**.

1. **Positions past 999** (section 3). **Decided** (owner, 2026-12-13; implemented, SPM-130):
   a hard cap of 999 stickers per pack. `{:03}` would give `1000.png`, which breaks filename
   sort order for @Stickers (before `101.png`), and nothing capped a pack before. The cap
   is enforced in the Rust core (section 7.4), so no caller can exceed it; 120 stays a
   warning. A cap at 120 would save no space: names stay three digits either way. ADR-0003 says
   positions are "zero-padded to three digits" and that 120 is "not a Library limit": 120
   still is not; 999 is.
2. **[stale comment] Emoji String storage.** `pack_commands.rs:275` documents
   `set_emoji_string` as "Store an Emoji String exactly as typed"; the core it calls strips
   everything that is not an emoji (`library/stickers.rs:492-498`, owner decision 2026-11-27,
   SPM-39), as SPEC §5 says. The code comment is stale.
3. **[code only] Second process.** **Decided** (owner, 2026-12-13): not guarded, accepted.
   The facts: no lock stops two apps from writing one Library at once (section 8), and any v1
   read sweeps `.spm-tmp-*` files when no journal is pending, so one app can delete the other's
   staged copies.
4. **[code only] Corrupt `config.json` stops the app at start** (section 1.2), with no way to
   fix it from the app. The "never silently reset" rule is documented in code only
   (`config.rs:97-99`).
5. **[code only] `created_at` columns** (`meta`, `packs`) and `schema_migrations.applied_at`
   are written and never read. Keep writing them in v3 (for compatibility, cheap) or ignore?
6. **[code only] Case on APFS.** Sticker files are looked up by name (Missing through
   `fs::metadata(..).is_file()`, `library/desync.rs:29`; the rename engine through `exists()`,
   `library/files.rs:255`, `:342`, `:363`), which is case-insensitive on the Mac, while folder
   settling compares names exactly
   (`library/packs.rs:236-247`). A sticker renamed outside the app to `001.PNG` is therefore
   not Missing, but the next rename plan moves it by its stored lower-case name, which APFS
   resolves to the same file.
7. **[code only] Hot journal.** The rollback journal (`library.db-journal`) is SQLite's own
   crash recovery for the database. Before SPM-129, v1 could not open a Library while a hot
   journal existed: its read-only validation failed, so a crash during a commit left the
   Library Invalid until something opened it read-write. **Decided** (owner, 2026-12-13;
   fixed by SPM-129): v1 now lets SQLite roll the journal back with one read-write open before
   validating (section 4.1); v3 must do the same, and never delete the journal. For context,
   WAL was the alternative considered: in a quick test (SQLite 3.54, 2026-12-13) a read-only
   open after a crash with frames still in `-wal` succeeded, with and without the `-shm`
   file. But `journal_mode=WAL` persists in the database file, so v1 would then run in WAL
   too: a format change both apps inherit, adding `-wal` and `-shm` files and changing what a
   backup must copy.
8. **[code only] Validation gaps** (section 7.1). Animated images: an animated WEBP or APNG
   of the right size and bytes passes validation as a static sticker. **Decided** (owner,
   2026-12-13): v3 accepts an animated WEBP or APNG by keeping its first frame; a static
   WEBP stays accepted as now. Keeping the first frame means re-encoding it, an exception to
   section 7.1's byte-for-byte rule for that import. Video or animated packs are a distant
   v5+ idea. Still open: Send to pack validates nothing, so a file changed outside the app
   enters the target pack unchecked; should v3 validate it like an import? And what does v3
   do with animated files already inside a pre-v3 Library: read them as-is, or convert them
   to their first frame?
9. **[code only] Corrupt rename plan.** A `rename_journal.plan` that is not valid JSON makes
   `load_journal` return an error (`library/files.rs:139-141`), which stops that pack's
   recovery, so the pack cannot be opened until the row is fixed by hand. What should v3 do
   with it?
10. **[code only] v1 on a newer Library** (section 4.5): v1 opens a Library whose schema is
    above 3 and writes it as schema 3, instead of refusing. **Decided** (owner, 2026-12-13):
    when v3 upgrades a Library it changes `meta.schema_kind` (or an equivalent marker that v1's
    `validate_intact` checks), so v1 refuses it cleanly, read-only and before any write. The
    same marker goes on a Library v3 creates: that follows from the owner's decision
    (2026-12-13), whose purpose is that v1 refuses any v3-format Library. This document
    describes v1's behaviour as it is.

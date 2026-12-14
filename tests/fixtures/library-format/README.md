# Sample Libraries (SPM-128)

Small Libraries in the format `docs/library-format.md` describes, for the v3 rebuild to open
and for anyone checking the spec. Each folder is a whole Library (`library.db` plus its pack
folders). Sticker images are solid-colour 512×4 PNG or lossless WEBP files of 32-101 bytes;
the thumbnail is 100×100 (225 bytes).

| Folder | Schema | What it covers |
|---|---|---|
| `empty/` | 3 | A fresh Library: the database and nothing else. |
| `two-packs/` | 3 | Pack `cats` ("Cats & Dogs", Draft): created as `cats_dogs`, then a Short Name edit renamed it and its folder; three stickers mixing PNG and WEBP, one moved from 3rd to 1st so every file was renamed; ZWJ family, flag and multi-emoji Emoji Strings; a PNG thumbnail. Pack `reactions` (Live, on top of the Pack list): a skin-tone emoji and an empty Emoji String. |
| `desync/` | 3 | Changes made outside the app: `002.png` deleted (Missing), `thumbnail.webp` deleted (thumbnail missing), an unknown `notes.txt`, a stray `.spm-tmp-add-…` staged copy with no journal (swept on open), and a non-empty `orphan_folder/` no pack names (ignored). |
| `interrupted-reorder/` | 3 | A crash mid-operation: moving sticker 3 (blue) to the top stopped after phase 2 placed its first step. The rows already describe the result; the journal (phase 1) still holds the plan; `001.png` (blue) is placed, `.spm-tmp-1` (red, becomes `002.png`) and `.spm-tmp-2` (green WEBP, becomes `003.webp`) remain. Opening the pack must finish it. |
| `pending-folder-rename/` | 3 | A Short Name edit from `old_name` to `new_name` committed, but the folder was not renamed: `folder_rename_from = 'old_name'`, folder still `old_name/`. Opening the pack renames it and clears the marker. |
| `schema-v1/` | 1 | A Library as SPM-1 left it: `schema_migrations` and `meta` only. Opening upgrades it to 3. |
| `schema-v2/` | 2 | A Library from before SPM-25: packs `first` (id 1) and `second` (id 2), one sticker each, no `packs.sort_order`. Opening upgrades it to 3 and backfills `second` on top. |

Colours, to tell files apart after renames: red `#E03030`, green `#30C040`, blue `#3060E0`,
yellow `#F0D020`, grey `#808080` at half alpha.

## How they were made, and how they were checked

They are hand-built by `build.py`, not written by the app: running the Rust code needs a full
dependency build, which no worktree had cached and which needs the owner's OK. `build.py`
applies the shipped migration files from `src-tauri/migrations/` unchanged, the way
`db::migrate` does, and replays the Rust core's SQL and file steps statement for statement;
each function names the Rust function it mirrors. It then re-reads every fixture and asserts
the format's invariants (schema marker and version, contiguous positions, order-encoded names,
image signatures and sizes, folder per pack, expected temps). The WEBP files were also
decoded with macOS ImageIO (`sips`) to check their pixels.

Opening each fixture with the real `library::open` and `desync::open_pack` is done by
`src-tauri/src/library/fixture_tests.rs` (SPM-133): it copies each folder to a temp dir and
asserts `docs/library-format.md`. Run it with `cargo test fixture` in `src-tauri`.

Regenerate from the repo root (macOS, Python 3 standard library only):

```sh
python3 -I tests/fixtures/library-format/build.py
```

A rebuild changes only the timestamps inside the `.db` files.

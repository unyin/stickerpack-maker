"""Build the sample Libraries under tests/fixtures/library-format/ (SPM-128).

The fixtures illustrate docs/library-format.md. They are HAND-BUILT: this
script replays, statement for statement, what the Rust Library core does
(src-tauri/src/db.rs, src-tauri/src/library/), using the shipped migration
files from src-tauri/migrations/ unchanged. Running the real Rust code was
not practical when they were made: no worktree had a cached dependency
build, and a full build needs the owner's OK. Every place below names the
Rust function it mirrors, so a reviewer can compare line by line.

Regenerate (from the repo root, macOS; Python 3 standard library only):

    python3 -I tests/fixtures/library-format/build.py

It deletes and rebuilds every fixture folder next to this script, then runs
check(), which re-reads each fixture and asserts the format's invariants.
Timestamps (`created_at`, `applied_at`) come from SQLite's datetime('now'),
so a rebuild changes the .db bytes but nothing else.
"""

import json
import shutil
import sqlite3
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
MIGRATIONS = [
    ("0001_init", REPO / "src-tauri/migrations/0001_init.sql"),
    ("0002_domain", REPO / "src-tauri/migrations/0002_domain.sql"),
    ("0003_pack_order", REPO / "src-tauri/migrations/0003_pack_order.sql"),
]
FIXTURES = [
    "empty",
    "two-packs",
    "desync",
    "interrupted-reorder",
    "pending-folder-rename",
    "schema-v1",
    "schema-v2",
]

TEMP_PREFIX = ".spm-tmp-"  # files.rs TEMP_PREFIX
VACATE_OFFSET = 1_000_000  # stickers.rs VACATE_OFFSET


# ---- Tiny, real images -------------------------------------------------------


def png(width, height, rgba):
    """A solid-colour RGBA8 PNG (colour type 6), every row filter 0."""
    row = b"\x00" + bytes(rgba) * width
    raw = row * height

    def chunk(kind, data):
        crc = zlib.crc32(kind + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


class Bits:
    """LSB-first bit writer (the VP8L bit order)."""

    def __init__(self):
        self.value = 0
        self.count = 0

    def put(self, value, width):
        self.value |= (value & ((1 << width) - 1)) << self.count
        self.count += width

    def bytes(self):
        return self.value.to_bytes((self.count + 7) // 8, "little")


def webp(width, height, rgba):
    """A solid-colour lossless WEBP (VP8L): no transforms, no colour cache,
    and five single-symbol prefix codes, so every pixel costs zero bits."""
    r, g, b, a = rgba
    bits = Bits()
    bits.put(0x2F, 8)  # VP8L signature
    bits.put(width - 1, 14)
    bits.put(height - 1, 14)
    bits.put(1 if a != 255 else 0, 1)  # alpha_is_used (a hint)
    bits.put(0, 3)  # version
    bits.put(0, 1)  # no transform
    bits.put(0, 1)  # no colour cache
    bits.put(0, 1)  # no meta prefix codes
    for symbol in (g, r, b, a):  # green, red, blue, alpha codes
        bits.put(1, 1)  # simple code
        bits.put(0, 1)  # one symbol
        bits.put(1, 1)  # 8-bit symbol
        bits.put(symbol, 8)
    bits.put(1, 1)  # distance code: simple, one 1-bit symbol 0
    bits.put(0, 1)
    bits.put(0, 1)
    bits.put(0, 1)
    data = bits.bytes()
    if len(data) % 2:
        data += b"\x00"
    chunk = b"VP8L" + struct.pack("<I", len(data)) + data
    return b"RIFF" + struct.pack("<I", 4 + len(chunk)) + b"WEBP" + chunk


def image(fmt, width, height, rgba):
    return png(width, height, rgba) if fmt == "png" else webp(width, height, rgba)


# A sticker: one side exactly 512 px, the other at most 512 (stickers.rs
# sticker_dimensions_ok). 512x4 keeps the files at about 100 bytes or less.
def sticker(fmt, rgba):
    return image(fmt, 512, 4, rgba)


RED = (0xE0, 0x30, 0x30, 0xFF)
GREEN = (0x30, 0xC0, 0x40, 0xFF)
BLUE = (0x30, 0x60, 0xE0, 0xFF)
YELLOW = (0xF0, 0xD0, 0x20, 0xFF)
GREY = (0x80, 0x80, 0x80, 0x80)


# ---- Database: db.rs ---------------------------------------------------------


def connect(db_file):
    conn = sqlite3.connect(db_file, isolation_level=None)
    # library::open (library/mod.rs): foreign keys on, 5 s busy timeout.
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def migrate(conn, upto=len(MIGRATIONS)):
    """db::migrate: schema_migrations first, then every missing migration and
    its version row in ONE transaction (version = index + 1)."""
    conn.execute(
        "CREATE TABLE IF NOT EXISTS schema_migrations (\n"
        "             version    INTEGER PRIMARY KEY,\n"
        "             name       TEXT NOT NULL,\n"
        "             applied_at TEXT NOT NULL DEFAULT (datetime('now'))\n"
        "         );"
    )
    script = ["BEGIN;"]
    for index, (name, path) in enumerate(MIGRATIONS[:upto]):
        version = index + 1
        if conn.execute("SELECT 1 FROM schema_migrations WHERE version = ?", (version,)).fetchone():
            continue
        script.append(path.read_text())
        script.append(f"INSERT INTO schema_migrations (version, name) VALUES ({version}, '{name}');")
    script.append("COMMIT;")
    conn.executescript("\n".join(script))


def create_fresh(lib, upto=len(MIGRATIONS)):
    """library::create_fresh: a new (or empty) folder plus library.db."""
    lib.mkdir(parents=True)
    conn = connect(lib / "library.db")
    migrate(conn, upto)
    return conn


# ---- The rename engine: files.rs ---------------------------------------------

_stage_seq = 0


def stage_copy(pack_dir, data):
    """files::stage_copy: a byte-verified copy under `.spm-tmp-add-<nanos>-<seq>`.
    The nanosecond field is fixed here so the names in this script are stable."""
    global _stage_seq
    name = f"{TEMP_PREFIX}add-1765584000000000000-{_stage_seq}"
    _stage_seq += 1
    with tempfile.NamedTemporaryFile(delete=False) as source:
        source.write(data)
    shutil.copyfile(source.name, pack_dir / name)
    assert (pack_dir / name).read_bytes() == Path(source.name).read_bytes()
    Path(source.name).unlink()
    return name


def apply_plan(conn, pack_dir, pack_id, steps, mutate, stop=None):
    """files::apply_plan_with_fault. `stop` names a FaultPoint at which the
    run ends, as a crash there would ("after_commit", "after_phase1",
    "after_phase1_marked", ("phase2_step", i), "before_journal_cleanup")."""
    assert conn.execute("SELECT 1 FROM rename_journal WHERE pack_id = ?", (pack_id,)).fetchone() is None
    if not steps:
        conn.execute("BEGIN")
        mutate(conn)
        conn.execute("COMMIT")
        return
    for to in (s["to"] for s in steps if s["to"] is not None):
        vacated = any(other["from"] == to for other in steps)
        assert vacated or not (pack_dir / to).exists(), f"{to} is in the way"
    plan = json.dumps(steps, separators=(",", ":"), ensure_ascii=False)  # serde_json::to_string
    conn.execute("BEGIN")
    conn.execute("INSERT INTO rename_journal (pack_id, plan) VALUES (?, ?)", (pack_id, plan))
    mutate(conn)
    conn.execute("COMMIT")
    if stop == "after_commit":
        return
    for i, step in enumerate(steps):  # phase 1: vacate
        source = pack_dir / step["from"]
        if source.exists():
            source.rename(pack_dir / f"{TEMP_PREFIX}{i}")
    if stop == "after_phase1":
        return
    conn.execute("UPDATE rename_journal SET phase = 1 WHERE pack_id = ?", (pack_id,))
    if stop == "after_phase1_marked":
        return
    for i, step in enumerate(steps):  # phase 2: place or unlink
        temp = pack_dir / f"{TEMP_PREFIX}{i}"
        if temp.exists():
            if step["to"] is None:
                temp.unlink()
            else:
                assert not (pack_dir / step["to"]).exists()
                temp.rename(pack_dir / step["to"])
        if stop == ("phase2_step", i):
            return
    if stop == "before_journal_cleanup":
        return
    conn.execute("DELETE FROM rename_journal WHERE pack_id = ?", (pack_id,))


# ---- Sticker operations: stickers.rs -----------------------------------------


def sticker_file_name(position, fmt):
    return f"{position:03}.{fmt}"  # files::sticker_file_name


def load_stickers(conn, pack_id):
    rows = conn.execute(
        "SELECT id, position, file_name, format, emoji_string FROM stickers"
        " WHERE pack_id = ? ORDER BY position",
        (pack_id,),
    ).fetchall()
    return [dict(id=r[0], position=r[1], file_name=r[2], format=r[3], emoji=r[4]) for r in rows]


def keep(s):
    return dict(id=s["id"], file=s["file_name"], format=s["format"], emoji=s["emoji"])


def apply_new_order(conn, pack_dir, pack_id, slots, deleted=(), drop_files=(), stop=None):
    """stickers::apply_new_order: deletes first, then one rename per slot
    whose file name changes; rows go through write_rows in the same commit."""
    steps = [{"from": s["file_name"], "to": None} for s in deleted]
    steps += [{"from": name, "to": None} for name in drop_files]
    for i, slot in enumerate(slots):
        to = sticker_file_name(i + 1, slot["format"])
        if slot["file"] != to:
            steps.append({"from": slot["file"], "to": to})

    def write_rows(tx):
        for s in deleted:
            tx.execute("DELETE FROM stickers WHERE id = ?1 AND pack_id = ?2", (s["id"], pack_id))
        tx.execute(
            "UPDATE stickers SET position = position + ?1, file_name = '.dbtmp-' || id WHERE pack_id = ?2",
            (VACATE_OFFSET, pack_id),
        )
        for i, slot in enumerate(slots):
            position = i + 1
            name = sticker_file_name(position, slot["format"])
            if slot["id"] is not None:
                tx.execute(
                    "UPDATE stickers SET position = ?1, file_name = ?2, format = ?3"
                    " WHERE id = ?4 AND pack_id = ?5",
                    (position, name, slot["format"], slot["id"], pack_id),
                )
            else:
                tx.execute(
                    "INSERT INTO stickers (pack_id, position, file_name, format, emoji_string)"
                    " VALUES (?1, ?2, ?3, ?4, ?5)",
                    (pack_id, position, name, slot["format"], slot["emoji"]),
                )
        stranded = tx.execute(
            "SELECT COUNT(*) FROM stickers WHERE pack_id = ?1 AND position > ?2",
            (pack_id, VACATE_OFFSET),
        ).fetchone()[0]
        assert stranded == 0

    apply_plan(conn, pack_dir, pack_id, steps, write_rows, stop)


def add_stickers(conn, pack_dir, pack_id, items):
    """stickers::add_stickers, appending: `items` is [(format, bytes, emoji)].
    The emoji strings given here are already emoji-only (strip_to_emoji)."""
    slots = [keep(s) for s in load_stickers(conn, pack_id)]
    for fmt, data, emoji in items:
        slots.append(dict(id=None, file=stage_copy(pack_dir, data), format=fmt, emoji=emoji))
    apply_new_order(conn, pack_dir, pack_id, slots)


def reorder_sticker(conn, pack_dir, pack_id, sticker_id, new_position, stop=None):
    stickers = load_stickers(conn, pack_id)
    moved = next(s for s in stickers if s["id"] == sticker_id)
    stickers.remove(moved)
    stickers.insert(new_position - 1, moved)
    apply_new_order(conn, pack_dir, pack_id, [keep(s) for s in stickers], stop=stop)


# ---- Pack operations: packs.rs -----------------------------------------------


def create_pack(conn, lib, title, short_name, with_sort_order=True):
    """packs::create_pack (short name given; the auto-derived value is passed in).
    `with_sort_order=False` is the pre-SPM-25 insert (no sort_order column)."""
    conn.execute("BEGIN")
    if with_sort_order:
        conn.execute("UPDATE packs SET sort_order = sort_order + 1")
        conn.execute("INSERT INTO packs (title, short_name, sort_order) VALUES (?1, ?2, 1)", (title, short_name))
    else:
        conn.execute("INSERT INTO packs (title, short_name) VALUES (?1, ?2)", (title, short_name))
    pack_id = conn.execute("SELECT last_insert_rowid()").fetchone()[0]
    (lib / short_name).mkdir()
    conn.execute("COMMIT")
    return pack_id, lib / short_name


def set_status(conn, pack_id, status):
    conn.execute("UPDATE packs SET status = ?1 WHERE id = ?2", (status, pack_id))


def set_thumbnail(conn, pack_dir, pack_id, fmt, data):
    """packs::set_thumbnail_with_fault: delete step for an old thumbnail
    first, then the staged copy becomes `thumbnail.<ext>`."""
    old = conn.execute("SELECT thumbnail FROM packs WHERE id = ?", (pack_id,)).fetchone()[0]
    new_name = f"thumbnail.{fmt}"
    staged = stage_copy(pack_dir, data)
    steps = ([{"from": old, "to": None}] if old else []) + [{"from": staged, "to": new_name}]
    apply_plan(
        conn,
        pack_dir,
        pack_id,
        steps,
        lambda tx: tx.execute("UPDATE packs SET thumbnail = ?2 WHERE id = ?1", (pack_id, new_name)),
    )


def set_short_name(conn, lib, pack_id, short_name, apply_rename=True):
    """packs::set_short_name (Draft, folder free): commit the name and the
    folder_rename_from marker, rename the folder, clear the marker
    (settle_pack_folder). `apply_rename=False` stops after the commit, as a
    crash or a blocked rename would."""
    old = conn.execute("SELECT short_name FROM packs WHERE id = ?", (pack_id,)).fetchone()[0]
    conn.execute(
        "UPDATE packs SET short_name = ?1, folder_rename_from = ?2 WHERE id = ?3",
        (short_name, old, pack_id),
    )
    if not apply_rename:
        return lib / old
    (lib / old).rename(lib / short_name)
    conn.execute("UPDATE packs SET folder_rename_from = NULL WHERE id = ?1", (pack_id,))
    return lib / short_name


# ---- The fixtures ------------------------------------------------------------


def build_empty(lib):
    create_fresh(lib).close()


def build_two_packs(lib):
    conn = create_fresh(lib)
    # "Cats & Dogs" auto-derives `cats_dogs` (packs::auto_short_name); a
    # Draft Short Name edit then renames it, and its folder, to `cats`.
    cats, cats_dir = create_pack(conn, lib, "Cats & Dogs", "cats_dogs")
    cats_dir = set_short_name(conn, lib, cats, "cats")
    add_stickers(
        conn,
        cats_dir,
        cats,
        [
            ("png", sticker("png", RED), "😺"),
            ("webp", sticker("webp", GREEN), "🐶🐕"),
            ("png", sticker("png", BLUE), "👨‍👩‍👧🇫🇷"),
        ],
    )
    # Move the blue sticker (id 3) to the top: every file is renamed.
    reorder_sticker(conn, cats_dir, cats, 3, 1)
    set_thumbnail(conn, cats_dir, cats, "png", png(100, 100, YELLOW))
    # A typed Short Name, a Live pack, and an empty Emoji String.
    reactions, reactions_dir = create_pack(conn, lib, "Reactions", "reactions")
    add_stickers(
        conn,
        reactions_dir,
        reactions,
        [("webp", sticker("webp", YELLOW), "👍🏽"), ("png", sticker("png", GREY), "")],
    )
    set_status(conn, reactions, "live")
    conn.close()


def build_desync(lib):
    conn = create_fresh(lib)
    pack, pack_dir = create_pack(conn, lib, "Desync", "desync")
    add_stickers(
        conn,
        pack_dir,
        pack,
        [("png", sticker("png", RED), "🍎"), ("png", sticker("png", GREEN), "🍏"), ("webp", sticker("webp", BLUE), "🫐")],
    )
    set_thumbnail(conn, pack_dir, pack, "webp", webp(100, 100, YELLOW))
    conn.close()
    # Changes made outside the app:
    (pack_dir / "002.png").unlink()  # sticker 2 is Missing
    (pack_dir / "thumbnail.webp").unlink()  # the thumbnail is missing
    (pack_dir / "notes.txt").write_text("An unknown file: the app ignores it.\n")
    # A staged copy left by a crash before its commit: no journal, so swept.
    (pack_dir / f"{TEMP_PREFIX}add-1765584000000000000-99").write_bytes(sticker("png", GREY))
    # A non-empty folder no pack row names (e.g. left by a pack deletion that
    # could not remove it): ignored, and never adopted by a new pack.
    (lib / "orphan_folder").mkdir()
    (lib / "orphan_folder" / "001.png").write_bytes(sticker("png", GREY))


def build_interrupted_reorder(lib):
    conn = create_fresh(lib)
    pack, pack_dir = create_pack(conn, lib, "Interrupted", "interrupted")
    add_stickers(
        conn,
        pack_dir,
        pack,
        [("png", sticker("png", RED), "🔴"), ("webp", sticker("webp", GREEN), "🟢"), ("png", sticker("png", BLUE), "🔵")],
    )
    # Move sticker 3 (blue) to the top and crash right after phase 2 placed
    # step 0: the journal stays, phase = 1, two temps remain.
    reorder_sticker(conn, pack_dir, pack, 3, 1, stop=("phase2_step", 0))
    conn.close()


def build_pending_folder_rename(lib):
    conn = create_fresh(lib)
    pack, pack_dir = create_pack(conn, lib, "Renamed", "old_name")
    add_stickers(conn, pack_dir, pack, [("png", sticker("png", RED), "✏️")])
    # The edit committed; the folder rename did not happen (a crash, or on
    # Windows a folder held open by Explorer).
    set_short_name(conn, lib, pack, "new_name", apply_rename=False)
    conn.close()


def build_schema_v1(lib):
    """The SPM-1 build's Library: bootstrap migration only (the shape of
    library/mod.rs `bootstrap_only_library`)."""
    create_fresh(lib, upto=1).close()


def build_schema_v2(lib):
    """A Library from before SPM-25: migrations 1 and 2, no packs.sort_order
    (the shape of library/mod.rs's pack-order upgrade test)."""
    conn = create_fresh(lib, upto=2)
    first, first_dir = create_pack(conn, lib, "First", "first", with_sort_order=False)
    add_stickers(conn, first_dir, first, [("png", sticker("png", RED), "1️⃣")])
    second, second_dir = create_pack(conn, lib, "Second", "second", with_sort_order=False)
    add_stickers(conn, second_dir, second, [("webp", sticker("webp", BLUE), "2️⃣")])
    conn.close()


# ---- Checks ------------------------------------------------------------------


def schema_version(conn):
    return conn.execute("SELECT COALESCE(MAX(version), 0) FROM schema_migrations").fetchone()[0]


def check_image(path, fmt, side_rule):
    data = path.read_bytes()
    if fmt == "png":
        assert data.startswith(b"\x89PNG\r\n\x1a\n")
        width, height = struct.unpack(">II", data[16:24])
    else:
        assert data[:4] == b"RIFF" and data[8:12] == b"WEBP" and data[12:16] == b"VP8L"
        bits = int.from_bytes(data[21:25], "little")
        width, height = (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
    assert side_rule(width, height), f"{path}: {width}x{height}"
    if shutil.which("sips"):  # macOS ImageIO must decode it
        out = subprocess.run(["sips", "-g", "pixelWidth", "-g", "pixelHeight", str(path)], capture_output=True, text=True)
        assert f"pixelWidth: {width}" in out.stdout and f"pixelHeight: {height}" in out.stdout, out.stdout


def check(lib, expect):
    """Invariants of docs/library-format.md, read back from disk."""
    conn = sqlite3.connect(f"file:{lib / 'library.db'}?mode=ro", uri=True)
    assert conn.execute("SELECT value FROM meta WHERE key = 'schema_kind'").fetchone() == ("stickerpack-library",)
    assert schema_version(conn) == expect["version"], lib
    if expect["version"] < 2:
        assert sorted(p.name for p in lib.iterdir()) == ["library.db"]
        return
    packs = conn.execute("SELECT id, short_name, thumbnail, folder_rename_from FROM packs").fetchall()
    folders = {p.name for p in lib.iterdir() if p.is_dir()}
    for pack_id, short_name, thumbnail, rename_from in packs:
        folder = lib / (rename_from or short_name)
        assert folder.is_dir(), folder
        journal = conn.execute("SELECT plan, phase FROM rename_journal WHERE pack_id = ?", (pack_id,)).fetchone()
        stickers = load_stickers(conn, pack_id)
        assert [s["position"] for s in stickers] == list(range(1, len(stickers) + 1))
        for s in stickers:
            assert s["file_name"] == sticker_file_name(s["position"], s["format"])
            path = folder / s["file_name"]
            if path.exists():
                check_image(path, s["format"], lambda w, h: max(w, h) == 512)
            elif not journal:
                assert s["file_name"] in expect.get("missing", []), path
        if thumbnail:
            assert thumbnail in ("thumbnail.png", "thumbnail.webp")
            path = folder / thumbnail
            if path.exists():
                check_image(path, thumbnail.split(".")[1], lambda w, h: (w, h) == (100, 100))
            else:
                assert expect.get("thumbnail_missing"), path
        temps = sorted(p.name for p in folder.iterdir() if p.name.startswith(TEMP_PREFIX))
        assert temps == expect.get("temps", []), temps
    assert folders - {r[3] or r[1] for r in packs} == set(expect.get("orphans", [])), folders
    conn.close()


EXPECT = {
    "empty": dict(version=3),
    "two-packs": dict(version=3),
    "desync": dict(
        version=3,
        missing=["002.png"],
        thumbnail_missing=True,
        temps=[f"{TEMP_PREFIX}add-1765584000000000000-99"],
        orphans=["orphan_folder"],
    ),
    "interrupted-reorder": dict(version=3, temps=[f"{TEMP_PREFIX}1", f"{TEMP_PREFIX}2"]),
    "pending-folder-rename": dict(version=3),
    "schema-v1": dict(version=1),
    "schema-v2": dict(version=2),
}


def main():
    for name in FIXTURES:
        target = HERE / name
        if target.exists():
            shutil.rmtree(target)
        globals()["build_" + name.replace("-", "_")](target)
        check(target, EXPECT[name])
        print(f"built and checked {name}")


if __name__ == "__main__":
    sys.exit(main())

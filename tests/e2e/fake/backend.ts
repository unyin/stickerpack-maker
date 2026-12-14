// The in-memory fake of the Rust backend, browser side. install.ts wires it
// into Tauri's IPC seam (mockIPC); tests steer it through `window.__e2e`.
//
// The fake models the RUST CONTRACT, not the UI's expectations: every command
// mirrors the signature, serde shape and semantics of its counterpart in
// src-tauri/src (commands.rs, pack_commands.rs, clipboard_commands.rs,
// drag_commands.rs, library/{packs,stickers,desync}.rs), error wording
// included. Where a rule lives in Rust (the Short Name slug rules, the sticker
// file checks, the presence memo behind `open_pack` vs `load_pack_view`, the
// two-phase Send to pack), it is re-implemented here rather than short-circuited.
import * as im from "./imaging";
import limits from "../../../src/shared/limits.json";

export interface FakeFile {
  bytes: Uint8Array;
  mime: string;
  /** Declared size; an over-cap file is a thin real image so it stays cheap. */
  width: number;
  height: number;
  /**
   * Declared filesystem length when it differs from `bytes.length` (Rust checks
   * `fs::metadata().len()`); lets an over-the-cap file stay cheap.
   */
  size?: number;
}

interface Pack {
  id: number;
  title: string;
  shortName: string;
  status: "draft" | "live";
  thumbnail: string | null;
  folderRenameFrom: string | null;
}
interface Sticker {
  id: number;
  packId: number;
  position: number;
  fileName: string;
  format: "png" | "webp";
  emojiString: string;
}

/** What the pack view shows about a present file (desync::FileInfo). */
export interface FileInfo {
  bytes: number;
  width: number | null;
  height: number | null;
}

/** stickers::Warning, tagged by `kind` like the Rust enum. */
type Warning = { kind: "emojiCount"; count: number } | { kind: "packSize"; count: number };

/** desync::PackPresence: what the last explicit check found per file. */
interface Presence {
  stickers: Map<number, FileInfo | null>;
  thumbnail: { name: string; info: FileInfo | null } | null;
}

export const CAP_SIDE = 2000;
/** The shared limits (src/shared/limits.json), the same file the app and the Rust core read. */
export const STICKER_SIDE = limits.sticker.side;
export const STICKER_MAX_KB = limits.sticker.maxKilobytes;
export const THUMBNAIL_SIDE = limits.thumbnail.side;
export const THUMBNAIL_MAX_KB = limits.thumbnail.maxKilobytes;
export const PACK_MAX_STICKERS = limits.pack.maxStickers;
/** The hard cap: no pack holds more, and adding past it is refused (SPEC §3). */
export const PACK_HARD_MAX_STICKERS = limits.pack.hardMaxStickers;
export const TITLE_MAX_CHARS = limits.pack.titleMaxChars;
export const SHORT_NAME_MAX_CHARS = limits.pack.shortNameMaxChars;
export const EMOJI_MIN = limits.emojiString.minEmoji;
export const EMOJI_MAX = limits.emojiString.maxEmoji;
/** library/stickers.rs pack_full_error: the refusal text when `adding` more would pass the hard cap, else null. `pack` is "this pack" or "the target pack". */
export function packFullError(count: number, adding: number, pack: string): string | null {
  if (adding <= Math.max(0, PACK_HARD_MAX_STICKERS - count)) return null;
  const stickers = (n: number) => `${n} ${n === 1 ? "sticker" : "stickers"}`;
  if (count >= PACK_HARD_MAX_STICKERS) {
    return `You are ${stickers(Math.max(0, count - PACK_MAX_STICKERS))} over the ${PACK_MAX_STICKERS}-sticker limit; ${pack} can't take any more.`;
  }
  return `Adding ${adding} would put you ${stickers(count + adding - PACK_MAX_STICKERS)} over the ${PACK_MAX_STICKERS}-sticker limit; ${pack} can't take that many more.`;
}
/** commands.rs CUSTOM_EMOJI_FONT_MAX_BYTES. */
const CUSTOM_EMOJI_FONT_MAX_BYTES = 128 * 1024 * 1024;

/** The model's pinned download size: ml/model.rs ISNET_GENERAL_USE.size_bytes (the app shows it as "179 MB"). */
export const MODEL_BYTES = 178_648_008;
/** ml/mod.rs NOT_DOWNLOADED: a removal before the model is cached. */
const NOT_DOWNLOADED = "The background removal model has not been downloaded yet.";
/** ml/mod.rs NOTHING_FOUND: the model found nothing to keep. */
const NOTHING_FOUND =
  "No subject was found in this layer, so nothing was removed. Use the Erase brush to remove the background by hand.";

const LIB = "C:\\Library";

/** Path of a library entry, with the Windows separator the app resolves. */
const join = (dir: string, name: string) => `${dir}\\${name}`;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/**
 * A grapheme that carries a character with the Unicode Emoji property, like
 * Rust's `emoji_property::is_emoji`: a bare digit and a lone skin-tone modifier
 * count; the ZWJ, VS16 and keycap mark alone do not.
 */
const EMOJI_CHAR = /\p{Emoji}/u;

const NON_EMOJI_SPACE = /[^\p{White_Space}\uFEFF]/u;

/** stickers::emoji_count: graphemes excluding Unicode White_Space and U+FEFF. */
export function emojiCount(emojiString: string): number {
  let count = 0;
  for (const { segment } of graphemes.segment(emojiString)) {
    if (NON_EMOJI_SPACE.test(segment)) count += 1;
  }
  return count;
}

/** stickers::emoji_warning. */
export function emojiWarning(emojiString: string): Warning | null {
  const count = emojiCount(emojiString);
  return count < EMOJI_MIN || count > EMOJI_MAX ? { kind: "emojiCount", count } : null;
}

/** stickers::strip_to_emoji: keep only graphemes that carry an emoji character. */
export function stripToEmoji(emojiString: string): string {
  let out = "";
  for (const { segment } of graphemes.segment(emojiString)) {
    if (EMOJI_CHAR.test(segment)) out += segment;
  }
  return out;
}

/** files::sticker_file_name: the three-digit, order-encoded name (`001.png`, ADR-0003). */
export function stickerFileName(position: number, format: "png" | "webp"): string {
  return `${String(position).padStart(3, "0")}.${format}`;
}

/** files::TEMP_PREFIX: every temp the core makes in a pack folder starts with it. */
const TEMP_PREFIX = ".spm-tmp-";

/** One rename-plan step (files::Step): the file named `from` becomes `to`, or is deleted when `to` is null. */
interface Step {
  from: string;
  to: string | null;
}

/** One position of a pack's new order (stickers::Slot); no `sticker` inserts a new row. */
interface Slot {
  sticker: Sticker | null;
  file: string;
  format: "png" | "webp";
  emojiString: string;
}

/** True when `name` is a Windows reserved device name (packs::is_windows_reserved). */
function isWindowsReserved(name: string): boolean {
  const lower = name.toLowerCase();
  if (["con", "prn", "aux", "nul"].includes(lower)) return true;
  return lower.length === 4 && (lower.startsWith("com") || lower.startsWith("lpt")) && /[0-9]/.test(lower[3]!);
}

/** packs::validate_title: the trimmed Title to store, or the reason. */
function validateTitle(title: string): string {
  const trimmed = title.trim();
  const len = [...trimmed].length;
  if (len === 0 || len > TITLE_MAX_CHARS) {
    throw new Error(`Title must be 1–${TITLE_MAX_CHARS} characters (got ${len}); a Title is always required`);
  }
  return trimmed;
}

/** packs::validate_short_name (Telegram slug rules, plus the Windows folder rules). */
function validateShortName(shortName: string): void {
  if (shortName === "") throw new Error("Short Name must not be empty");
  if ([...shortName].length > SHORT_NAME_MAX_CHARS) throw new Error(`Short Name must be at most ${SHORT_NAME_MAX_CHARS} characters`);
  if (!/^[A-Za-z]/.test(shortName)) throw new Error("Short Name must begin with a letter");
  if (!/^[A-Za-z0-9_]+$/.test(shortName)) throw new Error("Short Name may only contain letters, digits, and underscores");
  if (shortName.includes("__")) throw new Error("Short Name must not contain consecutive underscores");
  if (isWindowsReserved(shortName)) throw new Error(`Short Name ${JSON.stringify(shortName)} is a name Windows reserves and cannot be a pack folder`);
}

/** packs::auto_short_name: lowercase, non-alphanumerics collapse to `_`, no edge `_`, always a valid slug. */
export function autoShortName(title: string): string {
  let out = "";
  let pendingSeparator = false;
  for (const c of title) {
    if (/[A-Za-z0-9]/.test(c)) {
      if (pendingSeparator && out !== "") out += "_";
      pendingSeparator = false;
      out += c.toLowerCase();
    } else if (out !== "") {
      pendingSeparator = true;
    }
  }
  if (out === "") out = "pack";
  else if (!/^[A-Za-z]/.test(out)) out = `pack_${out}`;
  const truncated = [...out].slice(0, SHORT_NAME_MAX_CHARS).join("");
  const short = truncated.replace(/_+$/, "");
  return isWindowsReserved(short) ? `${short}_pack` : short;
}

/** Where the Rust config lives (lib.rs config_file_path: the app config dir's config.json). */
const CONFIG_FILE = "C:\\Users\\owner\\AppData\\Roaming\\com.stickerpackmaker.desktop\\config.json";

export class Backend {
  libraryPath: string | null = LIB;
  libraryStatus: "unconfigured" | "ready" | "invalid" = "ready";
  libraryError: string | null = null;
  generation = 1;
  files = new Map<string, FakeFile>();
  packs: Pack[] = [];
  stickers: Sticker[] = [];
  nextId = 100;
  /** Every command the app invoked, in order (name plus a small summary). */
  calls: { cmd: string; info?: unknown; meta?: Record<string, string> }[] = [];
  /** What the native pickers answer, one entry per call; an empty queue answers cancel (null). */
  dialogAnswers: unknown[] = [];
  /** Forced encoded sizes in bytes for the next saves: png and webp, consumed per call (last entry repeats). */
  forcedSizes: { png?: number[]; webp?: number[] } = {};
  /** What the last save request carried (target, format, emojiString, canvas). */
  lastSave: Record<string, unknown> | null = null;
  fonts = ["Arial", "Georgia", "Courier New", "DejaVu Sans", "Noto Sans", "Verdana"];
  /** The emoji style the app config holds (commands.rs AppState). */
  emojiStyle: "android" | "twemoji" | "windows" | "custom" = "android";
  customEmojiFontPath: string | null = null;
  /** The canvas scroll choice the config holds (config.rs ScrollMode); Zoom, the Windows default, so the existing wheel tests keep their meaning on any host. */
  scrollMode: "adaptive" | "pan" | "zoom" = "zoom";
  /** The system clipboard's image frame, last set (clipboard_commands.rs). */
  clipboardFrame: Uint8Array | null = null;
  /** Upload list drags the app started, in order (drag_commands.rs). */
  drags: { kind: "sticker" | "thumbnail"; id: number }[] = [];
  /**
   * Whether the background removal model is in the cache (ml/download.rs is_cached): `true` is the app's
   * usual state, so tests that do not care about the download open on a ready model.
   */
  modelDownloaded = true;
  /** ml/mod.rs BackgroundRemover's cancel flag, cleared as each download begins. */
  private modelDownloadCancelled = false;
  /** Woken by `editor_cancel_background_download`, so a held copy ends as Rust's does (between chunks). */
  private modelCancelWait: (() => void) | null = null;
  /**
   * ml/mod.rs BackgroundRemover's `downloading` mutex (mod.rs:81, `let _one_at_a_time = lock(&self.downloading)`):
   * a second download waits until the first has ended, then runs its own course, so after a finished first one it
   * finds the model cached and answers "done" with no progress report. Each download chains onto this promise.
   */
  private modelDownloadLock: Promise<void> = Promise.resolve();

  constructor() {
    // The Rust config's library path can also be absent: the first-run screen.
    const query = new URLSearchParams(typeof location === "undefined" ? "" : location.search);
    if (query.get("library") === "unconfigured") {
      this.libraryPath = null;
      this.libraryStatus = "unconfigured";
    } else if (query.get("library") === "invalid") {
      this.libraryStatus = "invalid";
      this.libraryError = query.get("error") ?? "the database is missing";
    }
    // A machine with more installed families than the font list shows at once (a real one has dozens): the
    // list's own scroll needs them, and the fonts load once at boot (views/editor.ts loadFonts), before any lever.
    const extra = Number(query.get("fonts") ?? 0);
    for (let n = 1; n <= extra; n++) this.fonts.push(`Extra Family ${n}`);
    // commands.rs editor_list_fonts uses editor/text.rs families: lowercase name, then original name.
    this.fonts.sort((a, b) => {
      const lowerA = a.toLowerCase();
      const lowerB = b.toLowerCase();
      if (lowerA !== lowerB) return lowerA < lowerB ? -1 : 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    // The first-run screen asks for the default path as it mounts, so its levers come with the URL:
    // documents=fail makes commands.rs default_library_path fail; documents=hold holds its answer.
    if (query.get("documents") === "fail") this.documentsFailure = "unknown path";
    if (query.get("documents") === "hold") this.hold("default_library_path");
  }

  // ---- test levers (steering; none of these is an IPC command) ----

  /** When set, Tauri cannot resolve the Documents folder (its error's text): default_library_path fails. */
  documentsFailure: string | null = null;
  /** When set, writing the app config fails with this OS error (config.rs AppConfig::save). */
  configWriteFailure: string | null = null;

  /** Packs whose full open check fails, with the error the row reports. */
  checkFailures = new Map<number, string>();
  /**
   * Source paths whose copy fails, with the OS error's text (files::fault::before_copy):
   * `copy_verified` then reports `cannot copy <source> to <dest>: <error>`.
   */
  copyFailures = new Map<string, string>();
  /**
   * Paths (files, or pack folders) that cannot be renamed or removed, with the OS
   * error's text (files::fault::check_blocked, the seam behind engine_rename and
   * engine_remove_dir_all): a locked folder, a file open elsewhere.
   */
  blockedPaths = new Map<string, string>();
  /**
   * One-shot SQLite failures by step, with rusqlite's error text (e.g. "database is
   * locked"); each command wraps it in the message its Rust function emits. Steps:
   * "plan" (apply_plan's transaction / journal), "createPack", "updatePack",
   * "deletePack", "reorderPacks".
   */
  dbFailures = new Map<string, string>();
  /** What `open_licence_texts` answers: null = opens, else the failure. */
  licenceFailure: string | null = null;
  /**
   * The folders that exist on the fake disk, by path, with their entries and whether a
   * `library.db` in them carries our schema marker (library::validate_intact /
   * create_fresh read exactly this). The current Library's folder is intact.
   */
  libraryDirs = new Map<string, { entries: string[]; schemaOk: boolean }>([[LIB, { entries: ["library.db"], schemaOk: true }]]);

  // ---- files ----

  async makeImage(width: number, height: number, mime = "image/png", paint = "quadrants"): Promise<{ bytes: Uint8Array; mime: string }> {
    const c = new OffscreenCanvas(width, height);
    const ctx = c.getContext("2d")!;
    if (paint === "quadrants") {
      const half = (x: number, y: number, w: number, h: number, col: string) => {
        ctx.fillStyle = col;
        ctx.fillRect(x, y, w, h);
      };
      const w2 = Math.ceil(width / 2), h2 = Math.ceil(height / 2);
      half(0, 0, w2, h2, "#e53935");
      half(w2, 0, width - w2, h2, "#43a047");
      half(0, h2, w2, height - h2, "#1e88e5");
      half(w2, h2, width - w2, height - h2, "#fdd835");
      // a flat black dot in the middle, so the wand has a region of its own
      ctx.fillStyle = "#000000";
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.max(2, Math.min(width, height) / 5), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = paint;
      ctx.fillRect(0, 0, width, height);
    }
    const blob = await c.convertToBlob({ type: mime });
    return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: blob.type };
  }

  async addFile(path: string, width: number, height: number, mime = "image/png", paint = "quadrants"): Promise<void> {
    const { bytes, mime: m } = await this.makeImage(width, height, mime, paint);
    this.files.set(path, { bytes, mime: m, width, height });
  }

  /** A pack with `count` stickers (512 px, quadrants), for the Library. */
  async addPack(title: string, shortName: string, count: number, emoji = "😀"): Promise<number> {
    const id = this.addPackRow(title, shortName);
    for (let i = 1; i <= count; i++) await this.addSticker(id, 512, 512, emoji);
    return id;
  }

  /**
   * A pack with `count` stickers at the cost of ONE encode: every sticker's file
   * shares the same bytes (the pack view decodes previews lazily anyway), so a
   * 121-sticker pack is cheap.
   */
  async addBigPack(title: string, shortName: string, count: number, emoji = "😀"): Promise<number> {
    const id = this.addPackRow(title, shortName);
    const { bytes, mime } = await this.makeImage(512, 512);
    for (let i = 1; i <= count; i++) {
      const s = this.newSticker(id, "png");
      this.files.set(this.stickerPath(s), { bytes, mime, width: 512, height: 512 });
      s.emojiString = emoji;
    }
    return id;
  }

  /** A pack row alone (no folder, no stickers) — the database side of a pack. */
  addPackRow(title: string, shortName: string): number {
    const id = this.nextId++;
    this.packs.push({ id, title, shortName, status: "draft", thumbnail: null, folderRenameFrom: null });
    return id;
  }

  async addSticker(packId: number, w: number, h: number, emoji: string, format: "png" | "webp" = "png", paint = "quadrants"): Promise<Sticker> {
    const s = this.newSticker(packId, format);
    s.emojiString = emoji;
    await this.addFile(this.stickerPath(s), w, h, format === "png" ? "image/png" : "image/webp", paint);
    return s;
  }

  private newSticker(packId: number, format: "png" | "webp"): Sticker {
    const position = this.stickers.filter((s) => s.packId === packId).length + 1;
    const s: Sticker = { id: this.nextId++, packId, position, fileName: stickerFileName(position, format), format, emojiString: "" };
    this.stickers.push(s);
    return s;
  }

  private pack(id: number): Pack {
    const p = this.packs.find((q) => q.id === id);
    if (!p) throw new Error(`pack ${id} does not exist`);
    return p;
  }
  stickerPath(s: Sticker): string {
    return join(join(this.libraryPath ?? LIB, this.pack(s.packId).shortName), s.fileName);
  }
  private sticker(id: number): Sticker {
    const s = this.stickers.find((q) => q.id === id);
    if (!s) throw new Error(`sticker ${id} does not exist`);
    return s;
  }
  private fileOf(path: string): FakeFile {
    const f = this.files.get(path);
    if (!f) throw new Error(`cannot read ${path}: no such file`);
    return f;
  }
  /** Stickers whose Library record vanishes right after the Editor imports their file (a "gone origin" at session start). */
  vanishOnImport = new Set<number>();

  /** Test control: remove a sticker as if the Pack Manager deleted it. */
  deleteSticker(id: number): void {
    const s = this.sticker(id);
    this.openPackFiles(s.packId);
    const kept = this.stickersOf(s.packId).filter((q) => q.id !== id);
    this.applyNewOrder(s.packId, kept.map((q) => this.keep(q)), [s]);
  }

  /** Test control: the sticker's file is gone from the pack folder (Missing). */
  dropStickerFile(id: number): void {
    this.files.delete(this.stickerPath(this.sticker(id)));
  }

  /** Test control: the pack's thumbnail file is gone from the pack folder (Missing). */
  dropThumbnailFile(packId: number): void {
    const p = this.pack(packId);
    if (p.thumbnail) this.files.delete(join(join(this.libraryPath ?? LIB, p.shortName), p.thumbnail));
  }

  /** Test control: a folder on the fake disk (an intact Library by default; `schemaOk: false` = a foreign database). */
  addLibraryDir(path: string, entries: string[] = ["library.db"], schemaOk = true): void {
    this.libraryDirs.set(path, { entries, schemaOk });
  }

  /**
   * Test control: prepare a SECOND Library at `path` holding one pack whose
   * stickers carry the given ids. Every id here is an EXPLICIT test value:
   * the fake stores these rows verbatim and `repoint_library` loads them
   * wholesale, bumping its own `nextId` past the highest of them. That is NOT
   * the real id layout: in Rust each table numbers its own INTEGER PRIMARY
   * KEY rowid (migrations/0002_domain.sql:10 and :25 — packs and stickers
   * count separately, and a pack id may even equal a sticker id). The
   * difference does not matter for these tests: O-06 exercises the APP's
   * bookkeeping when the newly loaded rows reuse ids the OLD Library used —
   * the collision is chosen here on purpose, and how the real core happens
   * to number its rows is beside the point. Loading the other database's rows
   * and clearing the presence memo IS the real behaviour (`set_library_path`
   * swaps the open database and `lock.reset()` clears the memo,
   * src-tauri/src/commands.rs:79-98), so ids that collide between the two
   * databases are the app's to survive (O-06).
   */
  async prepareOtherLibrary(path: string, packId: number, title: string, shortName: string, stickerIds: number[], emoji = "😀"): Promise<void> {
    this.addLibraryDir(path);
    const pack: Pack = { id: packId, title, shortName, status: "draft", thumbnail: null, folderRenameFrom: null };
    const stickers: Sticker[] = stickerIds.map((id, i) => ({
      id,
      packId: pack.id,
      position: i + 1,
      fileName: stickerFileName(i + 1, "png"),
      format: "png" as const,
      emojiString: emoji,
    }));
    const { bytes, mime } = await this.makeImage(512, 512);
    for (const s of stickers) this.files.set(join(join(path, shortName), s.fileName), { bytes, mime, width: 512, height: 512 });
    this.otherLibrary = { path, packs: [pack], stickers };
  }
  /** The prepared second Library (see `prepareOtherLibrary`); loaded by `repoint_library`. */
  otherLibrary: { path: string; packs: Pack[]; stickers: Sticker[] } | null = null;

  /** Test control: a loadable font file (the app's own bundled Twemoji face) at a path. */
  async addFontFile(path: string): Promise<void> {
    const bytes = await this.bundledFont();
    this.files.set(path, { bytes, mime: "font/ttf", width: 0, height: 0 });
  }

  /** Test control: store an Emoji String straight into the Library (no command, no stripping). */
  setEmoji(id: number, emojiString: string): void {
    this.sticker(id).emojiString = emojiString;
  }

  /** Test control: a file whose declared size is `bytes` (Rust's `fs::metadata().len()`) while its bytes stay small. */
  setFileSize(path: string, bytes: number): void {
    const f = this.files.get(path);
    if (!f) throw new Error(`cannot size ${path}: no such file`);
    f.size = bytes;
  }

  /** Test control: write arbitrary (non-image) bytes at a path. */
  writeJunk(path: string, bytes: number): void {
    this.files.set(path, { bytes: new Uint8Array(bytes), mime: "application/octet-stream", width: 0, height: 0, size: bytes });
  }

  /** Test control: a thumbnail, without making one through the Editor. */
  async addThumbnail(packId: number, format: "png" | "webp" = "png"): Promise<void> {
    const p = this.pack(packId);
    p.thumbnail = `thumbnail.${format}`;
    await this.addFile(join(join(this.libraryPath ?? LIB, p.shortName), p.thumbnail), 100, 100, format === "png" ? "image/png" : "image/webp");
  }

  /**
   * Test control: what lies in a folder of the Library on the fake disk, by file name,
   * with a fingerprint of each file's bytes (FNV-1a), so a test can tell files apart.
   */
  disk(folder: string): Record<string, string> {
    const prefix = `${this.folderDir(folder)}\\`;
    const out: Record<string, string> = {};
    for (const path of [...this.files.keys()].sort()) {
      if (!path.startsWith(prefix)) continue;
      out[path.slice(prefix.length)] = this.fingerprintOf(path);
    }
    return out;
  }

  /** Test control: fingerprint the bytes of a Library or fixture file. */
  fingerprintOf(path: string): string {
    const { bytes } = this.fileOf(path);
    let hash = 0x811c9dc5;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 0x01000193) >>> 0;
    return `${bytes.length}:${hash.toString(16)}`;
  }

  /** Test control: the sticker as the Library holds it now (a test that sends ones it did not create needs the ids). */
  stickerIds(packId: number): number[] {
    return this.stickers
      .filter((s) => s.packId === packId)
      .sort((a, b) => a.position - b.position)
      .map((s) => s.id);
  }

  // ---- presence (desync::PresenceMemo) ----

  /** What the last explicit check found per pack. */
  presence = new Map<number, Presence>();

  /** desync::PresenceMemo::forget_sticker. */
  forgetStickerPresence(packId: number, stickerId: number): void {
    this.presence.get(packId)?.stickers.delete(stickerId);
  }

  /** desync::PresenceMemo::forget_thumbnail. */
  forgetThumbnailPresence(packId: number): void {
    const p = this.presence.get(packId);
    if (p) p.thumbnail = null;
  }

  private fileInfo(path: string): FileInfo | null {
    const f = this.files.get(path);
    if (!f) return null;
    return { bytes: f.size ?? f.bytes.length, width: f.width || null, height: f.height || null };
  }

  // ---- views ----

  private thumbPath(pack: Pack): string | null {
    return pack.thumbnail ? join(join(this.libraryPath ?? LIB, pack.shortName), pack.thumbnail) : null;
  }

  private stickersOf(packId: number): Sticker[] {
    return this.stickers.filter((s) => s.packId === packId).sort((a, b) => a.position - b.position);
  }

  /**
   * desync::build_view: the pack's rows, with `scan` (open_pack, Refresh, each
   * show of the Pack list) re-reading every file and `!scan` (load_pack_view)
   * keeping the last check's facts and reading only files it never saw.
   */
  private packView(id: number, scan: boolean): unknown {
    const failure = this.checkFailures.get(id);
    if (failure) throw new Error(failure);
    // desync::build_view: open_pack_files first (settle the folder, recover), as Rust does
    // for open_pack, load_pack_view and every row of list_pack_facts.
    const pack = this.openPackFiles(id);
    const known = scan ? null : this.presence.get(id) ?? null;
    const next: Presence = { stickers: new Map(), thumbnail: null };
    const stickers = this.stickersOf(id).map((s) => {
      // Remembered facts win (a null remembered value is a remembered Miss); files
      // the last check never saw are read from disk, as Rust does.
      const file = known?.stickers.has(s.id) ? known.stickers.get(s.id)! : this.fileInfo(this.stickerPath(s));
      next.stickers.set(s.id, file);
      return { ...s, missing: file === null, emojiWarning: emojiWarning(s.emojiString), file };
    });
    const thumbPath = this.thumbPath(pack);
    let thumbnailFile: FileInfo | null = null;
    if (thumbPath) {
      const knownName = known?.thumbnail?.name === pack.thumbnail;
      thumbnailFile = knownName ? known!.thumbnail!.info : this.fileInfo(thumbPath);
      next.thumbnail = { name: pack.thumbnail!, info: thumbnailFile };
    }
    this.presence.set(id, next);
    return {
      pack,
      stickers,
      thumbnailMissing: pack.thumbnail !== null && thumbnailFile === null,
      thumbnailFile,
      packSizeWarning: this.packSizeWarning(stickers.length),
    };
  }

  private packSizeWarning(count: number): Warning | null {
    return count > PACK_MAX_STICKERS ? { kind: "packSize", count } : null;
  }

  /** desync::PackListEntry: the full check's facts, or the database's alone when the check failed. */
  private listEntry(pack: Pack): unknown {
    try {
      const view = this.packView(pack.id, true) as { stickers: { id: number; format: string; emojiString: string; missing: boolean }[]; thumbnailMissing: boolean };
      return {
        ...pack,
        stickerCount: view.stickers.length,
        missingCount: view.stickers.filter((s) => s.missing).length,
        thumbnailMissing: view.thumbnailMissing,
        emojiStrings: view.stickers.map((s) => s.emojiString),
        firstSticker: view.stickers[0] ? { id: view.stickers[0].id, format: view.stickers[0].format, missing: view.stickers[0].missing } : null,
        checkError: null,
      };
    } catch (err) {
      const stickers = this.stickersOf(pack.id);
      return {
        ...pack,
        stickerCount: stickers.length,
        missingCount: 0,
        thumbnailMissing: false,
        emojiStrings: stickers.map((s) => s.emojiString),
        firstSticker: stickers[0] ? { id: stickers[0].id, format: stickers[0].format, missing: false } : null,
        checkError: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private summary(p: Pack) {
    return { ...p, stickerCount: this.stickers.filter((s) => s.packId === p.id).length };
  }

  // ---- folders (the pack folder is named after the Short Name) ----

  /** Folder names that exist on "disk" (the Library's own folders included). */
  folders = new Set<string>();
  private folderDir(name: string): string {
    return join(this.libraryPath ?? LIB, name);
  }
  /** Whether any file lies inside the folder `name`. */
  private folderHasFiles(name: string): boolean {
    const prefix = `${this.folderDir(name)}\\`;
    for (const path of this.files.keys()) if (path.startsWith(prefix)) return true;
    return false;
  }
  /** A folder exists once made, or while it holds a file (a test may put files there directly). */
  private folderExists(name: string): boolean {
    return this.folders.has(name) || this.folderHasFiles(name);
  }
  /** packs::folder_is_free: absent, or an empty folder. A folder holding anything is taken, whoever it belongs to. */
  private folderFree(name: string): boolean {
    return !this.folderExists(name) || !this.folderHasFiles(name);
  }
  private folderOccupied(name: string): string {
    return `${this.folderDir(name)} already exists and is not an empty folder; it does not belong to this pack, so move or remove it first`;
  }

  /** packs::short_name_taken, case-insensitively, a pending rename's old name included. */
  private shortNameTaken(shortName: string, except: number | null): boolean {
    const lower = shortName.toLowerCase();
    return this.packs.some((p) => p.id !== except && (p.shortName.toLowerCase() === lower || (p.folderRenameFrom ?? "").toLowerCase() === lower));
  }

  /** packs::unique_auto_short_name. */
  private uniqueAutoShortName(base: string): string {
    for (let n = 1; n <= 10_000; n++) {
      const suffix = `_${n}`;
      const candidate =
        n === 1 ? base : `${[...base].slice(0, SHORT_NAME_MAX_CHARS - suffix.length).join("").replace(/_+$/, "")}${suffix}`;
      if (!this.shortNameTaken(candidate, null) && this.folderFree(candidate)) return candidate;
    }
    throw new Error(`cannot find a free Short Name derived from ${JSON.stringify(base)}`);
  }

  /** library::validate_intact: an existing folder holding library.db with our schema marker. */
  private validateIntact(dir: string): void {
    const found = this.libraryDirs.get(dir);
    if (!found) throw new Error(`${dir} is not an existing folder`);
    if (!found.entries.includes("library.db")) {
      throw new Error(
        `${dir} does not contain library.db. Re-pointing expects an intact Library ` +
          "(database included); reconstructing a Library from orphaned files is not supported.",
      );
    }
    if (!found.schemaOk) {
      throw new Error(
        `${join(dir, "library.db")} contains a database, but it is not a Stickerpack Maker Library ` +
          "(missing or unrecognized bootstrap schema)",
      );
    }
  }

  /**
   * packs::open_pack_files: finish a pending folder rename, (re)create the folder, then
   * files::recover (roll a pending plan forward, sweep stray temps).
   */
  private openPackFiles(packId: number): Pack {
    const pack = this.settlePackFolder(packId);
    this.folders.add(pack.shortName);
    this.recover(packId);
    return pack;
  }

  /** packs::settle_pack_folder: roll a pending rename forward, or say why it still cannot happen. */
  private settlePackFolder(packId: number): Pack {
    const pack = this.pack(packId);
    if (!pack.folderRenameFrom) return pack;
    const old = pack.folderRenameFrom;
    const oldPresent = this.folderExists(old);
    const newPresent = this.folderExists(pack.shortName);
    if (oldPresent && newPresent) {
      throw new Error(`both ${this.folderDir(old)} and ${this.folderDir(pack.shortName)} exist; the Library was modified outside the app`);
    }
    if (oldPresent) {
      const blocked = this.blockedError(this.folderDir(old));
      if (blocked) {
        throw new Error(
          `cannot rename pack folder ${this.folderDir(old)} to ${this.folderDir(pack.shortName)}: ${blocked}; close any window using it and refresh`,
        );
      }
      this.renameFolder(old, pack.shortName);
    }
    pack.folderRenameFrom = null;
    return pack;
  }

  /** Rename a pack's folder on "disk", and every file inside it. */
  private renameFolder(from: string, to: string): void {
    this.folders.delete(from);
    this.folders.add(to);
    for (const [path, file] of [...this.files]) {
      if (path.startsWith(`${this.folderDir(from)}\\`)) {
        this.files.delete(path);
        this.files.set(`${this.folderDir(to)}${path.slice(this.folderDir(from).length)}`, file);
      }
    }
  }

  // ---- sticker files ----

  /**
   * stickers::validate_sticker_file: PNG/WEBP by extension AND signature, at most
   * 512 KB, one side exactly 512 with the other at most that. Returns the format.
   */
  private validateStickerFile(path: string): "png" | "webp" {
    const name = path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1);
    const dot = name.lastIndexOf(".");
    if (dot < 0) throw new Error("has no file extension; expected .png or .webp");
    const ext = name.slice(dot + 1).toLowerCase();
    if (ext !== "png" && ext !== "webp") throw new Error(`has an unsupported extension ${JSON.stringify(ext)}; expected .png or .webp`);
    const file = this.files.get(path);
    if (!file) throw new Error("cannot read file: no such file or directory");
    const size = file.size ?? file.bytes.length;
    if (size > STICKER_MAX_KB * 1024) {
      throw new Error(`is ${Math.ceil(size / 1024)} KB; stickers must be at most ${STICKER_MAX_KB} KB`);
    }
    const head = file.bytes;
    const png = head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const webp = head.length >= 12 && String.fromCharCode(...head.slice(0, 4)) === "RIFF" && String.fromCharCode(...head.slice(8, 12)) === "WEBP";
    if ((ext === "png" && !png) || (ext === "webp" && !webp)) {
      throw new Error(`is not a real ${ext.toUpperCase()} image (its content does not match the extension)`);
    }
    const { width, height } = file;
    if (Math.max(width, height) !== STICKER_SIDE) {
      throw new Error(`is ${width}×${height} px; one side must be exactly ${STICKER_SIDE} px and the other at most ${STICKER_SIDE} px`);
    }
    return ext;
  }

  // ---- the crash-safe rename engine (files::apply_plan, stickers::apply_new_order) ----

  /** Committed rename plans whose file moves have not finished (files.rs rename_journal), per pack. */
  pendingPlans = new Map<number, { steps: Step[]; phase: 0 | 1 }>();
  private stageSeq = 0;

  private packDirOf(packId: number): string {
    return this.folderDir(this.pack(packId).shortName);
  }

  /** files::stage_copy + copy_verified: copy `source` into the pack folder under a fresh temp name. */
  private stageCopy(dir: string, source: string): string {
    const nanos = BigInt(Date.now()) * 1_000_000n;
    const name = `${TEMP_PREFIX}add-${nanos}-${this.stageSeq++}`;
    const dest = join(dir, name);
    const failure = this.copyFailures.get(source);
    if (failure) throw new Error(`cannot copy ${source} to ${dest}: ${failure}`);
    const file = this.files.get(source);
    if (!file) throw new Error(`cannot copy ${source} to ${dest}: The system cannot find the file specified. (os error 2)`);
    this.files.set(dest, file);
    return name;
  }

  /** files::remove_names: best-effort removal of staged copies (rollback). */
  private removeNames(dir: string, names: string[]): void {
    for (const name of names) this.files.delete(join(dir, name));
  }

  /** A path the fault lever blocks (files::fault::check_blocked); the io error's text, else null. */
  private blockedError(path: string): string | null {
    for (const [dir, error] of this.blockedPaths) {
      if (path === dir || path.startsWith(dir.endsWith("\\") ? dir : `${dir}\\`)) return error;
    }
    return null;
  }

  /** commands.rs set_library_path / set_emoji_style save before assigning the config. */
  private saveConfig(): void {
    if (this.configWriteFailure !== null) {
      throw new Error(`cannot write config ${CONFIG_FILE}: ${this.configWriteFailure}`);
    }
  }

  /** A one-shot SQLite failure for `op` (dbFailures lever): throws `wrap(error)` and clears it. */
  private dbStep(op: string, wrap: (e: string) => string): void {
    const e = this.dbFailures.get(op);
    if (e === undefined) return;
    this.dbFailures.delete(op);
    throw new Error(wrap(e));
  }

  /**
   * files::apply_plan: roll a pending plan forward, refuse a target name the plan does
   * not vacate, commit the rows (`mutate`) with the journal, then move the files in two
   * phases (vacate to deterministic temps, then place). A failure after the commit
   * leaves the plan pending for `recover` (ADR-0004), as Rust's journal does.
   */
  private applyPlan(packId: number, steps: Step[], mutate: () => void): void {
    this.rollForward(packId);
    const dir = this.packDirOf(packId);
    // A pack-scoped "plan:<id>" fault can fail the second plan of a Send.
    const dbOp = this.dbFailures.has(`plan:${packId}`) ? `plan:${packId}` : "plan";
    if (steps.length === 0) {
      this.dbStep(dbOp, (e) => `cannot start transaction: ${e}`);
      mutate();
      return;
    }
    for (const step of steps) {
      if (step.to === null) continue;
      const vacated = steps.some((other) => other.from === step.to);
      const target = join(dir, step.to);
      if (!vacated && this.files.has(target)) {
        throw new Error(
          `${target} is in the way: a file was put or renamed there outside the app (it may ` +
            "be one of this pack's Missing stickers). Rename it back or move it out of " +
            "the pack folder, then try again.",
        );
      }
    }
    this.dbStep(dbOp, (e) => `cannot write rename journal: ${e}`);
    mutate();
    this.pendingPlans.set(packId, { steps, phase: 0 });
    this.rollForward(packId);
  }

  /** files::roll_forward: finish a pending plan (vacate unless phase 1 is marked, then place). */
  private rollForward(packId: number): void {
    const plan = this.pendingPlans.get(packId);
    if (!plan) return;
    const dir = this.packDirOf(packId);
    const tampered = (path: string) =>
      new Error(`rename recovery found conflicting files at ${path}; the pack folder was modified outside the app`);
    if (plan.phase === 0) {
      plan.steps.forEach((step, i) => {
        const from = join(dir, step.from);
        const temp = join(dir, `${TEMP_PREFIX}${i}`);
        const file = this.files.get(from);
        if (!file) return;
        if (this.files.has(temp)) throw tampered(temp);
        const blocked = this.blockedError(from);
        if (blocked) throw new Error(`cannot rename ${from} to temp: ${blocked}`);
        this.files.delete(from);
        this.files.set(temp, file);
      });
      plan.phase = 1;
    }
    plan.steps.forEach((step, i) => {
      const temp = join(dir, `${TEMP_PREFIX}${i}`);
      const file = this.files.get(temp);
      if (!file) return;
      const blocked = this.blockedError(temp);
      if (step.to !== null) {
        const dest = join(dir, step.to);
        if (this.files.has(dest)) throw tampered(dest);
        if (blocked) throw new Error(`cannot rename temp to ${dest}: ${blocked}`);
        this.files.set(dest, file);
      } else if (blocked) {
        throw new Error(`cannot delete ${temp}: ${blocked}`);
      }
      this.files.delete(temp);
    });
    this.pendingPlans.delete(packId);
  }

  /** files::recover: roll forward, then sweep stray pre-commit temps. */
  private recover(packId: number): void {
    this.rollForward(packId);
    const prefix = `${this.packDirOf(packId)}\\${TEMP_PREFIX}`;
    for (const path of [...this.files.keys()]) if (path.startsWith(prefix)) this.files.delete(path);
  }

  /**
   * stickers::apply_new_order: `slots` is the pack's complete new order, `deleted` the
   * stickers removed, `dropFiles` extra names to unlink. Deletes come first, then each
   * slot whose name changes is renamed to its position's name.
   */
  private applyNewOrder(packId: number, slots: Slot[], deleted: Sticker[], dropFiles: string[] = []): Sticker[] {
    const steps: Step[] = [...deleted.map((s) => s.fileName), ...dropFiles].map((from) => ({ from, to: null }));
    slots.forEach((slot, i) => {
      const to = stickerFileName(i + 1, slot.format);
      if (slot.file !== to) steps.push({ from: slot.file, to });
    });
    const added: Sticker[] = [];
    this.applyPlan(packId, steps, () => {
      const gone = new Set(deleted.map((s) => s.id));
      this.stickers = this.stickers.filter((s) => !gone.has(s.id));
      slots.forEach((slot, i) => {
        const position = i + 1;
        const fileName = stickerFileName(position, slot.format);
        if (slot.sticker) {
          Object.assign(slot.sticker, { position, fileName, format: slot.format });
        } else {
          const s: Sticker = { id: this.nextId++, packId, position, fileName, format: slot.format, emojiString: slot.emojiString };
          this.stickers.push(s);
          added.push(s);
        }
      });
    });
    return added;
  }

  /** stickers::Slot::keep. */
  private keep(s: Sticker): Slot {
    return { sticker: s, file: s.fileName, format: s.format, emojiString: s.emojiString };
  }

  private appState() {
    return {
      libraryPath: this.libraryPath,
      libraryStatus: this.libraryStatus,
      libraryError: this.libraryError,
      emojiStyle: this.emojiStyle,
      customEmojiFontPath: this.customEmojiFontPath,
      scrollMode: this.scrollMode,
    };
  }

  // ---- IPC ----

  /** Commands held until released: the next call of each waits (to keep the Editor busy on purpose). */
  gates = new Map<string, { promise: Promise<void>; release: () => void }>();
  hold(cmd: string): void {
    let release!: () => void;
    const promise = new Promise<void>((r) => (release = r));
    this.gates.set(cmd, { promise, release });
  }
  release(cmd: string): void {
    this.gates.get(cmd)?.release();
  }
  /**
   * Commands whose handler passes its gate itself, at the point where Rust's own slow work runs, instead of on
   * entry. The model download is one: Rust reports progress 0 once the copy has begun, before any bytes are copied
   * (ml/mod.rs download), so a held call must still report first, and a cancel must be able to end the wait.
   */
  private static readonly GATED_INSIDE = new Set(["editor_download_background_model"]);
  /**
   * Wait at `cmd`'s gate if one is held: the one place a gate is passed. `alsoEnds` ends the wait early (a cancel).
   * The gate stays registered while it waits, so `release` can still end it; once passed it is dropped.
   */
  private async passGate(cmd: string, alsoEnds?: Promise<void>): Promise<void> {
    const gate = this.gates.get(cmd);
    if (!gate) return;
    this.calls.push({ cmd: `${cmd} (held)` });
    await (alsoEnds ? Promise.race([gate.promise, alsoEnds]) : gate.promise);
    if (this.gates.get(cmd) === gate) this.gates.delete(cmd);
  }

  /**
   * One `Channel` message, as Rust's `on_progress.send` arrives. mockIPC hands the handler the argument
   * object untouched, so the channel is the live `Channel` (its `id`), not the `__CHANNEL__:<id>` string
   * the real IPC serialises it to (core.js Channel.toJSON); both forms are accepted.
   */
  private sendProgress(channel: unknown, index: number, message: unknown): void {
    const raw = typeof channel === "object" && channel !== null && "id" in channel ? (channel as { id: unknown }).id : channel;
    const id = Number(String(raw).replace("__CHANNEL__:", ""));
    if (!Number.isFinite(id)) throw new Error(`e2e fake backend: not a Channel: ${String(channel)}`);
    (window as unknown as { __TAURI_INTERNALS__: { runCallback: (id: number, data: unknown) => void } }).__TAURI_INTERNALS__.runCallback(id, {
      index,
      message,
    });
  }

  async handle(cmd: string, args: any, headers: Record<string, string> | undefined): Promise<unknown> {
    if (!Backend.GATED_INSIDE.has(cmd)) await this.passGate(cmd);
    this.calls.push({ cmd, info: cmd.startsWith("editor_") && args instanceof Uint8Array ? `[${args.length} bytes]` : args, meta: headers });
    const header = (name: string) => JSON.parse(headers?.[name] ?? "null");
    const body = args instanceof Uint8Array ? args : new Uint8Array(0);
    switch (cmd) {
      // ---- app (commands.rs) ----
      case "get_app_state":
        return this.appState();
      case "default_library_path":
        // commands.rs default_library_path: Tauri's document_dir, or its error.
        if (this.documentsFailure) throw new Error(`cannot resolve Documents folder: ${this.documentsFailure}`);
        return "C:\\Users\\owner\\Documents\\Stickerpack Library";
      case "create_library": {
        // commands.rs create_library creates the database before set_library_path saves the config.
        // library::create_fresh requires a new folder or an existing EMPTY one.
        const dir = String(args.path);
        const existing = this.libraryDirs.get(dir);
        if (existing && existing.entries.length > 0) {
          throw new Error(
            `${dir} is not empty. A fresh Library requires an empty folder; moving or ` +
              "reconstructing an existing Library is not supported in v1.",
          );
        }
        this.libraryDirs.set(dir, { entries: ["library.db"], schemaOk: true });
        this.saveConfig();
        this.libraryPath = dir;
        this.libraryStatus = "ready";
        this.libraryError = null;
        this.generation++;
        return this.appState();
      }
      case "repoint_library": {
        this.validateIntact(String(args.path));
        // set_library_path (commands.rs:79-98): the config is saved before anything is assigned
        // (a failed write changes nothing), then the path is assigned — the new database's rows are
        // what loads from here on — and `lock.reset()` clears the presence memo last
        // (commands.rs:96, per Library, not per pack).
        this.saveConfig();
        if (this.otherLibrary && this.otherLibrary.path === args.path) {
          this.packs = this.otherLibrary.packs;
          this.stickers = this.otherLibrary.stickers;
          this.folders = new Set(this.otherLibrary.packs.map((p) => p.shortName));
          this.nextId = Math.max(...this.otherLibrary.stickers.map((s) => s.id), ...this.otherLibrary.packs.map((p) => p.id)) + 1;
        }
        this.libraryPath = args.path;
        this.libraryStatus = "ready";
        this.libraryError = null;
        this.generation++;
        this.presence.clear();
        // The re-pointed Library is a different database: whether its ids collide
        // with the previous one's is the app's bookkeeping to survive (O-06);
        // the backend keeps no memory of the old Library.
        return this.appState();
      }
      case "set_emoji_style": {
        if (!["android", "twemoji", "windows", "custom"].includes(args.style)) {
          throw new Error(`unknown emoji style: ${args.style}`);
        }
        this.saveConfig();
        this.emojiStyle = args.style;
        if (args.customPath) this.customEmojiFontPath = args.customPath;
        return this.appState();
      }
      case "set_scroll_mode": {
        if (!["adaptive", "pan", "zoom"].includes(args.mode)) throw new Error(`unknown scroll mode: ${args.mode}`);
        this.saveConfig();
        this.scrollMode = args.mode;
        return this.appState();
      }
      case "read_custom_emoji_font": {
        const path: string = args.path;
        const ext = (path.split(".").pop() ?? "").toLowerCase();
        if (!["ttf", "otf", "woff2"].includes(ext)) throw new Error(`not a .ttf, .otf or .woff2 font file: ${path}`);
        // commands.rs custom_emoji_font_problem: metadata first (missing, size cap), then the read.
        const stored = this.files.get(path);
        if (!stored) throw new Error(`cannot read ${path}: The system cannot find the file specified. (os error 2)`);
        const size = stored.size ?? stored.bytes.length;
        if (size > CUSTOM_EMOJI_FONT_MAX_BYTES) {
          throw new Error(
            `font file ${path} is ${Math.ceil(size / (1024 * 1024))} MB; the app's embedded web engine ` +
              `(WebView2) refuses web fonts over ${CUSTOM_EMOJI_FONT_MAX_BYTES / (1024 * 1024)} MB, so this one cannot ` +
              "be loaded — pick a smaller font file",
          );
        }
        return stored.bytes.slice().buffer;
      }
      case "open_licence_texts":
        if (this.licenceFailure) throw new Error(this.licenceFailure);
        return null;
      // SPM-115: the close/quit guard. The page reports whether a close or
      // quit must be asked about, reports that it has just loaded (nothing on
      // screen yet), reports when the question it asks is on screen, and
      // answers a held request; Rust does the closing, which no page can do, so
      // the fake only records them (the tests assert on the arguments and the
      // order).
      case "quit_guard_set_guarded":
      case "quit_guard_page_loaded":
      case "quit_guard_shown":
      case "quit_guard_answer":
        return null;
      case "plugin:dialog|open":
      case "plugin:dialog|save":
        return this.dialogAnswers.length ? this.dialogAnswers.shift() : null;
      case "plugin:dialog|message":
        return "Ok";

      // ---- pack list (pack_commands.rs) ----
      case "list_packs":
        return this.packs.map((p) => this.summary(p));
      case "list_pack_facts":
        return this.packs.map((p) => this.listEntry(p));
      case "reorder_pack": {
        const count = this.packs.length;
        if (args.newPosition < 1 || args.newPosition > count) throw new Error(`position ${args.newPosition} is outside 1-${count}`);
        const from = this.packs.findIndex((p) => p.id === args.packId);
        if (from < 0) throw new Error(`pack ${args.packId} does not exist`);
        this.dbStep("reorderPacks", (e) => `cannot reorder packs: ${e}`);
        const [moved] = this.packs.splice(from, 1);
        this.packs.splice(args.newPosition - 1, 0, moved!);
        return null;
      }
      case "suggest_short_name":
        return this.uniqueAutoShortName(autoShortName(String(args.title).trim()));
      case "create_pack": {
        const title = validateTitle(args.title);
        let shortName: string;
        if (args.shortName !== null && args.shortName !== undefined) {
          shortName = String(args.shortName);
          validateShortName(shortName);
          if (this.shortNameTaken(shortName, null)) throw new Error(`Short Name ${JSON.stringify(shortName)} is already used by another pack in this Library`);
          if (!this.folderFree(shortName)) throw new Error(`cannot create pack: ${this.folderOccupied(shortName)}`);
        } else {
          shortName = this.uniqueAutoShortName(autoShortName(title));
        }
        this.dbStep("createPack", (e) => `cannot make room at the top of the pack order: ${e}`);
        const pack: Pack = { id: this.nextId++, title, shortName, status: "draft", thumbnail: null, folderRenameFrom: null };
        // New packs go at the top of the Pack list (Rust: sort_order 1).
        this.packs.unshift(pack);
        this.folders.add(shortName);
        return pack;
      }
      case "delete_pack": {
        // packs::delete_pack: both folder names must be valid, the row goes first (commit),
        // then each folder is removed; a folder that is already gone is fine, and the first
        // one that cannot be removed is the reported leftover.
        const pack = this.pack(args.packId);
        const folders = [pack.shortName, ...(pack.folderRenameFrom ? [pack.folderRenameFrom] : [])];
        for (const folder of folders) {
          try {
            validateShortName(folder);
          } catch {
            throw new Error(`refusing to delete pack ${pack.id}: ${JSON.stringify(folder)} is not a valid pack folder name`);
          }
        }
        this.dbStep("deletePack", (e) => `cannot delete pack ${pack.id}: ${e}`);
        this.packs = this.packs.filter((p) => p.id !== pack.id);
        this.stickers = this.stickers.filter((s) => s.packId !== pack.id);
        this.presence.delete(pack.id);
        this.pendingPlans.delete(pack.id);
        let leftover: { path: string; reason: string } | null = null;
        for (const folder of folders) {
          const dir = this.folderDir(folder);
          // packs::delete_pack calls engine_remove_dir_all, which checks the fault before fs.
          const blocked = this.blockedError(dir);
          if (blocked) {
            leftover ??= { path: dir, reason: blocked };
            continue;
          }
          if (!this.folderExists(folder)) continue; // ErrorKind::NotFound
          this.folders.delete(folder);
          for (const path of [...this.files.keys()]) if (path.startsWith(`${dir}\\`)) this.files.delete(path);
        }
        return leftover;
      }

      // ---- pack view ----
      case "open_pack":
        return this.packView(args.packId, true);
      case "load_pack_view":
        return this.packView(args.packId, false);
      case "set_pack_title": {
        const title = validateTitle(args.title);
        const pack = this.pack(args.packId);
        this.dbStep("updatePack", (e) => `cannot update pack ${pack.id}: ${e}`);
        pack.title = title;
        return pack;
      }
      case "set_pack_short_name": {
        validateShortName(String(args.shortName));
        const pack = this.settlePackFolder(args.packId);
        if (pack.status === "live") {
          throw new Error("Short Name is locked while the pack is Live (Telegram short names cannot change)");
        }
        const shortName = String(args.shortName);
        if (pack.shortName === shortName) return pack;
        if (this.shortNameTaken(shortName, pack.id)) throw new Error(`Short Name ${JSON.stringify(shortName)} is already used by another pack in this Library`);
        const caseOnly = pack.shortName.toLowerCase() === shortName.toLowerCase();
        if (!caseOnly && this.folderExists(shortName)) {
          if (!this.folderFree(shortName)) throw new Error(`cannot change Short Name: ${this.folderOccupied(shortName)}`);
          this.folders.delete(shortName); // the empty orphan is cleared so the rename can land
        }
        this.dbStep("updatePack", (e) => `cannot update pack ${pack.id}: ${e}`);
        pack.folderRenameFrom = pack.shortName;
        pack.shortName = shortName;
        // Committed: a rename that cannot happen now stays pending (settled on the next open).
        try {
          return this.settlePackFolder(pack.id);
        } catch {
          return pack;
        }
      }
      case "set_pack_status": {
        const status = args.status;
        if (status !== "draft" && status !== "live") throw new Error(`unknown pack status ${JSON.stringify(status)}`);
        const pack = this.pack(args.packId);
        this.dbStep("updatePack", (e) => `cannot update pack ${pack.id}: ${e}`);
        pack.status = status;
        return pack;
      }
      case "reorder_sticker": {
        const sticker = this.sticker(args.stickerId);
        this.openPackFiles(sticker.packId);
        const list = this.stickersOf(sticker.packId);
        if (args.newPosition < 1 || args.newPosition > list.length) throw new Error(`position ${args.newPosition} is outside 1-${list.length}`);
        const from = list.findIndex((s) => s.id === sticker.id);
        const [moved] = list.splice(from, 1);
        list.splice(args.newPosition - 1, 0, moved!);
        // stickers::reorder_sticker: the new order through the rename engine (files follow, ids and presence kept).
        this.applyNewOrder(sticker.packId, list.map((s) => this.keep(s)), []);
        return this.packView(sticker.packId, false);
      }
      case "delete_stickers": {
        this.openPackFiles(args.packId);
        const list = this.stickersOf(args.packId);
        const ids: number[] = args.stickerIds;
        if (ids.length === 0) throw new Error("no stickers selected");
        const wanted = new Set(ids);
        const selected = list.filter((s) => wanted.has(s.id));
        if (selected.length !== wanted.size) throw new Error(`some selected stickers are not in pack ${args.packId}`);
        const kept = list.filter((s) => !wanted.has(s.id));
        this.applyNewOrder(args.packId, kept.map((s) => this.keep(s)), selected);
        return this.packView(args.packId, false);
      }
      case "set_emoji_string": {
        const sticker = this.sticker(args.stickerId);
        sticker.emojiString = stripToEmoji(String(args.emojiString));
        return { ...sticker };
      }
      case "import_stickers": {
        this.openPackFiles(args.packId);
        const pack = this.pack(args.packId);
        // stickers::add_stickers: validate and stage each file, then append them all in one plan.
        const dir = this.packDirOf(pack.id);
        const rejected: { path: string; reason: string }[] = [];
        const staged: Slot[] = [];
        // The hard cap counts the files that pass the sticker rules and refuses the whole import before any copy.
        const checked = (args.paths as string[]).map((path) => {
          try {
            return { ok: true as const, path, format: this.validateStickerFile(path) };
          } catch (err) {
            return { ok: false as const, path, error: err instanceof Error ? err.message : String(err) };
          }
        });
        const full = packFullError(this.stickersOf(pack.id).length, checked.filter((c) => c.ok).length, "this pack");
        if (full) throw new Error(full);
        for (const c of checked) {
          if (!c.ok) {
            rejected.push({ path: c.path, reason: c.error });
            continue;
          }
          staged.push({ sticker: null, file: this.stageCopy(dir, c.path), format: c.format, emojiString: "" });
        }
        let addedIds: number[] = [];
        if (staged.length > 0) {
          const slots = [...this.stickersOf(pack.id).map((s) => this.keep(s)), ...staged];
          try {
            addedIds = this.applyNewOrder(pack.id, slots, []).map((s) => s.id);
          } catch (err) {
            if (!this.pendingPlans.has(pack.id)) this.removeNames(dir, staged.map((s) => s.file)); // discard_staged
            throw err;
          }
        }
        const view = this.packView(pack.id, false);
        return { view, addedIds, rejected };
      }
      case "check_sticker_file":
        this.validateStickerFile(args.path);
        return null;
      case "replace_sticker": {
        // stickers::replace_sticker_file: the file check's reason names the source; the copy
        // is staged, then one plan drops the old file and places the new one.
        let format: "png" | "webp";
        try {
          format = this.validateStickerFile(args.path);
        } catch (err) {
          throw new Error(`${args.path}: ${err instanceof Error ? err.message : String(err)}`);
        }
        const sticker = this.sticker(args.stickerId);
        const pack = this.openPackFiles(sticker.packId);
        const dir = this.packDirOf(pack.id);
        const temp = this.stageCopy(dir, args.path);
        const slots = this.stickersOf(pack.id).map((s) =>
          s.id === sticker.id ? { sticker: s, file: temp, format, emojiString: s.emojiString } : this.keep(s),
        );
        try {
          this.applyNewOrder(pack.id, slots, [], [sticker.fileName]);
        } catch (err) {
          if (!this.pendingPlans.has(pack.id)) this.removeNames(dir, [temp]);
          throw err;
        }
        this.forgetStickerPresence(pack.id, sticker.id);
        return this.packView(pack.id, false);
      }
      case "send_to_pack": {
        const ids: number[] = args.stickerIds;
        if (ids.length === 0) throw { message: "no stickers selected", fileErrors: [] };
        // Rust's load/open errors travel through `?` into a SendFailure with no file errors.
        const asFailure = <T>(step: () => T): T => {
          try {
            return step();
          } catch (e) {
            throw { message: e instanceof Error ? e.message : String(e), fileErrors: [] };
          }
        };
        const sourcePackId = asFailure(() => this.sticker(ids[0]!).packId);
        if (sourcePackId === args.targetPackId) throw { message: "stickers cannot be sent to the pack they are in", fileErrors: [] };
        asFailure(() => this.pack(args.targetPackId));
        asFailure(() => this.openPackFiles(sourcePackId));
        asFailure(() => this.openPackFiles(args.targetPackId));
        const list = this.stickersOf(sourcePackId);
        const wanted = new Set(ids);
        const selected = list.filter((s) => wanted.has(s.id));
        if (selected.length !== wanted.size) throw { message: `some selected stickers are not in pack ${sourcePackId}`, fileErrors: [] };
        // Missing stickers block the send (phase 0).
        const missing = selected
          .map((s) => this.stickerPath(s))
          .filter((path) => !this.files.has(path))
          .map((path) => ({ path, reason: "sticker is Missing; replace it before sending" }));
        if (missing.length > 0) throw { message: "Missing stickers cannot be sent", fileErrors: missing };
        // Hard cap: refuse the whole send before any copy when the target cannot hold every one.
        const fullTarget = packFullError(this.stickersOf(args.targetPackId).length, selected.length, "the target pack");
        if (fullTarget) throw { message: fullTarget, fileErrors: [] };
        // Phase 1: copy and verify every selected sticker into the target (staged temps);
        // any failure removes every staged copy and changes nothing.
        const sourceDir = this.packDirOf(sourcePackId);
        const targetDir = this.packDirOf(args.targetPackId);
        const staged: string[] = [];
        const copyErrors: { path: string; reason: string }[] = [];
        for (const s of selected) {
          const path = join(sourceDir, s.fileName);
          try {
            staged.push(this.stageCopy(targetDir, path));
          } catch (e) {
            copyErrors.push({ path, reason: e instanceof Error ? e.message : String(e) });
          }
        }
        if (copyErrors.length > 0) {
          this.removeNames(targetDir, staged);
          throw { message: "copying failed; nothing was changed", fileErrors: copyErrors };
        }
        // Phase 2a: adopt the copies at the target's end, in source order, with their Emoji Strings.
        const targetExisting = this.stickersOf(args.targetPackId);
        const slots: Slot[] = [
          ...targetExisting.map((s) => this.keep(s)),
          ...selected.map((s, i) => ({ sticker: null, file: staged[i]!, format: s.format, emojiString: s.emojiString })),
        ];
        const copiedSince = () => {
          const all = this.stickersOf(args.targetPackId);
          return { copied: all.slice(targetExisting.length), targetSizeWarning: this.packSizeWarning(all.length) };
        };
        try {
          this.applyNewOrder(args.targetPackId, slots, []);
        } catch (e) {
          const err = e instanceof Error ? e.message : String(e);
          if (!this.pendingPlans.has(args.targetPackId)) {
            this.removeNames(targetDir, staged);
            throw { message: `${err}; nothing was changed`, fileErrors: [] };
          }
          const unfinished = `${err}; the copies are saved and finish the next time the target pack is opened; originals were kept`;
          return { ...copiedSince(), originalsDeleted: false, unfinished };
        }
        const { copied, targetSizeWarning } = copiedSince();
        // Phase 2b: delete the originals and renumber the source.
        let originalsDeleted = false;
        let unfinished: string | null = null;
        if (args.deleteOriginals) {
          const kept = list.filter((s) => !wanted.has(s.id));
          try {
            this.applyNewOrder(sourcePackId, kept.map((s) => this.keep(s)), selected);
            originalsDeleted = true;
          } catch (e) {
            const err = e instanceof Error ? e.message : String(e);
            if (this.pendingPlans.has(sourcePackId)) {
              originalsDeleted = true;
              unfinished = `${err}; the deletion is saved and finishes the next time the pack is opened`;
            } else {
              unfinished = `${err}; the originals were kept`;
            }
          }
        }
        return { copied, originalsDeleted, unfinished, targetSizeWarning };
      }
      case "delete_thumbnail": {
        const pack = this.openPackFiles(args.packId);
        const path = this.thumbPath(pack);
        if (path) this.files.delete(path);
        pack.thumbnail = null;
        this.forgetThumbnailPresence(pack.id);
        return this.packView(pack.id, false);
      }
      case "sticker_file_path": {
        const s = this.sticker(args.stickerId);
        this.openPackFiles(s.packId);
        const path = this.stickerPath(s);
        if (!this.files.has(path)) throw new Error(`sticker ${s.id} is Missing: ${path} is not in the pack folder`);
        return path;
      }
      case "sticker_file_present": {
        // desync::sticker_file_present: a fresh look at the folder (never the presence memo), after settling the pack folder.
        const s = this.sticker(args.stickerId);
        this.openPackFiles(s.packId);
        return this.files.has(this.stickerPath(s));
      }
      case "sticker_image": {
        const s = this.sticker(args.stickerId);
        return this.fileOf(this.stickerPath(s)).bytes.slice().buffer;
      }
      case "thumbnail_image": {
        const p = this.pack(args.packId);
        const path = this.thumbPath(p);
        if (!path) throw new Error(`pack ${p.id} has no thumbnail`);
        return this.fileOf(path).bytes.slice().buffer;
      }
      case "reveal_sticker": {
        const s = this.sticker(args.stickerId);
        const path = this.stickerPath(s);
        if (!this.files.has(path)) throw new Error(`sticker ${s.id} is Missing: ${path} is not in the pack folder`);
        return null;
      }
      case "reveal_thumbnail": {
        const p = this.pack(args.packId);
        const path = this.thumbPath(p);
        if (!path || !this.files.has(path)) throw new Error(`the thumbnail ${path ?? ""} is missing from the pack folder`);
        return null;
      }
      case "reveal_pack":
        this.pack(args.packId);
        return null;
      case "drag_sticker": {
        const s = this.sticker(args.stickerId);
        const path = this.stickerPath(s);
        if (!this.files.has(path)) throw new Error(`sticker ${s.id} is Missing: ${path} is not in the pack folder`);
        this.drags.push({ kind: "sticker", id: s.id });
        return null;
      }
      case "drag_thumbnail": {
        const p = this.pack(args.packId);
        const path = this.thumbPath(p);
        if (!path || !this.files.has(path)) throw new Error(`the thumbnail ${path ?? ""} is missing from the pack folder`);
        this.drags.push({ kind: "thumbnail", id: p.id });
        return null;
      }

      // ---- clipboard (clipboard_commands.rs) ----
      case "clipboard_set_image":
        this.clipboardFrame = body.slice();
        return null;
      case "clipboard_get_image": {
        if (!this.clipboardFrame) throw new Error("the clipboard holds no image (it is empty, or holds text or files)");
        return this.clipboardFrame.slice().buffer;
      }

      // ---- editor: files ----
      case "editor_probe_image": {
        const f = this.fileOf(args.path);
        return { width: f.width, height: f.height, exceedsCap: Math.max(f.width, f.height) > CAP_SIDE };
      }
      case "editor_import_image": {
        const f = this.fileOf(args.path);
        const out = im.frameOf(await this.decode(f.bytes, f.mime, args.scaleToFit));
        for (const id of [...this.vanishOnImport]) {
          const s = this.stickers.find((q) => q.id === id);
          if (s && this.stickerPath(s) === args.path) {
            this.stickers = this.stickers.filter((q) => q.id !== id);
            this.vanishOnImport.delete(id);
          }
        }
        return out;
      }
      case "editor_probe_pasted": {
        const bmp = await createImageBitmap(new Blob([body]));
        return { width: bmp.width, height: bmp.height, exceedsCap: Math.max(bmp.width, bmp.height) > CAP_SIDE };
      }
      case "editor_import_pasted":
        return im.frameOf(await this.decode(body, "", header("x-scale-to-fit") === true));
      case "editor_list_fonts":
        return this.fonts;
      // ---- editor: pixels ----
      case "editor_render_text":
        return im.textFrame(im.renderText(args.spec));
      case "editor_merge_layers":
        return im.merge(im.decodeLayers(body, header("x-merge-layers")));
      case "editor_crop_layers": {
        const meta = header("x-crop-layers") as im.LayerIn[];
        return im.crop(im.decodeLayers(body, meta), meta.map((m) => m.clip!));
      }
      case "editor_cut_layer": {
        const m = header("x-cut-layer");
        const img = this.rasterOf(body, m);
        const cov = im.polygonCoverage(m.polygon, m.width, m.height, m.transform);
        if (m.mode === "erase") return im.frameOf(im.eraseCoverage(img, cov));
        const out = im.liftCoverage(img, cov);
        return im.concat(out.hole.pixels.slice().buffer, im.placedFrame(out.x, out.y, out.cutout));
      }
      case "editor_wand_select": {
        const m = header("x-wand-select");
        return im.wand(this.rasterOf(body, m), m.transform, m.seed, m.tolerance, m.feather !== false);
      }
      case "editor_cut_mask": {
        const m = header("x-cut-mask");
        const img = this.rasterOf(body, m);
        const place = m.mask;
        const covPart = body.subarray(m.width * m.height * 4);
        const cov = new Uint8Array(m.width * m.height);
        for (let y = 0; y < place.height; y++) for (let x = 0; x < place.width; x++) cov[(place.y + y) * m.width + place.x + x] = covPart[y * place.width + x];
        if (m.mode === "erase") return im.frameOf(im.eraseCoverage(img, cov));
        const out = im.liftCoverage(img, cov);
        return im.concat(out.hole.pixels.slice().buffer, im.placedFrame(out.x, out.y, out.cutout));
      }
      case "editor_compose_mask": {
        const m = header("x-compose-mask");
        return im.compose(m.width, m.height, m.transform, m.contributions, body);
      }
      case "editor_apply_effect": {
        const m = header("x-effect");
        const [layer] = im.decodeLayers(body, [m]);
        return im.effect(layer, m.effect);
      }
      case "editor_background_model_status":
        // ml/mod.rs BackgroundRemover::status: the cache's state and the pinned size.
        return { downloaded: this.modelDownloaded, sizeBytes: MODEL_BYTES };
      case "editor_download_background_model": {
        // ml/mod.rs BackgroundRemover::download: one download at a time (the `downloading` lock, mod.rs:81),
        // the cancel flag cleared as it begins, a cached model answering "done" with NO progress report, else
        // a 0 report and the copy, which notices a cancel between chunks (download.rs copy_checked).
        const before = this.modelDownloadLock;
        let unlock!: () => void;
        this.modelDownloadLock = new Promise<void>((r) => (unlock = r));
        await before;
        try {
          this.modelDownloadCancelled = false;
          if (this.modelDownloaded) return "done";
          let index = 0;
          this.sendProgress(args.onProgress, index++, { received: 0, total: MODEL_BYTES });
          // A held call waits here, where Rust's chunk loop runs, so a cancel can win the race.
          await this.passGate(cmd, new Promise<void>((r) => (this.modelCancelWait = r)));
          this.modelCancelWait = null;
          if (this.modelDownloadCancelled) return "cancelled";
          this.sendProgress(args.onProgress, index++, { received: MODEL_BYTES, total: MODEL_BYTES });
          this.modelDownloaded = true;
          return "done";
        } finally {
          unlock();
        }
      }
      case "editor_cancel_background_download":
        // ml/mod.rs BackgroundRemover::cancel_download: sets the flag the copy checks between chunks.
        this.modelDownloadCancelled = true;
        this.modelCancelWait?.();
        return null;
      case "editor_remove_background": {
        const m = header("x-remove-background");
        // ml/mod.rs BackgroundRemover::remove: load() refuses a model that is not cached (NOT_DOWNLOADED).
        if (!this.modelDownloaded) throw new Error(NOT_DOWNLOADED);
        const out = im.removeBackground(this.rasterOf(body, m));
        // ml/matting.rs has_visible_pixels: a removal that leaves nothing visible found no subject.
        if (!out.pixels.some((v, i) => i % 4 === 3 && v > 0)) throw new Error(NOTHING_FOUND);
        return im.frameOf(out);
      }
      case "editor_save_image":
        return this.save(body, header("x-save-image"));
      default:
        if (cmd.startsWith("plugin:")) return null;
        throw new Error(`e2e fake backend: command "${cmd}" is not implemented`);
    }
  }

  /** The bundled Twemoji face's bytes, for a Custom emoji style that must really load. */
  private bundledFontPromise: Promise<Uint8Array> | null = null;
  private bundledFont(): Promise<Uint8Array> {
    this.bundledFontPromise ??= (async () => {
      const response = await fetch("/fonts/Twemoji_COLRv0.ttf");
      return new Uint8Array(await response.arrayBuffer());
    })();
    return this.bundledFontPromise;
  }

  private rasterOf(body: Uint8Array, m: { width: number; height: number }): im.Img {
    const len = m.width * m.height * 4;
    return { width: m.width, height: m.height, pixels: new Uint8ClampedArray(body.buffer.slice(body.byteOffset, body.byteOffset + len)) };
  }

  private async decode(bytes: Uint8Array, mime: string, scaleToFit: boolean): Promise<im.Img> {
    const bmp = await createImageBitmap(new Blob([bytes], mime ? { type: mime } : undefined));
    let { width, height } = bmp;
    if (Math.max(width, height) > CAP_SIDE) {
      if (!scaleToFit) throw new Error(`the image is ${width}x${height}, larger than ${CAP_SIDE}x${CAP_SIDE}`);
      const k = CAP_SIDE / Math.max(width, height);
      width = Math.max(1, Math.round(width * k));
      height = Math.max(1, Math.round(height * k));
    }
    const c = new OffscreenCanvas(width, height);
    c.getContext("2d")!.drawImage(bmp, 0, 0, width, height);
    return im.fromCanvas(c);
  }

  private nextForced(kind: "png" | "webp"): number | undefined {
    const list = this.forcedSizes[kind];
    if (!list || !list.length) return undefined;
    return list.length > 1 ? list.shift() : list[0];
  }

  private async save(body: Uint8Array, m: any): Promise<unknown> {
    this.lastSave = { width: m.width, height: m.height, format: m.format, target: m.target, emojiString: m.emojiString, layers: m.layers.map((l: any) => ({ text: l.text?.text ?? null, textColor: l.text?.color ?? null, fontFamily: l.text?.fontFamily ?? null, transform: l.transform })) };
    const thumb = m.target.kind === "thumbnail";
    const side = thumb ? 100 : 512;
    const ok = thumb ? m.width === side && m.height === side : Math.max(m.width, m.height) === side;
    if (!ok) throw new Error(`the canvas is ${m.width}x${m.height}, which does not meet the ${thumb ? "thumbnail" : "sticker"} size rule`);
    const maxKilobytes = thumb ? 128 : 512;
    const layers = im.decodeLayers(body, m.layers);
    const flat = im.renderWindow(layers, 0, 0, m.width, m.height);
    const mime = m.format === "png" ? "image/png" : "image/webp";
    const blob = await im.toCanvas(flat).convertToBlob({ type: mime });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const forced = this.nextForced(m.format);
    const size = forced ?? bytes.length;
    if (size > maxKilobytes * 1024) return { kind: "tooLarge", format: m.format, bytes: size, maxKilobytes };
    const quality = m.format === "webp" ? 100 : null;
    const file: FakeFile = { bytes, mime: blob.type, width: m.width, height: m.height };
    const t = m.target;
    if (t.kind === "thumbnail") {
      const p = this.pack(t.packId);
      p.thumbnail = `thumbnail.${m.format}`;
      this.files.set(join(join(this.libraryPath ?? LIB, p.shortName), p.thumbnail), file);
      this.forgetThumbnailPresence(p.id);
      return { kind: "savedThumbnail", pack: p, bytes: size, quality };
    }
    if (t.kind === "append") {
      this.pack(t.packId);
      const full = packFullError(this.stickersOf(t.packId).length, 1, "this pack");
      if (full) throw new Error(full);
      const s = this.newSticker(t.packId, m.format);
      s.emojiString = m.emojiString ?? "";
      this.files.set(this.stickerPath(s), file);
      return { kind: "saved", sticker: s, bytes: size, quality };
    }
    const s = this.sticker(t.stickerId);
    this.files.delete(this.stickerPath(s));
    s.format = m.format;
    s.fileName = stickerFileName(s.position, m.format);
    this.files.set(this.stickerPath(s), file);
    this.forgetStickerPresence(s.packId, s.id);
    return { kind: "saved", sticker: s, bytes: size, quality };
  }
}

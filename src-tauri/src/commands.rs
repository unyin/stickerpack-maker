//! Tauri commands exposed to the webview. The typed TS wrappers live in
//! `src/api.ts`; command names and camelCase field names must stay in sync.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::MutexGuard,
};

use serde::Serialize;
use tauri::{Manager, Runtime, State};

use crate::config::{AppConfig, EmojiStyle, ScrollMode};
use crate::pack_commands::LibraryLock;
use crate::{editor, library, ml, SharedConfig};

/// Library lifecycle status reported to the UI.
/// Mirrors the `LibraryStatus` union in src/api.ts (serde lowercase).
#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LibraryStatus {
    Unconfigured,
    Ready,
    Invalid,
}

/// Snapshot of the app configuration for the UI.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStateDto {
    pub library_path: Option<String>,
    pub library_status: LibraryStatus,
    /// Why the configured Library is unusable (set only when status = Invalid).
    pub library_error: Option<String>,
    /// The emoji style the app draws with (SPM-17); mirrors the EmojiStyle
    /// union in src/emoji-style.ts (serde lowercase).
    pub emoji_style: EmojiStyle,
    /// The stored custom emoji font path, shown in Settings; only set for
    /// a style chosen at least once, never verified at read time.
    pub custom_emoji_font_path: Option<String>,
    /// What a plain scroll on the Editor canvas does (SPM-114); mirrors the
    /// ScrollMode union in src/api.ts (serde lowercase).
    pub scroll_mode: ScrollMode,
}

fn build_state_dto(cfg: &AppConfig) -> AppStateDto {
    let (library_path, library_status, library_error) = match &cfg.library_path {
        None => (None, LibraryStatus::Unconfigured, None),
        Some(dir) => {
            let path = dir.to_string_lossy().into_owned();
            match library::validate_intact(dir) {
                Ok(()) => (Some(path), LibraryStatus::Ready, None),
                Err(e) => (Some(path), LibraryStatus::Invalid, Some(e)),
            }
        }
    };
    AppStateDto {
        library_path,
        library_status,
        library_error,
        emoji_style: cfg.emoji_style,
        custom_emoji_font_path: cfg
            .custom_emoji_font_path
            .as_ref()
            .map(|p| p.to_string_lossy().into_owned()),
        scroll_mode: cfg.scroll_mode,
    }
}

fn lock_config<'a>(
    state: &'a State<'_, SharedConfig>,
) -> Result<MutexGuard<'a, AppConfig>, String> {
    state
        .config
        .lock()
        .map_err(|_| "app config lock poisoned".to_string())
}

/// Persist a new Library path and return the resulting state snapshot.
/// One lock guard is held across clone -> save -> assign so concurrent
/// commands serialize: disk is written before memory is updated, and a
/// failed write never leaves memory and disk disagreeing.
fn set_library_path<R: Runtime>(
    app: &tauri::AppHandle<R>,
    state: &State<SharedConfig>,
    lock: &State<LibraryLock>,
    dir: PathBuf,
) -> Result<AppStateDto, String> {
    let file = crate::config_file_path(app)?;
    let mut guard = lock_config(state)?;
    let mut next = guard.clone();
    next.library_path = Some(dir);
    next.save(&file)?;
    *guard = next;
    let dto = build_state_dto(&guard);
    // Lock order is serial -> config (`with_library`), so the config guard
    // must be released before `reset()` waits on `serial`. The path is already
    // assigned, so any operation that starts after this point sees the new
    // Library, and `reset()` (under serial) clears what an older one left.
    drop(guard);
    lock.reset(); // the memo is per Library, not per pack id
    Ok(dto)
}

#[tauri::command(async)]
pub fn get_app_state(state: State<'_, SharedConfig>) -> Result<AppStateDto, String> {
    Ok(build_state_dto(&*lock_config(&state)?))
}

/// Suggested default for the first-run flow: Documents\Stickerpack Library.
#[tauri::command]
pub fn default_library_path<R: Runtime>(app: tauri::AppHandle<R>) -> Result<String, String> {
    let documents = app
        .path()
        .document_dir()
        .map_err(|e| format!("cannot resolve Documents folder: {e}"))?;
    Ok(documents.join("Stickerpack Library").to_string_lossy().into_owned())
}

/// First run / settings: create a fresh Library in a new or empty folder,
/// then persist its path in the app config.
#[tauri::command(async)]
pub fn create_library<R: Runtime>(
    path: String,
    app: tauri::AppHandle<R>,
    state: State<'_, SharedConfig>,
    lock: State<'_, LibraryLock>,
) -> Result<AppStateDto, String> {
    let dir = PathBuf::from(path);
    library::create_fresh(&dir)?;
    set_library_path(&app, &state, &lock, dir)
}

/// Settings: re-point at another INTACT Library (database included), then
/// persist its path. An older database is upgraded on open; no reconstruction
/// from loose files (SPEC §3).
#[tauri::command(async)]
pub fn repoint_library<R: Runtime>(
    path: String,
    app: tauri::AppHandle<R>,
    state: State<'_, SharedConfig>,
    lock: State<'_, LibraryLock>,
) -> Result<AppStateDto, String> {
    let dir = PathBuf::from(path);
    library::validate_intact(&dir)?;
    set_library_path(&app, &state, &lock, dir)
}

// ---- Emoji style (SPM-17) ----

/// Custom emoji font files the Custom style accepts: real font containers
/// the webview's FontFace can parse. Case-insensitive.
const CUSTOM_EMOJI_FONT_EXTENSIONS: [&str; 3] = ["ttf", "otf", "woff2"];

/// The cap guards the font's trip through the app, not a single engine's
/// refusal. It was pinned to Blink's 128 MiB web-font limit (WebView2's
/// kMaxDecompressedSizeMb), whose only symptom in JS is an opaque "Invalid
/// font data". The Mac's WKWebView (SPM-79) has no such limit: padded valid
/// fonts of 16 MiB up to 1 GiB all loaded through `new FontFace(name,
/// arrayBuffer).load()` (ADR-0005's SPM-79 amendment has the method), so the
/// cap is now ours: the file is read whole, cached for the canvas, and sent
/// to the webview as an ArrayBuffer, so an unbounded pick would pin memory
/// for nothing. 512 MiB sits well above any real emoji font (Apple Color
/// Emoji is 192 MB) and half of what was measured to load. The guard checks
/// the file's size, exact for .ttf/.otf; a .woff2 under the cap can still
/// decompress past what an engine accepts and land on its opaque refusal
/// (woff2 decoding is parked, SPEC v3 lot). The same guard covers the font
/// library's copies once SPM-71 lands (earlier caps: 64 MiB, briefly 256 MiB,
/// then 128 MiB; .scratch/v2-path/issues/03-emoji-fonts.md, owner,
/// 2026-11-27/28).
const CUSTOM_EMOJI_FONT_MAX_BYTES: u64 = 512 * 1024 * 1024;

/// Validate a picked custom emoji font path: suffix, existence, size cap.
/// The command takes any path from the webview, so the guard (not the UI's
/// file filter) is the real bound (the editor_import_image precedent).
fn custom_emoji_font_problem(path: &str) -> Option<String> {
    let p = PathBuf::from(path);
    let ext_ok = p
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|e| CUSTOM_EMOJI_FONT_EXTENSIONS.contains(&e.as_str()));
    if !ext_ok {
        return Some(format!("not a .ttf, .otf or .woff2 font file: {path}"));
    }
    match fs::metadata(&p) {
        Ok(m) if m.len() > CUSTOM_EMOJI_FONT_MAX_BYTES => Some(format!(
            "font file {path} is {} MB; the app loads emoji fonts of up to {} MB \
             (the file is held in memory and handed to the embedded web \
             engine), so this one cannot be loaded — pick a smaller font \
             file",
            // Ceiling for the file's size: truncating would quote a size
            // smaller than reality — the cap + 1 byte would print the cap's own "MB",
            // the very limit the message names. The limit itself is a whole
            // MiB, so plain division stays exact.
            m.len().div_ceil(1024 * 1024),
            CUSTOM_EMOJI_FONT_MAX_BYTES / (1024 * 1024)
        )),
        Ok(_) => None,
        Err(e) => Some(format!("cannot read {path}: {e}")),
    }
}

/// Settings: choose the emoji style (SPM-17) and persist it, then return the
/// resulting state snapshot. `custom_path` goes with style = "custom": the
/// freshly picked font file's path, stored to be read from its original
/// location — never copied into the app or the Library. A non-custom style
/// keeps a stored path, so switching back to Custom needs no re-pick.
#[tauri::command(async)]
pub fn set_emoji_style(
    style: String,
    custom_path: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, SharedConfig>,
) -> Result<AppStateDto, String> {
    // Reject a typo from the UI instead of silently landing on the default.
    let style = EmojiStyle::parse(&style)?;
    let file = crate::config_file_path(&app)?;
    let mut guard = lock_config(&state)?;
    let mut next = guard.clone();
    next.emoji_style = style;
    if let Some(path) = custom_path {
        next.custom_emoji_font_path = Some(PathBuf::from(path));
    }
    // One guard across clone -> save -> assign (the set_library_path pattern):
    // disk is written before memory is updated, so a failed write never
    // leaves the two disagreeing.
    next.save(&file)?;
    *guard = next;
    Ok(build_state_dto(&guard))
}

/// Settings: choose what a plain scroll on the canvas does (SPM-114) and
/// persist it, then return the state snapshot.
#[tauri::command(async)]
pub fn set_scroll_mode(
    mode: String,
    app: tauri::AppHandle,
    state: State<'_, SharedConfig>,
) -> Result<AppStateDto, String> {
    let mode = ScrollMode::parse(&mode)?;
    let file = crate::config_file_path(&app)?;
    let mut guard = lock_config(&state)?;
    let mut next = guard.clone();
    next.scroll_mode = mode;
    // Disk first, then memory (the set_emoji_style pattern).
    next.save(&file)?;
    *guard = next;
    Ok(build_state_dto(&guard))
}

/// Custom emoji style (SPM-17): the stored font file's bytes, for a FontFace
/// in the webview. Missing or oversized files are refused; a file that exists
/// but is not a real font fails at FontFace.load in the webview, which then
/// falls back to the Android style with a message.
#[tauri::command(async)]
pub fn read_custom_emoji_font(path: String) -> Result<tauri::ipc::Response, String> {
    if let Some(problem) = custom_emoji_font_problem(&path) {
        return Err(problem);
    }
    let bytes = fs::read(&path).map_err(|e| format!("cannot read {path}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

// ---- Licence texts (SPM-29) ----

/// The bundled third-party notices' file name, as `bundle.resources` in
/// tauri.conf.json places it in the resource directory (the install folder
/// next to the exe on Windows; target/<profile> in `tauri dev`, where
/// tauri-build copies it).
const NOTICES_FILE: &str = "THIRD-PARTY-NOTICES.txt";

/// Where the notices file sits under a resource directory, or why it is not
/// there. A plain existence check gives the owner a clear message in
/// Settings instead of the shell's own "file not found" dialog.
fn notices_path(resource_dir: &Path) -> Result<PathBuf, String> {
    let path = resource_dir.join(NOTICES_FILE);
    if path.is_file() {
        Ok(path)
    } else {
        Err(format!(
            "cannot find the licence texts at {}: reinstall the app",
            path.display()
        ))
    }
}

/// Settings, Credits, "Open licence texts": opens THIRD-PARTY-NOTICES.txt in
/// the user's default app for .txt. The core resolves the path and opens it
/// itself, so the webview gets no opener permission.
#[tauri::command(async)]
pub fn open_licence_texts(app: tauri::AppHandle) -> Result<(), String> {
    let dir = app.path().resource_dir().map_err(|e| format!("cannot find the app's resource folder: {e}"))?;
    let path = notices_path(&dir)?;
    tauri_plugin_opener::open_path(&path, None::<&str>)
        .map_err(|e| format!("cannot open {}: {e}", path.display()))
}

// ---- The text renderer's emoji chain (SPM-20) ----

/// The bundled emoji fonts' asset paths (SPM-17's files in public/fonts,
/// which vite copies into dist/, the app's frontendDist).
const BUNDLED_NOTO: &str = "fonts/Noto-COLRv1.ttf";
const BUNDLED_TWEMOJI: &str = "fonts/Twemoji_COLRv1.ttf";

/// A bundled emoji font's bytes, cached for the process: the embedded
/// frontendDist asset at release (AssetResolver — no installer growth; the
/// bytes already ship in the exe), dist/ from disk in dev, and in a dev
/// run without a built dist the very file the dev webview serves from
/// public/ (a stale-or-absent dist must not desync the canvas from the
/// DOM). The public/ fallback compiles out of release, where the resolver
/// always works.
fn bundled_emoji_font<R: Runtime>(app: &tauri::AppHandle<R>, path: &str) -> Option<std::sync::Arc<Vec<u8>>> {
    if let Some(asset) = app.asset_resolver().get(path.to_string()) {
        return Some(std::sync::Arc::new(asset.bytes));
    }
    #[cfg(debug_assertions)]
    {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../public").join(path);
        if let Ok(bytes) = fs::read(&file) {
            return Some(std::sync::Arc::new(bytes));
        }
    }
    eprintln!("cannot load the bundled emoji font {path}; emoji fall back to the system fonts");
    None
}

fn noto_bytes<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<std::sync::Arc<Vec<u8>>> {
    static CACHE: std::sync::OnceLock<Option<std::sync::Arc<Vec<u8>>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| bundled_emoji_font(app, BUNDLED_NOTO)).clone()
}

fn twemoji_bytes<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<std::sync::Arc<Vec<u8>>> {
    static CACHE: std::sync::OnceLock<Option<std::sync::Arc<Vec<u8>>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| bundled_emoji_font(app, BUNDLED_TWEMOJI)).clone()
}

/// The custom style's font file read from its stored path, cached by path
/// (the canvas twin of the webview's one FontFace under the alias): the
/// read_custom_emoji_font guards apply, and a file the Rust parser cannot
/// read (woff2, say — a documented limit) is skipped, falling to the
/// bundled Noto behind it.
type CustomEmojiFontCache = std::sync::Mutex<Option<(PathBuf, std::sync::Arc<Vec<u8>>)>>;

fn custom_emoji_font_bytes(path: &PathBuf) -> Option<std::sync::Arc<Vec<u8>>> {
    static CACHE: std::sync::OnceLock<CustomEmojiFontCache> = std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((cached, bytes)) = guard.as_ref() {
            if cached == path {
                return Some(bytes.clone());
            }
        }
    }
    let bytes = match custom_emoji_font_problem(&path.to_string_lossy()) {
        Some(why) => {
            eprintln!("the custom emoji font is skipped: {why}");
            None
        }
        None => match fs::read(path) {
            Ok(bytes) => Some(std::sync::Arc::new(bytes)),
            Err(e) => {
                eprintln!("the custom emoji font is skipped: cannot read {}: {e}", path.display());
                None
            }
        },
    };
    if let (Ok(mut guard), Some(bytes)) = (cache.lock(), &bytes) {
        *guard = Some((path.clone(), bytes.clone()));
    }
    bytes
}

/// The emoji font chain for the current style (SPM-20), the Rust twin of
/// the webview's EMOJI_STYLE_STACKS (src/emoji-style.ts): the style's own
/// font first, then the system emoji fonts. A chain font that covers a
/// character only in monochrome is skipped by the renderer itself
/// (never monochrome outlines, SPEC §5), so the tail never draws emoji
/// where the style's font already could.
fn emoji_fonts<R: Runtime>(app: &tauri::AppHandle<R>, cfg: &AppConfig) -> editor::emoji::EmojiFonts {
    use editor::emoji::{EmojiSource, EmojiFonts};
    let mut sources: Vec<EmojiSource> = Vec::new();
    match cfg.emoji_style {
        EmojiStyle::Android => {
            if let Some(bytes) = noto_bytes(app) {
                sources.push(EmojiSource::Bytes(bytes));
            }
        }
        EmojiStyle::Twemoji => {
            if let Some(bytes) = twemoji_bytes(app) {
                sources.push(EmojiSource::Bytes(bytes));
            }
        }
        // Nothing bundled: the platform's system emoji font IS the style's
        // font (the system tail below; "windows" is its stored name).
        EmojiStyle::Windows => {}
        EmojiStyle::Custom => {
            if let Some(path) = &cfg.custom_emoji_font_path {
                if let Some(bytes) = custom_emoji_font_bytes(path) {
                    sources.push(EmojiSource::Bytes(bytes));
                }
            }
            // A broken, missing or unparsable custom file falls to the
            // bundled Noto, the canvas twin of the webview's Android
            // fallback (SPM-17's applyEmojiStyle).
            if let Some(bytes) = noto_bytes(app) {
                sources.push(EmojiSource::Bytes(bytes));
            }
        }
    }
    // The platform's own emoji font first (SPM-79): Apple Color Emoji on a
    // Mac, Segoe UI Emoji elsewhere (Windows still compiles, untested), then
    // an installed Noto. The names are fontdb families; Apple's is a .ttc
    // whose faces fontdb memory-maps and finds by this name.
    let system_families: [&str; 2] = if cfg!(target_os = "macos") {
        ["Apple Color Emoji", "Noto Color Emoji"]
    } else {
        ["Segoe UI Emoji", "Noto Color Emoji"]
    };
    for family in system_families {
        let query =
            fontdb::Query { families: &[fontdb::Family::Name(family)], ..fontdb::Query::default() };
        if let Some(id) = editor::text::system_fonts().query(&query) {
            sources.push(EmojiSource::System(id));
        }
    }
    EmojiFonts::new(sources)
}

/// The style's emoji chain as the commands take it (SPM-20): the config is
/// read under its lock and the guard is DROPPED here, before any pixel
/// work — `with_library` re-locks the config (pack_commands.rs documents
/// the order), so a caller holding it across a save deadlocks the app.
pub(crate) fn style_emoji_fonts<R: Runtime>(
    app: &tauri::AppHandle<R>,
    state: &State<'_, SharedConfig>,
) -> Result<editor::emoji::EmojiFonts, String> {
    let config = lock_config(state)?;
    Ok(emoji_fonts(app, &config))
}

// ---- Editor (ADR-0005: one-shot pixel work in Rust) ----

/// Header-only probe of an import candidate: displayed size and whether it
/// exceeds the import cap (the UI then asks to scale or cancel).
#[tauri::command(async)]
pub fn editor_probe_image(path: String) -> Result<editor::import::ImageInfo, String> {
    editor::import::probe(&PathBuf::from(path))
}

/// Decode an image for the Editor and return it as a binary frame (u32 LE
/// width, u32 LE height, straight RGBA8) — raw bytes, never JSON.
/// `scale_to_fit` is "Scale to fit" in the import cap dialog.
#[tauri::command(async)]
pub fn editor_import_image(path: String, scale_to_fit: bool) -> Result<tauri::ipc::Response, String> {
    let image = editor::import::import(&PathBuf::from(path), scale_to_fit)?;
    Ok(tauri::ipc::Response::new(image.to_frame()))
}

/// Header carrying the merge request's per-layer sizes and transforms
/// (JSON array of `LayerMeta`); the pixels travel as the raw body.
pub const MERGE_LAYERS_HEADER: &str = "x-merge-layers";

/// Merge selected layers (SPEC §6). Request: raw body = the raster layers'
/// RGBA bytes concatenated bottom to top, header `x-merge-layers` = every
/// layer's size and transform, plus the text of text layers (which have no
/// bytes in the body). A text layer rasterises with the style's emoji
/// chain (SPM-20). Response: `PlacedImage::to_frame` (origin + image).
#[tauri::command(async)]
pub fn editor_merge_layers(
    request: tauri::ipc::Request<'_>,
    app: tauri::AppHandle,
    state: State<'_, SharedConfig>,
) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "merge")?;
    let meta: Vec<editor::layers::LayerMeta> = serde_json::from_str(header(&request, MERGE_LAYERS_HEADER)?)
        .map_err(|e| format!("merge layer header is invalid: {e}"))?;
    let emoji = style_emoji_fonts(&app, &state)?;
    let layers = editor::layers::split_layers(&meta, body, editor::text::system_fonts(), &emoji)?;
    let merged = editor::merge::merge(&layers)?;
    Ok(tauri::ipc::Response::new(merged.to_frame()))
}

/// Header carrying the crop request's per-layer sizes, transforms and clip
/// rectangles (JSON array of `CropMeta`); the pixels travel as the raw body.
pub const CROP_LAYERS_HEADER: &str = "x-crop-layers";

/// Crop layers to the crop box (SPEC §6). Request: raw body = the raster
/// layers' RGBA bytes concatenated, header `x-crop-layers` = their sizes,
/// transforms and clips (text layers carry their text and no bytes). A
/// text layer rasterises with the style's emoji chain (SPM-20).
/// Response: one u32 LE keep/drop flag per layer (1 kept, 0 dropped — its
/// whole clip came out fully transparent, so Crop discards that layer in the
/// same undo step, owner decision 2026-11-21), then the kept clips' RGBA
/// bytes, concatenated in order.
#[tauri::command(async)]
pub fn editor_crop_layers(
    request: tauri::ipc::Request<'_>,
    app: tauri::AppHandle,
    state: State<'_, SharedConfig>,
) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "crop")?;
    let meta: Vec<editor::crop::CropMeta> = serde_json::from_str(header(&request, CROP_LAYERS_HEADER)?)
        .map_err(|e| format!("crop layer header is invalid: {e}"))?;
    let emoji = style_emoji_fonts(&app, &state)?;
    let layers = editor::crop::split_crop_layers(&meta, body, editor::text::system_fonts(), &emoji)?;
    Ok(tauri::ipc::Response::new(editor::crop::crop(&layers)?))
}

/// The raw body of a binary request, or an error naming the request.
fn raw_body<'a>(request: &'a tauri::ipc::Request<'_>, what: &str) -> Result<&'a [u8], String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(body) => Ok(body),
        _ => Err(format!("{what} request must carry raw bytes")),
    }
}

/// A request header as text, or an error naming it.
fn header<'a>(request: &'a tauri::ipc::Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .ok_or_else(|| format!("the request is missing the {name} header"))?
        .to_str()
        .map_err(|e| format!("the {name} header is not text: {e}"))
}

/// Header saying whether a pasted image over the import cap may be scaled
/// to fit ("true" is "Scale to fit" in the cap dialog).
pub const SCALE_TO_FIT_HEADER: &str = "x-scale-to-fit";

/// Probe a pasted image (SPM-9): raw body = its encoded bytes (PNG, JPEG or
/// WEBP, as the clipboard gives them). Same answer as `editor_probe_image`.
#[tauri::command(async)]
pub fn editor_probe_pasted(request: tauri::ipc::Request<'_>) -> Result<editor::import::ImageInfo, String> {
    editor::import::probe_bytes(raw_body(&request, "paste")?)
}

/// Decode a pasted image (SPM-9) under the same import cap rule as
/// `editor_import_image`. Request: raw body = the encoded bytes, header
/// `x-scale-to-fit`. Response: `Rgba::to_frame`.
#[tauri::command(async)]
pub fn editor_import_pasted(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let scale_to_fit = header(&request, SCALE_TO_FIT_HEADER)? == "true";
    let image = editor::import::import_bytes(raw_body(&request, "paste")?, scale_to_fit)?;
    Ok(tauri::ipc::Response::new(image.to_frame()))
}

/// The system's font families for the text tool (SPM-9), sorted. The first
/// call scans the font folders, so it runs off the main thread.
#[tauri::command(async)]
pub fn editor_list_fonts() -> Vec<String> {
    editor::text::families(editor::text::system_fonts())
}

/// Draw a text layer at scale 1 (SPM-9): what the view shows and the box the
/// layer is measured by. Emoji draw from the style's chain, in colour
/// (SPM-20). Response: `TextRender::to_frame` (metrics + image).
#[tauri::command(async)]
pub fn editor_render_text(
    spec: editor::text::TextSpec,
    app: tauri::AppHandle,
    state: State<'_, SharedConfig>,
) -> Result<tauri::ipc::Response, String> {
    let emoji = style_emoji_fonts(&app, &state)?;
    let render = editor::text::render(editor::text::system_fonts(), &emoji, &spec)?;
    Ok(tauri::ipc::Response::new(render.to_frame()))
}

/// Header carrying the cut request's layer size, transform and selection
/// polygon (JSON `CutMeta`); the layer's pixels travel as the raw body.
pub const CUT_LAYER_HEADER: &str = "x-cut-layer";

/// Cut a selection out of a raster layer (SPM-9), or erase it in place
/// (SPM-22: Delete with a Rectangle/Lasso selection drawn). Request: raw
/// body = the layer's RGBA bytes, header `x-cut-layer`; the mode in the
/// header lifts by default. Response: `Cut::to_frame` (the layer with a
/// hole, then the placed cutout) for a lift, `Rgba::to_frame` (the hole)
/// for an erase.
#[tauri::command(async)]
pub fn editor_cut_layer(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "cut")?;
    let meta: editor::cut::CutMeta = serde_json::from_str(header(&request, CUT_LAYER_HEADER)?)
        .map_err(|e| format!("the cut header is invalid: {e}"))?;
    let layer = meta.decode_layer(body)?;
    let frame = match meta.mode {
        editor::cut::CutMode::Lift => editor::cut::cut(&layer, &meta.polygon)?.to_frame(),
        editor::cut::CutMode::Erase => editor::cut::erase_polygon(&layer, &meta.polygon)?.to_frame(),
    };
    Ok(tauri::ipc::Response::new(frame))
}

/// Header carrying a wand request's layer size and transform, the clicked
/// spot and the tolerance.
pub const WAND_HEADER: &str = "x-wand-select";

/// Select the colour-similar contiguous region around a clicked spot
/// (SPM-22). Request: raw body = the target layer's RGBA bytes, header
/// `x-wand-select`; the feather rides in the header and defaults on.
/// Response: `WandMask::to_frame` (the mask's place and size, then its
/// coverage bytes).
#[tauri::command(async)]
pub fn editor_wand_select(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "wand")?;
    let meta: editor::wand::WandMeta = serde_json::from_str(header(&request, WAND_HEADER)?)
        .map_err(|e| format!("the wand header is invalid: {e}"))?;
    let layer = meta.decode_layer(body)?;
    let mask = editor::wand::select(&layer, &meta.seed, meta.tolerance, meta.feather)?;
    Ok(tauri::ipc::Response::new(mask.to_frame()))
}

/// Header carrying a mask cut's layer size and transform, the mask's place
/// and the mode.
pub const CUT_MASK_HEADER: &str = "x-cut-mask";

/// Cut or erase a wand selection's coverage mask out of a raster layer
/// (SPM-22). Request: raw body = the layer's RGBA bytes then the mask's
/// coverage, header `x-cut-mask`. Response: `Cut::to_frame` for a lift,
/// `Rgba::to_frame` for an erase.
#[tauri::command(async)]
pub fn editor_cut_mask(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "mask cut")?;
    let meta: editor::wand::CutMaskMeta = serde_json::from_str(header(&request, CUT_MASK_HEADER)?)
        .map_err(|e| format!("the mask cut header is invalid: {e}"))?;
    let (layer, mask) = meta.decode(body)?;
    let frame = match meta.mode {
        editor::cut::CutMode::Lift => editor::wand::cut_mask(&layer, &mask)?.to_frame(),
        editor::cut::CutMode::Erase => editor::wand::erase_mask(&layer, &mask)?.to_frame(),
    };
    Ok(tauri::ipc::Response::new(frame))
}

/// Header carrying a compose request's grid (size and transform) and its
/// contributions in order (JSON `ComposeMeta`); the mask contributions'
/// coverage bytes travel as the raw body.
pub const COMPOSE_MASK_HEADER: &str = "x-compose-mask";

/// Merge a floating selection's contributions into one grid's coverage mask
/// (SPM-23): the target layer's own grid when Cut or Delete applies the
/// selection, the document's for the dashed-outline preview. Request: raw
/// body = the mask contributions' coverage bytes, concatenated in order,
/// header `x-compose-mask`. Response: `WandMask::to_frame` cropped to the
/// covered bounds; a zero-size frame when nothing is covered (the webview
/// reads that as "clear the selection").
#[tauri::command(async)]
pub fn editor_compose_mask(request: tauri::ipc::Request<'_>) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "selection compose")?;
    let meta: editor::compose::ComposeMeta = serde_json::from_str(header(&request, COMPOSE_MASK_HEADER)?)
        .map_err(|e| format!("the compose header is invalid: {e}"))?;
    let mask = editor::compose::compose(&meta, body)?;
    Ok(tauri::ipc::Response::new(mask.to_frame()))
}

/// Header carrying the effect request's layer size, transform (or text)
/// and effect settings (JSON `EffectMeta`); a raster layer's pixels travel
/// as the raw body.
pub const EFFECT_HEADER: &str = "x-effect";

/// Draw an outline or fuzzy glow on one layer (SPM-8): both the live
/// preview and the result Apply bakes in (ADR-0008). Since SPM-18 the
/// Outline tool on a TEXT layer previews and applies through
/// `editor_render_text` and a style change instead (src/views/editor.ts);
/// this command still draws Glow on text and every raster target. Request:
/// raw body = the raster layer's RGBA bytes (none for a text layer, which
/// Rust rasterises with the style's emoji chain, SPM-20), header
/// `x-effect`. Response: `EffectResult::to_frame` (the new transform, then
/// the grown image).
#[tauri::command(async)]
pub fn editor_apply_effect(
    request: tauri::ipc::Request<'_>,
    app: tauri::AppHandle,
    state: State<'_, SharedConfig>,
) -> Result<tauri::ipc::Response, String> {
    let body = raw_body(&request, "effect")?;
    let meta: editor::effects::EffectMeta = serde_json::from_str(header(&request, EFFECT_HEADER)?)
        .map_err(|e| format!("the effect header is invalid: {e}"))?;
    let emoji = style_emoji_fonts(&app, &state)?;
    let layer = meta.decode_layer(body, editor::text::system_fonts(), &emoji)?;
    let result = editor::effects::apply(&layer, &meta.effect)?;
    Ok(tauri::ipc::Response::new(result.to_frame()))
}

// ---- Background removal (SPM-7, ADR-0006) ----

/// Whether the model is cached yet, and its download size (the first
/// Remove background asks before downloading).
#[tauri::command]
pub fn editor_background_model_status(remover: State<'_, ml::BackgroundRemover>) -> ml::ModelStatus {
    remover.status()
}

/// Download progress for the Editor's message line.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub received: u64,
    pub total: u64,
}

/// Download the model once (a no-op when it is cached), reporting progress
/// on `on_progress`. Resolves "done" or "cancelled"; network and checksum
/// failures are errors with a plain message.
#[tauri::command(async)]
pub fn editor_download_background_model(
    remover: State<'_, ml::BackgroundRemover>,
    on_progress: tauri::ipc::Channel<DownloadProgress>,
) -> Result<ml::DownloadOutcome, String> {
    let total = remover.size_bytes();
    remover.download(&mut |received| {
        // A closed channel (the view went away) must not stop the download.
        let _ = on_progress.send(DownloadProgress { received, total });
    })
}

/// Stop the model download in progress.
#[tauri::command]
pub fn editor_cancel_background_download(remover: State<'_, ml::BackgroundRemover>) {
    remover.cancel_download();
}

/// Header carrying the removal request's layer size (JSON `{width, height}`).
pub const REMOVE_BACKGROUND_HEADER: &str = "x-remove-background";

/// Remove the background of a raster layer (SPM-7). Request: raw body = the
/// layer's RGBA bytes, header `x-remove-background`. Response:
/// `Rgba::to_frame`, the same layer with its background's alpha cleared.
#[tauri::command(async)]
pub fn editor_remove_background(
    request: tauri::ipc::Request<'_>,
    remover: State<'_, ml::BackgroundRemover>,
) -> Result<tauri::ipc::Response, String> {
    let size: ml::LayerSize = serde_json::from_str(header(&request, REMOVE_BACKGROUND_HEADER)?)
        .map_err(|e| format!("the background removal header is invalid: {e}"))?;
    let layer = size.decode(raw_body(&request, "background removal")?)?;
    Ok(tauri::ipc::Response::new(remover.remove(&layer)?.to_frame()))
}

/// Mock app builder for command tests: manages the app state every
/// Library and Editor command reads (`SharedConfig` holding `config`, and
/// a `LibraryLock`), as `lib.rs` does for the real app.
#[cfg(test)]
pub(crate) fn mock_app_builder(config: AppConfig) -> tauri::Builder<tauri::test::MockRuntime> {
    tauri::test::mock_builder()
        .manage(SharedConfig {
            config: std::sync::Mutex::new(config),
        })
        .manage(LibraryLock::default())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::library::{packs, stickers};
    use crate::pack_commands;
    use tauri::test::{mock_context, noop_assets, MockRuntime};
    use tauri::utils::config::AppDirectoriesOverride;

    /// On Linux the test re-runs itself in a child process with a
    /// redirected HOME; the child writes this marker file after its
    /// assertion passes, so the parent never relies on libtest's output.
    #[cfg(target_os = "linux")]
    const TEST_PASSED_MARKER: &str = "SPM_TEST_PASSED_MARKER";

    #[test]
    fn default_library_path_uses_os_documents() {
        #[cfg(target_os = "linux")]
        let documents = {
            const TEST_DOCUMENTS: &str = "SPM_TEST_DOCUMENTS";
            let Some(documents) = std::env::var_os(TEST_DOCUMENTS) else {
                // A headless profile may have no XDG Documents entry. Give
                // the test child a redirected one without changing this
                // process's environment or writing to the user's profile.
                let home = tempfile::tempdir().unwrap();
                let documents = home.path().join("Redirected Documents");
                let marker = home.path().join("child-passed");
                fs::write(
                    home.path().join("user-dirs.dirs"),
                    "XDG_DOCUMENTS_DIR=\"$HOME/Redirected Documents\"\n",
                )
                .unwrap();
                let out = std::process::Command::new(std::env::current_exe().unwrap())
                    .args(["--exact", "commands::tests::default_library_path_uses_os_documents"])
                    .env("HOME", home.path())
                    .env("XDG_CONFIG_HOME", home.path())
                    .env(TEST_DOCUMENTS, &documents)
                    .env(TEST_PASSED_MARKER, &marker)
                    .output()
                    .unwrap();
                assert!(
                    out.status.success() && marker.is_file(),
                    "the child test run failed or never ran the assertion\n{}\n{}",
                    String::from_utf8_lossy(&out.stdout),
                    String::from_utf8_lossy(&out.stderr)
                );
                return;
            };
            PathBuf::from(documents)
        };
        #[cfg(windows)]
        let documents = windows_documents();
        #[cfg(target_os = "macos")]
        let documents = PathBuf::from(std::env::var_os("HOME").expect("HOME")).join("Documents");

        // MockRuntime supplies the handle; its desktop PathResolver still
        // resolves Documents via Windows' Known Folder, HOME, or XDG.
        let app = tauri::test::mock_app();
        let actual = default_library_path(app.handle().clone()).unwrap();
        assert_eq!(PathBuf::from(actual), documents.join("Stickerpack Library"));
        #[cfg(target_os = "linux")]
        if let Some(marker) = std::env::var_os(TEST_PASSED_MARKER) {
            fs::write(marker, b"passed").unwrap();
        }
    }

    #[cfg(windows)]
    fn windows_documents() -> PathBuf {
        let out = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false); [Environment]::GetFolderPath('MyDocuments')",
            ])
            .output()
            .expect("powershell must run on a Windows machine");
        assert!(out.status.success());
        let reported = String::from_utf8(out.stdout).unwrap();
        assert!(!reported.trim().is_empty(), "Windows did not report MyDocuments");
        PathBuf::from(reported.trim())
    }

    fn library_app(config_dir: &Path) -> tauri::App<MockRuntime> {
        let mut context = mock_context(noop_assets());
        context.config_mut().app.app_directories_override =
            Some(AppDirectoriesOverride::Root(config_dir.to_path_buf()));
        mock_app_builder(AppConfig::load(&config_dir.join("config.json")).unwrap())
            .build(context)
            .unwrap()
    }

    #[test]
    fn create_library_command_creates_database_and_persists_selection() {
        let root = tempfile::tempdir().unwrap();
        let config_dir = root.path().join("app-config");
        let config_file = config_dir.join("config.json");
        let app = library_app(&config_dir);
        let dir = root.path().join("new-library");
        let path = dir.to_str().unwrap();

        let state = create_library(path.into(), app.handle().clone(), app.state(), app.state()).unwrap();
        assert!(dir.join("library.db").is_file(), "the command must create the Library database");
        let conn = library::open(&dir).unwrap();
        assert!(library::schema::load_packs(&conn).unwrap().is_empty());
        assert!(matches!(state.library_status, LibraryStatus::Ready));
        assert_eq!(state.library_path.as_deref(), Some(path));
        assert_eq!(AppConfig::load(&config_file).unwrap().library_path.as_deref(), Some(dir.as_path()));

        let occupied = root.path().join("occupied");
        fs::create_dir(&occupied).unwrap();
        fs::write(occupied.join("keep.txt"), "keep").unwrap();
        let error = create_library(
            occupied.to_str().unwrap().into(), app.handle().clone(), app.state(), app.state(),
        )
        .unwrap_err();
        assert!(error.contains("is not empty"), "{error}");
        assert_eq!(fs::read_to_string(occupied.join("keep.txt")).unwrap(), "keep");
        assert!(!occupied.join("library.db").exists());
        assert_eq!(get_app_state(app.state()).unwrap().library_path.as_deref(), Some(path));
        assert_eq!(AppConfig::load(&config_file).unwrap().library_path.as_deref(), Some(dir.as_path()));
    }

    fn library_with_one_sticker(dir: &Path, title: &str, source: &Path) -> (i64, i64, PathBuf) {
        library::create_fresh(dir).unwrap();
        let mut conn = library::open(dir).unwrap();
        let pack = packs::create_pack(&mut conn, dir, title, None).unwrap();
        let result = stickers::add_stickers(
            &mut conn, dir, pack.id,
            &[stickers::NewSticker { path: source.to_path_buf(), emoji_string: "🐱".into() }],
            None,
        )
        .unwrap();
        let sticker = &result.added[0];
        (pack.id, sticker.id, dir.join(pack.short_name).join(&sticker.file_name))
    }

    /// The shared setup of the re-point tests: a temp app configured at an OLD
    /// Library whose single sticker's file has just been removed, and the
    /// state memo primed with that Missing flag — what a re-point must never
    /// leak into the next Library's colliding row ids.
    struct OldLibraryWithMissingSticker {
        config_file: PathBuf,
        app: tauri::App<MockRuntime>,
        original: AppConfig,
        /// The OLD Library's pack and sticker ids (they collide with the other
        /// Library's, both databases being built the same way).
        pack: i64,
        sticker: i64,
        /// The written `cat.png` fixture the other Library's sticker is added
        /// from — every re-point test builds its second Library from it.
        source: PathBuf,
    }

    fn old_library_with_missing_sticker() -> (tempfile::TempDir, OldLibraryWithMissingSticker) {
        let root = tempfile::tempdir().unwrap();
        let config_dir = root.path().join("app-config");
        let config_file = config_dir.join("config.json");
        let old_dir = root.path().join("old-library");
        let source = root.path().join("cat.png");
        fs::write(&source, library::test_images::png("cat")).unwrap();
        let (pack, sticker, old_file) = library_with_one_sticker(&old_dir, "Old", &source);
        // Prime the state memo against the OLD Library's (removed) file.
        fs::remove_file(old_file).unwrap();
        let original = AppConfig {
            library_path: Some(old_dir),
            emoji_style: EmojiStyle::Twemoji,
            custom_emoji_font_path: None,
            scroll_mode: ScrollMode::Zoom,
        };
        original.save(&config_file).unwrap();
        let app = library_app(&config_dir);
        let before = pack_commands::open_pack(pack, app.state(), app.state()).unwrap();
        assert!(before.stickers[0].missing, "the old Library must prime the memo with Missing");
        (root, OldLibraryWithMissingSticker { config_file, app, original, pack, sticker, source })
    }

    /// A plain view load after a re-point (what other operations use; an
    /// explicit open would rescan and hide a missed memo reset): the
    /// pointed-at Library's own row loads, and the memo's Missing flag for
    /// the colliding id has not survived the re-point.
    fn view_after_repoint(app: &tauri::App<MockRuntime>, pack: i64, title: &str) -> crate::library::desync::PackView {
        let view = pack_commands::load_pack_view(pack, app.state(), app.state()).unwrap();
        assert_eq!(view.pack.title, title);
        assert!(
            !view.stickers[0].missing,
            "the memo's Missing flag for the colliding id leaked across the re-point"
        );
        view
    }

    #[test]
    fn repoint_library_command_requires_an_intact_library_and_refreshes_the_view() {
        let (root, setup) = old_library_with_missing_sticker();
        let OldLibraryWithMissingSticker { config_file, app, original, pack: old_pack, sticker: old_sticker, source } = setup;
        let new_dir = root.path().join("existing-library");
        let (new_pack, new_sticker, new_file) = library_with_one_sticker(&new_dir, "New", &source);
        // The previous Missing entry would apply to the new sticker if the
        // re-point reused the memo: both libraries have the same row ids.
        assert_eq!((old_pack, old_sticker), (new_pack, new_sticker));

        let error = repoint_library(
            root.path().to_str().unwrap().into(), app.handle().clone(), app.state(), app.state(),
        )
        .unwrap_err();
        assert!(error.contains("Re-pointing expects an intact Library"), "{error}");
        assert_eq!(AppConfig::load(&config_file).unwrap(), original);
        let still_old = pack_commands::load_pack_view(old_pack, app.state(), app.state()).unwrap();
        assert_eq!(still_old.pack.title, "Old");

        let new_path = new_dir.to_str().unwrap();
        let state = repoint_library(new_path.into(), app.handle().clone(), app.state(), app.state()).unwrap();
        assert!(matches!(state.library_status, LibraryStatus::Ready));
        assert_eq!(state.library_path.as_deref(), Some(new_path));
        let saved = AppConfig::load(&config_file).unwrap();
        assert_eq!(saved.library_path.as_deref(), Some(new_dir.as_path()));
        assert_eq!(saved.emoji_style, original.emoji_style);
        let after = view_after_repoint(&app, new_pack, "New");
        let facts = after.stickers[0].file.as_ref().unwrap();
        assert_eq!(facts.bytes, fs::metadata(new_file).unwrap().len());
    }

    /// O-06's core case on real databases: two Libraries whose pack and
    /// sticker ids collide, one of them moved on disk and pointed at twice
    /// (away from home, then back) through the real `repoint_library`
    /// command — the state memo must not leak a Missing flag across a
    /// re-point on EITHER leg (it is primed again between the two), and the
    /// pointed-at Library's own rows and files are what loads every time.
    #[test]
    fn repoint_library_survives_colliding_ids_and_a_moved_then_restored_library() {
        let (root, setup) = old_library_with_missing_sticker();
        let OldLibraryWithMissingSticker { config_file, app, pack: old_pack, sticker: old_sticker, source, .. } = setup;
        // The Library that gets moved is created at HOME, moved AWAY, then
        // moved back home and re-pointed at again.
        let dir_home = root.path().join("home-library");
        let dir_away = root.path().join("away-library");
        let (moved_pack, moved_sticker, _) = library_with_one_sticker(&dir_home, "Moved", &source);
        // The two databases were created the same way, so their row ids
        // collide exactly as a restored backup's would (O-06).
        assert_eq!((old_pack, old_sticker), (moved_pack, moved_sticker));

        // The Library is moved on disk, then re-pointed at where it now lives.
        fs::rename(&dir_home, &dir_away).unwrap();
        let state = repoint_library(dir_away.to_str().unwrap().into(), app.handle().clone(), app.state(), app.state()).unwrap();
        assert!(matches!(state.library_status, LibraryStatus::Ready));
        assert_eq!(state.library_path.as_deref(), Some(dir_away.to_str().unwrap()));
        assert_eq!(AppConfig::load(&config_file).unwrap().library_path.as_deref(), Some(dir_away.as_path()));
        // A plain view load serves the MOVED Library's own row: the colliding
        // id resolves to its sticker, present, with the moved file's facts.
        let moved_view = view_after_repoint(&app, moved_pack, "Moved");
        let moved_file = dir_away.join(&moved_view.pack.short_name).join(&moved_view.stickers[0].sticker.file_name);
        assert!(moved_file.is_file(), "the moved Library's file is served from its new path");
        assert_eq!(
            moved_view.stickers[0].file.as_ref().unwrap().bytes,
            fs::metadata(&moved_file).unwrap().len()
        );

        // Prime the memo AGAIN between the re-points, so the restored leg
        // catches a missed reset on its own: the moved file goes away while
        // the Library lives at its away path, an explicit open records the
        // Missing flag, and the file returns before the move home.
        let parked = root.path().join("parked.png");
        fs::rename(&moved_file, &parked).unwrap();
        let away_view = pack_commands::open_pack(moved_pack, app.state(), app.state()).unwrap();
        assert!(away_view.stickers[0].missing, "the moved Library's removed file must prime the memo again");
        fs::rename(&parked, &moved_file).unwrap();

        // Restored: the Library moves back home and is re-pointed at again;
        // the same colliding id still resolves to ITS own row, present.
        fs::rename(&dir_away, &dir_home).unwrap();
        let state = repoint_library(dir_home.to_str().unwrap().into(), app.handle().clone(), app.state(), app.state()).unwrap();
        assert!(matches!(state.library_status, LibraryStatus::Ready));
        let restored_view = view_after_repoint(&app, moved_pack, "Moved");
        let restored_file = dir_home.join(&restored_view.pack.short_name).join(&restored_view.stickers[0].sticker.file_name);
        assert!(restored_file.is_file(), "the restored Library's file is served from its home path");
    }

    #[test]
    fn notices_path_finds_the_file_in_the_resource_dir_and_explains_when_missing() {
        let dir = tempfile::tempdir().unwrap();
        let err = notices_path(dir.path()).unwrap_err();
        assert!(err.contains("THIRD-PARTY-NOTICES.txt"), "{err}");
        std::fs::write(dir.path().join("THIRD-PARTY-NOTICES.txt"), "x").unwrap();
        assert_eq!(notices_path(dir.path()).unwrap(), dir.path().join("THIRD-PARTY-NOTICES.txt"));
    }

    #[test]
    fn library_status_serializes_lowercase_for_the_webview() {
        // Must match the LibraryStatus union in src/api.ts exactly.
        assert_eq!(
            serde_json::to_string(&LibraryStatus::Unconfigured).unwrap(),
            "\"unconfigured\""
        );
        assert_eq!(
            serde_json::to_string(&LibraryStatus::Ready).unwrap(),
            "\"ready\""
        );
        assert_eq!(
            serde_json::to_string(&LibraryStatus::Invalid).unwrap(),
            "\"invalid\""
        );
    }

    #[test]
    fn app_state_dto_serializes_camel_case() {
        let dto = AppStateDto {
            library_path: Some("C:\\lib".into()),
            library_status: LibraryStatus::Ready,
            library_error: None,
            emoji_style: EmojiStyle::Custom,
            custom_emoji_font_path: Some("C:\\Fonts\\my-emoji.ttf".into()),
            scroll_mode: ScrollMode::Adaptive,
        };
        let json = serde_json::to_value(&dto).unwrap();
        assert_eq!(json["libraryPath"], "C:\\lib");
        assert_eq!(json["libraryStatus"], "ready");
        assert!(json["libraryError"].is_null());
        assert!(json.get("library_path").is_none());
        assert!(json.get("library_status").is_none());
        // The emoji fields mirror the EmojiStyle union in src/emoji-style.ts.
        assert_eq!(json["emojiStyle"], "custom");
        assert_eq!(json["customEmojiFontPath"], "C:\\Fonts\\my-emoji.ttf");
        assert_eq!(json["scrollMode"], "adaptive");
    }

    #[test]
    fn emoji_style_serializes_lowercase_for_the_webview() {
        for (value, text) in [
            (EmojiStyle::Android, "android"),
            (EmojiStyle::Twemoji, "twemoji"),
            (EmojiStyle::Windows, "windows"),
            (EmojiStyle::Custom, "custom"),
        ] {
            // Serialization must match the EmojiStyle union in
            // src/emoji-style.ts exactly; parse takes the SAME bare value
            // the IPC command receives (the Windows-test bug, owner
            // 2026-11-24: a quoted string is not the bare value).
            assert_eq!(serde_json::to_string(&value).unwrap(), format!("\"{text}\""));
            assert_eq!(EmojiStyle::parse(text).unwrap(), value);
        }
        assert!(EmojiStyle::parse("apple").is_err());
    }

    #[test]
    fn custom_emoji_font_guard_checks_suffix_existence_and_cap() {
        let dir = tempfile::tempdir().unwrap();
        let ttf = dir.path().join("my.ttf");
        fs::write(&ttf, b"x").unwrap();
        // A real file with a font suffix passes; extension matching is
        // case-insensitive the way Windows paths are.
        assert_eq!(custom_emoji_font_problem(ttf.to_str().unwrap()), None);
        let uppercase = dir.path().join("MY.TTF");
        fs::write(&uppercase, b"x").unwrap();
        assert_eq!(custom_emoji_font_problem(uppercase.to_str().unwrap()), None);
        // Wrong container: refused even though the file exists.
        let exe = dir.path().join("font.exe");
        fs::write(&exe, b"x").unwrap();
        assert!(custom_emoji_font_problem(exe.to_str().unwrap()).is_some());
        // Missing file: the suffix is right, the read would not be.
        let missing = dir.path().join("gone.woff2");
        let problem = custom_emoji_font_problem(missing.to_str().unwrap());
        assert!(problem.unwrap().starts_with("cannot read"));
        // No extension at all.
        assert!(custom_emoji_font_problem("C:\\Fonts\\font").is_some());
    }

    #[test]
    fn custom_emoji_font_guard_passes_exactly_the_cap_and_refuses_one_byte_over() {
        let dir = tempfile::tempdir().unwrap();
        // The guard reads metadata().len() — the logical size — so set_len
        // stands in for 512 MiB of bytes without writing them to disk.
        let at_cap = dir.path().join("at-cap.ttf");
        fs::File::create(&at_cap)
            .unwrap()
            .set_len(CUSTOM_EMOJI_FONT_MAX_BYTES)
            .unwrap();
        // Exactly at the cap: still loadable, so no problem.
        assert_eq!(custom_emoji_font_problem(at_cap.to_str().unwrap()), None);
        // One byte over: refused, naming the cap, and quoting the file's
        // size CEILED, never truncated: a size smaller than reality
        // (512 MiB + 1 byte printing "512 MB", the limit itself) would
        // contradict the refusal.
        let over = dir.path().join("over.ttf");
        fs::File::create(&over)
            .unwrap()
            .set_len(CUSTOM_EMOJI_FONT_MAX_BYTES + 1)
            .unwrap();
        let problem = custom_emoji_font_problem(over.to_str().unwrap()).unwrap();
        assert!(problem.contains("513 MB"));
        assert!(problem.contains("512 MB"));
        assert!(!problem.contains("WebView2"));
    }
}
